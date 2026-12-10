import { afterEach, describe, expect, it, vi } from "vitest";
import { refreshMorningKitchen } from "../morning-refresh";
import { generateKitchenChecklist } from "../rules";
import { createMemoryKitchenStorage } from "../storage";
import { getKitchenDay, refreshTripleseatKitchenDay } from "../sync";
import type { TripleseatAdapter, TripleseatKitchenSourceEvent } from "../tripleseat";

vi.mock("server-only", () => ({}));
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

const DATE = "2026-12-16";
const ID = "61201200";
function source(): TripleseatKitchenSourceEvent {
  return {
    eventId: ID, bookingId: "57706879", eventName: "Redacted 650-serving Taco event", localDate: DATE,
    localDateVerified: true, startTime: "2026-12-16T15:00:00-05:00", endTime: "2026-12-16T19:00:00-05:00",
    guestCount: 650, fullBuyout: true, status: "TENTATIVE", statusVerified: false, room: "Entire Facility",
    selections: [
      { name: "The Front Nine | TACO BAR- Food OnlyGuaranteed seating accommodations for 2 hours. Soft drinks included", quantity: 650, isFood: true, sourceId: "408111242", sourceCategory: "Food Packages" },
      { name: "Assorted DesertsA shareable assortment of eight sweet treats, featuring a delicious mix of rich, fruity, and classic dessert favorites.", quantity: 10, isFood: true, sourceId: "426307181", sourceCategory: "Food Platters" },
    ],
    specialNotes: ["Needs Review: Tripleseat booking contract data could not be verified. Review the source event."],
    sourceUpdatedAt: "2026-12-04T16:37:00-05:00", sourceState: "fresh", documentMetadata: [],
  };
}

async function job() {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-16T13:59:00Z"));
  const network = vi.fn(async () => { throw new Error("No real provider or database calls are allowed."); });
  vi.stubGlobal("fetch", network);
  const storage = createMemoryKitchenStorage();
  const original = source();
  await storage.saveEvent({ sourceEvent: original, checklist: generateKitchenChecklist(original) });
  await storage.saveManualAssignments(ID, ["Manual Runner"], ["Manual POC"], "Prep Employee", "Verifier", ["Setup Employee"], null);
  await storage.saveItemReadiness(ID, "dessert-platter", true);
  await storage.saveItemPrepped(ID, "dessert-platter", true, "Prep Employee", "2026-12-16T13:00:00Z");
  await storage.saveItemCompletion(ID, "dessert-platter", true);
  const refreshed = { ...source(), sourceUpdatedAt: "2026-12-16T13:55:00Z" };
  const fetchEventsForDate = vi.fn(async () => [structuredClone(refreshed)]);
  const adapter: TripleseatAdapter = {
    sourceMode: "live", fetchEventsForDate, fetchEventDateById: async () => DATE,
    getDiagnostics: () => ({ sourceMode: "live", missingEnvironmentVariables: [], warnings: [], locationId: "26059" }),
  };
  const refresh = async (instant: string) => {
    const now = new Date(instant); vi.setSystemTime(now);
    return refreshMorningKitchen({ now, env: { VERCEL_ENV: "production" }, storage,
      refreshKitchen: (date, options) => refreshTripleseatKitchenDay(date, { ...options, adapter }) });
  };
  const sheet = async () => (await getKitchenDay(DATE, { storage, adapter, now: new Date(), staffPrep: true,
    persistSourceChanges: false, floorPlanStorage: { get: async () => null },
    vipPrepClient: { configured: false, fetchRange: async () => { throw new Error("No VIP provider calls are allowed."); } },
  })).events.find((event) => String(event.event.eventId) === ID)!;
  return { storage, network, refreshed, fetchEventsForDate, refresh, sheet };
}

async function expectApprovedSheet(test: Awaited<ReturnType<typeof job>>) {
  const checklist = await test.sheet();
  expect(checklist.ruleVersion).toBe("ope-kitchen-2026-12-02.1-lexis-650-27");
  expect(Object.fromEntries(checklist.sections.flatMap((section) => section.rows).map((row) => [row.key, row.quantity])))
    .toEqual({ "dessert-platter": 10, "taco-beef": 135, "taco-chicken": 135, "taco-black-beans": 27,
      "taco-tortillas": 82, "taco-lettuce-wraps": 650, "taco-cold-sides": 27 });
  expect(checklist).toMatchObject({ foodRunners: ["Manual Runner"], pocs: ["Manual POC"], preppedBy: "Prep Employee",
    verifiedBy: "Verifier", setup: ["Setup Employee"], completedItemKeys: ["dessert-platter"],
    preppedItemKeys: ["dessert-platter"], finalCompletedItemKeys: ["dessert-platter"],
    chafingDishes: { bars: 4, hotPlatters: 0, total: 4 },
    timing: { foodReadyBy: "2026-12-16T14:45", earliestPrepTime: "2026-12-16T11:45" } });
  expect(checklist.warnings.some((warning) => warning.code === "GUEST_COUNT_OUT_OF_RANGE")).toBe(false);
  expect(test.network).not.toHaveBeenCalled();
  return checklist;
}

