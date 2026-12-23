import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildAdminStateRequest } from "@/lib/admin-state";
import { emptyAdminState } from "@/lib/admin-types";
import { getChecklistRecord, listChecklistRecords, resetLocalChecklistStorageForTests, saveChecklist } from "@/lib/checklist-storage";
import { createMemoryEventPlanStorage, getEventPlanStorage, setEventPlanStorageForTests } from "@/lib/event-plans/storage";
import type { EventPlan } from "@/lib/event-plans/types";
import type { EquipmentProgress } from "@/lib/operations/equipment-progress";
import { GET, POST } from "../route";

vi.mock("@/lib/vip-prep/client", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/vip-prep/client")>(), findVipPrepReservationByEventId: async () => null,
}));
const event: EventPlan = {
  id: 77, name: "Redacted setup", day: "Tuesday", date: "2027-01-05", time: "6:00 PM - 8:00 PM",
  guest_count: 40, rooms: ["VIP 1"], color: "#18332F", food: ["40 × The Full Course + Appetizer Bar", "1 × Veggie Tray"],
  drink_options: [], entertainment: [], verification_status: "Verified", source_updated_at: "2026-12-22T14:00:00Z",
};
const context = { params: Promise.resolve({ eventId: "77" }) };
const url = `https://example.test/api/events/77/equipment?date=${event.date}`;
const official = { eventId: 77, eventName: event.name, eventDate: event.date, expectedUpdatedAt: null,
  checklist: { bwa: "Staff", tasks: { "tripleseat-contract-printed": true },
    taskEvidence: { "tripleseat-contract-printed": { employeeName: "Staff", completedAt: "2027-01-05T21:00:00Z" } } } };
async function load(): Promise<EquipmentProgress> {
  const response = await GET(new Request(url), context);
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toContain("no-store");
  return response.json();
}
function toggle(state: EquipmentProgress, stationId = "plates", checked = true, origin = "https://example.test") {
  return POST(new Request(url, { method: "POST", headers: { origin, "content-type": "application/json" },
    body: JSON.stringify({ stationId, checked, expectedUpdatedAt: state.updatedAt, expectedFingerprint: state.fingerprint }),
  }), context);
}

const window = { startDate: event.date, endDate: event.date };
function seed(plan = event, status = "DEFINITE") {
  return getEventPlanStorage().replaceWindow(window, [{ eventId: "77", eventDate: event.date, plan: { ...plan },
    sourceSnapshot: { status }, sourceUpdatedAt: plan.source_updated_at ?? null }]);
}
beforeEach(async () => {
  vi.useFakeTimers().setSystemTime(new Date("2027-01-05T20:00:00Z"));
  vi.stubEnv("NODE_ENV", "test");
  vi.stubEnv("VERCEL_ENV", "development");
  for (const key of ["SUPABASE_SECRET_KEY", "SUPABASE_SERVICE_ROLE_KEY", "SUPABASE_SECRET_KEYS"]) vi.stubEnv(key, "");
  vi.stubGlobal("fetch", vi.fn());
  setEventPlanStorageForTests(createMemoryEventPlanStorage());
  await seed();
});
afterEach(() => {
  expect(fetch).not.toHaveBeenCalled();
  resetLocalChecklistStorageForTests();
  setEventPlanStorageForTests(null);
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("standalone Set Up equipment progress", () => {
  it("round trips equipment without starting a draft or changing official checklist revisions or sign-offs", async () => {
    const initial = await load();
    expect(initial).toMatchObject({ checked: [], updatedAt: null, locked: false });
    const checked = await (await toggle(initial)).json();
    expect(checked.checked).toEqual(["plates"]);
    expect(await load()).toEqual(checked);
    expect(await getChecklistRecord(77)).toBeNull();
    expect(await listChecklistRecords()).toEqual([]);
    const draft = await saveChecklist({ ...official, action: "save" });
    expect((await toggle(checked, "plates", false)).status).toBe(200);
    expect(await listChecklistRecords()).toEqual([draft]);
    await saveChecklist({ ...official, action: "save", expectedUpdatedAt: draft.updatedAt });
    expect((await load()).checked).toEqual([]);
  });

  it("rejects concurrent overwrites, keeps checks on refresh, and resets them when the setup changes", async () => {
    const state = await load();
    const responses = await Promise.all([toggle(state), toggle(state, "service-cart")]);
    expect(responses.map(({ status }) => status).sort()).toEqual([200, 409]);
    const first = await load();
    expect(first.checked).toHaveLength(1);
    await seed({ ...event, synced_at: "2027-01-05T21:00:00Z" });
    expect(await load()).toEqual(first);
    await seed({ ...event, guest_count: 45 });
    expect((await toggle(first, "buffet-table")).status).toBe(409);
    expect((await load()).checked).toEqual([]);
  });

  it("rejects cross-origin, invalid station, wrong date and reserved ID requests", async () => {
    const state = await load();
    expect((await toggle(state, "plates", true, "https://other.test")).status).toBe(403);
    expect((await toggle(state, "unknown")).status).toBe(400);
    expect((await GET(new Request(url.replace(event.date, "2027-01-06")), context)).status).toBe(409);
    expect((await GET(new Request(url), { params: Promise.resolve({ eventId: "-77" }) })).status).toBe(400);
    expect(await getChecklistRecord(-77)).toBeNull();
  });

  it.each(["preview", "submitted", "archived", "ended", "inactive", "cancelled"])("keeps %s events view only", async (reason) => {
    const state = await load();
    if (reason === "preview") {
      vi.stubEnv("VERCEL_ENV", "preview");
      vi.stubEnv("EVENT_HOST_REVIEW_ONLY", "true");
    }
    if (reason === "submitted") await saveChecklist({ ...official, action: "submit" });
    if (reason === "archived") await saveChecklist({ ...buildAdminStateRequest({ ...emptyAdminState(), archivedEventIds: [77] }), expectedUpdatedAt: null });
    if (reason === "ended") vi.setSystemTime(new Date("2027-01-06T01:00:00Z"));
    if (reason === "inactive") await getEventPlanStorage().replaceWindow(window, []);
    if (reason === "cancelled") await seed(event, "CANCELLED");
    expect((await load()).locked).toBe(true);
    expect((await toggle(state)).status).toBe(reason === "preview" ? 403 : 409);
    expect(await getChecklistRecord(-77)).toBeNull();
  });
});
