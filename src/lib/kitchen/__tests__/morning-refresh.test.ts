import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import type { KitchenStorage, KitchenSyncState } from "../storage";
import { morningKitchenRefreshWindow, refreshMorningKitchen } from "../morning-refresh";

vi.mock("server-only", () => ({}));

const NOW = new Date("2026-12-10T14:00:00Z");
const DATE = "2026-12-10";
const STALE = "2026-12-10T10:05:00Z";

function setup(sync: KitchenSyncState | null = null) {
  const getDay = vi.fn(async () => ({ sync }));
  const storage = { getDay } as unknown as KitchenStorage;
  const refreshKitchen = vi.fn().mockResolvedValue({ eventCount: 3, retainedUnverifiedCount: 0 });
  return { getDay, refreshKitchen, options: { now: NOW, env: { VERCEL_ENV: "production" }, storage, refreshKitchen } };
}

function sync(overrides: Partial<KitchenSyncState> = {}): KitchenSyncState {
  return { eventDate: DATE, status: "success", startedAt: STALE, completedAt: STALE,
    lastSuccessfulSyncAt: STALE, eventCount: 3, errorMessage: null, ...overrides };
}

describe("9 a.m. Eastern Kitchen refresh window", () => {
  it("schedules both UTC candidates with bounded retry minutes, not the old 5 a.m. import", () => {
    const config = JSON.parse(readFileSync(new URL("../../../../vercel.json", import.meta.url), "utf8"));
    expect(config.crons.filter((job: { path: string }) => job.path === "/api/kitchen/morning-refresh")).toEqual([
      { path: "/api/kitchen/morning-refresh", schedule: "0,5,10 13,14 * * *" },
    ]);
    expect(config.crons).toContainEqual({ path: "/api/event-plans/sync", schedule: "5 10 * * *" });
    expect(config.crons).toContainEqual({ path: "/api/event-plans/pre-event-refresh", schedule: "*/5 * * * *" });
  });

  it.each([
    ["2026-12-10T14:00:00Z", DATE],
    ["2026-07-10T13:00:00Z", "2026-07-10"],
    ["2026-03-07T14:00:00Z", "2026-03-07"],
    ["2026-03-08T13:00:00Z", "2026-03-08"],
    ["2026-10-31T13:00:00Z", "2026-10-31"],
    ["2026-11-01T14:00:00Z", "2026-11-01"],
  ])("uses the correct Eastern 9 a.m. instant across DST: %s", (instant, date) => {
    expect(morningKitchenRefreshWindow(new Date(instant))).toEqual({ date, dueAt: Date.parse(instant) });
  });

  it.each(["2026-12-10T14:05:00Z", "2026-12-10T14:10:00Z", "2026-12-10T14:10:59.999Z"])(
    "permits the 9:05 and 9:10 retry minutes: %s", (instant) => {
      expect(morningKitchenRefreshWindow(new Date(instant))).toEqual({ date: DATE, dueAt: NOW.getTime() });
    },
  );

  it.each(["2026-12-10T13:00:00Z", "2026-07-10T14:00:00Z", "2026-12-10T13:59:59.999Z",
    "2026-12-10T14:11:00Z", "2026-12-11T02:00:00Z"])("skips the alternate UTC hour and outside-window instant: %s", (instant) => {
    expect(morningKitchenRefreshWindow(new Date(instant))).toBeNull();
  });
  it("rejects an invalid clock without creating an invalid date", () => {
    expect(morningKitchenRefreshWindow(new Date(NaN))).toBeNull();
  });
});