describe("approved LexisNexis quantities through the actual 9 a.m. refresh pipeline", () => {
  it("keeps quantities before 9, after a refreshed source revision, and through 9:05/9:10 duplicate cron calls", async () => {
    const test = await job();
    await expectApprovedSheet(test);
    expect(await test.refresh("2026-12-16T13:59:59Z")).toMatchObject({ refreshed: false, skipped: "outside-morning-window" });
    expect(test.fetchEventsForDate).not.toHaveBeenCalled();
    expect(await test.refresh("2026-12-16T14:00:00Z")).toEqual({ date: DATE, refreshed: true, eventCount: 1, retainedUnverifiedCount: 0 });
    expect((await expectApprovedSheet(test)).event.sourceUpdatedAt).toBe(test.refreshed.sourceUpdatedAt);
    expect(test.fetchEventsForDate).toHaveBeenCalledExactlyOnceWith(DATE);
    // Morning sync deliberately saves original order data; the staff sheet reapplies its approved prep rule.
    const base = (await test.storage.getDay(DATE)).events[0];
    expect(base.sections.some((section) => section.category === "taco")).toBe(false);
    for (const instant of ["2026-12-16T14:05:00Z", "2026-12-16T14:10:00Z"]) {
      expect(await test.refresh(instant)).toMatchObject({ refreshed: false, skipped: "already-refreshed" });
      await expectApprovedSheet(test);
    }
    expect(test.fetchEventsForDate).toHaveBeenCalledOnce();
  });

  it("keeps the approved sheet when an event is omitted, then retains it after the 9:05 retry succeeds", async () => {
    const test = await job(); test.fetchEventsForDate.mockResolvedValueOnce([]);
    expect(await test.refresh("2026-12-16T14:00:00Z")).toMatchObject({ refreshed: true, incomplete: true, retainedUnverifiedCount: 1 });
    expect((await expectApprovedSheet(test)).warnings.some((warning) => warning.code === "SOURCE_STALE")).toBe(true);
    expect(await test.refresh("2026-12-16T14:05:00Z")).toMatchObject({ refreshed: true, retainedUnverifiedCount: 0 });
    await expectApprovedSheet(test);
    expect(test.fetchEventsForDate).toHaveBeenCalledTimes(2);
  });

  it("retains quantities and staff history through a source failure and a successful retry", async () => {
    const test = await job(); test.fetchEventsForDate.mockRejectedValueOnce(new Error("Synthetic source failure"));
    await expect(test.refresh("2026-12-16T14:00:00Z")).rejects.toThrow();
    expect((await expectApprovedSheet(test)).warnings.some((warning) => warning.code === "SOURCE_SYNC_FAILED")).toBe(true);
    expect(await test.refresh("2026-12-16T14:05:00Z")).toMatchObject({ refreshed: true, retainedUnverifiedCount: 0 });
    await expectApprovedSheet(test);
  });

  it("requires review if Tripleseat changes the approved serving count instead of silently applying stale quantities", async () => {
    const test = await job();
    const changed = { ...test.refreshed, guestCount: 649,
      selections: test.refreshed.selections.map((selection) => selection.sourceId === "408111242" ? { ...selection, quantity: 649 } : selection) };
    test.fetchEventsForDate.mockResolvedValueOnce([changed]);
    await test.refresh("2026-12-16T14:00:00Z");
    const checklist = await test.sheet();
    expect(checklist.event.guestCount).toBe(649);
    expect(checklist.needsReview).toBe(true);
    expect(checklist.warnings.some((warning) => warning.code === "GUEST_COUNT_OUT_OF_RANGE")).toBe(true);
    expect(checklist.sections.some((section) => section.category === "taco")).toBe(false);
    expect(test.network).not.toHaveBeenCalled();
  });
});