describe("source-only morning Kitchen refresh", () => {
  it.each([{}, { VERCEL_ENV: "development" }, { VERCEL_ENV: "preview" }, { VERCEL_ENV: "preview", EVENT_HOST_REVIEW_ONLY: "true" }])(
    "does not read or refresh data outside Production: %s", async (env) => {
      const job = setup();
      expect(await refreshMorningKitchen({ ...job.options, env })).toEqual({ date: null, refreshed: false, skipped: "non-production" });
      expect(job.getDay).not.toHaveBeenCalled(); expect(job.refreshKitchen).not.toHaveBeenCalled();
    },
  );

  it("does not read or refresh outside the 9 a.m. window", async () => {
    const job = setup();
    expect(await refreshMorningKitchen({ ...job.options, now: new Date("2026-12-10T13:00:00Z") })).toMatchObject({ skipped: "outside-morning-window" });
    expect(job.getDay).not.toHaveBeenCalled(); expect(job.refreshKitchen).not.toHaveBeenCalled();
  });

  it("refreshes only today's Kitchen using the existing history-preserving source path", async () => {
    const job = setup();
    expect(await refreshMorningKitchen(job.options)).toEqual({ date: DATE, refreshed: true, eventCount: 3, retainedUnverifiedCount: 0 });
    expect(job.getDay).toHaveBeenCalledExactlyOnceWith(DATE);
    expect(job.refreshKitchen).toHaveBeenCalledExactlyOnceWith(DATE, { storage: job.options.storage, now: NOW });
    expect(Object.keys(job.options.storage)).toEqual(["getDay"]);
  });

  it.each([NOW.toISOString(), "2026-12-10T14:04:00Z"])("skips an already successful morning refresh: %s", async (lastSuccessfulSyncAt) => {
    const job = setup(sync({ lastSuccessfulSyncAt }));
    expect(await refreshMorningKitchen({ ...job.options, now: new Date("2026-12-10T14:05:00Z") })).toMatchObject({ refreshed: false, skipped: "already-refreshed" });
    expect(job.refreshKitchen).not.toHaveBeenCalled();
  });

  it.each([null, STALE, "invalid", "2026-12-10T14:20:00Z"])("does not mistake an absent, stale, invalid or future timestamp for morning success: %s", async (lastSuccessfulSyncAt) => {
    const job = setup(sync({ lastSuccessfulSyncAt }));
    expect(await refreshMorningKitchen(job.options)).toMatchObject({ refreshed: true });
    expect(job.refreshKitchen).toHaveBeenCalledOnce();
  });

  it("does not overlap a recent running Kitchen sync", async () => {
    const job = setup(sync({ status: "running", startedAt: "2026-12-10T13:59:00Z" }));
    expect(await refreshMorningKitchen(job.options)).toMatchObject({ refreshed: false, skipped: "already-running" });
    expect(job.refreshKitchen).not.toHaveBeenCalled();
  });

  it("does not use another date's sync marker as today's success", async () => {
    const job = setup(sync({ eventDate: "2026-12-09", lastSuccessfulSyncAt: NOW.toISOString() }));
    expect(await refreshMorningKitchen(job.options)).toMatchObject({ refreshed: true });
    expect(job.refreshKitchen).toHaveBeenCalledExactlyOnceWith(DATE, { storage: job.options.storage, now: NOW });
  });

  it("can recover an expired running marker at the next retry", async () => {
    const job = setup(sync({ status: "running", startedAt: "2026-12-10T13:55:00Z" }));
    expect(await refreshMorningKitchen(job.options)).toMatchObject({ refreshed: true });
  });

  it("propagates a failure for the route to report, then retries on the next scheduled minute", async () => {
    const state = sync({ status: "error" });
    const job = setup(state);
    job.refreshKitchen.mockRejectedValueOnce(new Error("Synthetic private provider failure"));
    await expect(refreshMorningKitchen(job.options)).rejects.toThrow("Synthetic private provider failure");
    expect(await refreshMorningKitchen({ ...job.options, now: new Date("2026-12-10T14:05:00Z") })).toMatchObject({ refreshed: true });
    expect(job.refreshKitchen).toHaveBeenCalledTimes(2);
    expect(state).toEqual(sync({ status: "error" }));
  });

  it("reports retained unverified entries without deleting staff history", async () => {
    const job = setup(); job.refreshKitchen.mockResolvedValueOnce({ eventCount: 2, retainedUnverifiedCount: 1 });
    expect(await refreshMorningKitchen(job.options)).toEqual({ date: DATE, refreshed: true, eventCount: 2, retainedUnverifiedCount: 1, incomplete: true });
  });

  it("retries a partial morning refresh instead of treating retained unverified records as fully fresh", async () => {
    const job = setup(sync({ lastSuccessfulSyncAt: NOW.toISOString(), unverifiedEventIds: ["77"] }));
    job.refreshKitchen.mockResolvedValueOnce({ eventCount: 2, retainedUnverifiedCount: 1 });
    expect(await refreshMorningKitchen(job.options)).toMatchObject({ refreshed: true, incomplete: true });
    expect(await refreshMorningKitchen({ ...job.options, now: new Date("2026-12-10T14:05:00Z") })).toMatchObject({ refreshed: true, retainedUnverifiedCount: 0 });
    expect(job.refreshKitchen).toHaveBeenCalledTimes(2);
  });
});
