import { afterEach, describe, expect, it, vi } from "vitest";
import { decodeStoredEventPlan, loadAdminOperations } from "../admin-operations-loader";
import { createMemoryEventPlanStorage, setEventPlanStorageForTests, type StoredEventPlan } from "../event-plans/storage";
import { loadStaffingCards } from "../staffing/service";
import { loadStaffingState } from "../staffing/storage";
import { listChecklistRecords, resetLocalChecklistStorageForTests } from "../checklist-storage";
import { saveReadinessApproval } from "../operations/admin-readiness-storage";
import { StaleSaveError } from "../stale-save";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/staffing/storage", () => ({
  loadStaffingState: vi.fn(async () => ({ reconciliation: { lastSuccessfulSyncAt: "2026-08-06T16:00:00Z" } })),
}));
vi.mock("@/lib/staffing/service", () => ({ loadStaffingCards: vi.fn() }));
vi.mock("@/lib/floor-plans/storage", () => ({ getFloorPlanStorage: () => ({ get: async () => null }) }));
vi.mock("@/lib/entertainment/storage", () => ({ getEntertainmentStorage: () => ({ getDay: async () => ({ reservations: [] }) }) }));
vi.mock("@/lib/kitchen/storage", () => ({ getKitchenStorage: () => ({ getDay: async () => ({ events: [] }) }) }));

function storedRow(): StoredEventPlan {
  return {
    eventId: "1001",
    eventDate: "2026-08-06",
    plan: {
      id: 1001,
      name: "Example Event",
      date: "2026-08-06",
      day: "Thursday",
      time: "1:00 PM - 3:00 PM",
      guest_count: 40,
      rooms: ["VIP 1"],
      color: "#297025",
      food: ["Taco Bar"],
      drink_options: [],
      entertainment: [],
      verification_status: "Verified",
    },
    sourceSnapshot: {
      eventId: "1001",
      bookingId: null,
      eventName: "Example Event",
      localDate: "2026-08-06",
      eventStartAt: "2026-08-06T13:00:00-04:00",
      eventEndAt: "2026-08-06T15:00:00-04:00",
      guestCount: 40,
      status: "DEFINITE",
      rooms: ["VIP 1"],
      selections: [],
      documentItems: [],
      operationalNotes: [],
      sourceUpdatedAt: "2026-08-03T14:00:00Z",
    },
    sourceUpdatedAt: "2026-08-03T14:00:00Z",
    syncedAt: "2026-08-03T14:00:00Z",
    active: true,
  };
}

describe("stored admin operation input", () => {
  it("keeps a valid plan but limits evidence for an older partial source snapshot", () => {
    const row = storedRow();
    delete row.sourceSnapshot.rooms;

    expect(decodeStoredEventPlan(row)).toMatchObject({
      plan: { id: 1001 },
      source: null,
    });
  });

  it("rejects a malformed stored plan instead of crashing the admin page", () => {
    const row = storedRow();
    row.plan.entertainment = "not-an-array";

    expect(decodeStoredEventPlan(row)).toBeNull();
  });
});

describe("admin operation date selection", () => {
  const window = { startDate: "2026-08-06", endDate: "2026-08-06" };
  const afterEvent = new Date("2026-08-06T21:00:00Z");
  afterEach(() => {
    setEventPlanStorageForTests(null);
    resetLocalChecklistStorageForTests();
    vi.unstubAllEnvs();
    vi.resetAllMocks();
  });

  it("persists independent approvals across refresh, reflags changes and never creates an event checklist", async () => {
    for (const key of ["SUPABASE_SECRET_KEY", "SUPABASE_SECRET_KEYS", "SUPABASE_SERVICE_ROLE_KEY"]) vi.stubEnv(key, "");
    const storage = createMemoryEventPlanStorage();
    setEventPlanStorageForTests(storage);
    const row = storedRow();
    await storage.replaceWindow(window, [row]);
    vi.mocked(loadStaffingCards).mockResolvedValue({});
    const read = async () => (await loadAdminOperations(afterEvent, window)).completeness[0];
    const event = await read();
    const original = event.readiness!.Kitchen!;
    expect(original.approvedAt).toBeNull();
    expect(event.readiness?.Contract).toBeUndefined();
    const approved = await saveReadinessApproval(event, "Kitchen", original);
    await saveReadinessApproval(event, "Floor plan", event.readiness!["Floor plan"]!);
    await expect(saveReadinessApproval(event, "Kitchen", original)).rejects.toThrow(StaleSaveError);
    expect(await listChecklistRecords()).toEqual([]);
    row.syncedAt = afterEvent.toISOString();
    await storage.replaceWindow(window, [row]);
    const refreshed = await read();
    expect(refreshed.readiness?.Kitchen).toEqual(approved);
    expect(refreshed.readiness?.["Floor plan"]?.approvedAt).toBeTruthy();
    expect(refreshed.checks).toEqual(event.checks);
    row.plan.food = ["Appetizer Bar"];
    await storage.replaceWindow(window, [row]);
    const changed = await read();
    expect(changed.readiness?.Kitchen?.approvedAt).toBeNull();
    expect(changed.readiness?.["Floor plan"]).toEqual(refreshed.readiness?.["Floor plan"]);
    await saveReadinessApproval(changed, "Floor plan", changed.readiness!["Floor plan"]!);
    expect((await read()).readiness?.["Floor plan"]?.approvedAt).toBeNull();
  });

  it("includes completed events only for explicit date selections and matches Home's staffing identity", async () => {
    const storage = createMemoryEventPlanStorage();
    await storage.replaceWindow(window, [storedRow()]);
    setEventPlanStorageForTests(storage);
    vi.mocked(loadStaffingCards).mockResolvedValue({ "2026-08-06:1001": { names: ["Example Staff"], status: "unverified" } });
    const result = await loadAdminOperations(afterEvent, window);
    expect(loadStaffingCards).toHaveBeenCalledWith([{
      eventId: "1001", date: "2026-08-06", startAt: "2026-08-06T17:00:00.000Z", endAt: "2026-08-06T19:00:00.000Z",
    }], { now: afterEvent, allowAdminPreview: true, load: expect.any(Function) });
    expect(result.staffingSyncedAt).toBe("2026-08-06T16:00:00Z");
    expect(loadStaffingState).toHaveBeenCalledTimes(1);
    expect(result.completeness).toMatchObject([{ eventId: 1001, guestCount: 40, assignedStaff: ["Example Staff"] }]);
    expect(result.completeness[0].checks.find((check) => check.key === "staff-assignments")?.status).toBe("needs-review");
    expect((await loadAdminOperations(afterEvent)).completeness).toEqual([]);
  });

  it("keeps the event visible without reporting a staffing outage as an unassigned event", async () => {
    const storage = createMemoryEventPlanStorage();
    await storage.replaceWindow(window, [storedRow()]);
    setEventPlanStorageForTests(storage);
    vi.mocked(loadStaffingCards).mockRejectedValue(new Error("Unavailable"));
    const result = await loadAdminOperations(afterEvent, window);
    expect(result.warnings).toContain("Event staff assignments are unavailable.");
    expect(result.completeness[0].assignedStaff).toBeNull();
    expect(result.completeness[0].checks.find((check) => check.key === "staff-assignments")?.status).toBe("needs-review");
  });

  it("shows only operational events, in venue time order, for a selected month beyond the default window", async () => {
    const storage = createMemoryEventPlanStorage();
    const month = { startDate: "2026-08-01", endDate: "2026-08-31" };
    const rows = [storedRow(), storedRow(), storedRow()];
    rows[1].eventId = rows[1].sourceSnapshot.eventId = "1002";
    rows[1].plan.id = 1002;
    rows[1].plan.time = "11:00 AM - 12:00 PM";
    rows[1].sourceSnapshot.eventStartAt = "2026-08-06T11:00:00-04:00";
    rows[1].sourceSnapshot.eventEndAt = "2026-08-06T12:00:00-04:00";
    rows[2].eventId = rows[2].sourceSnapshot.eventId = "1003";
    rows[2].plan.id = 1003;
    rows[2].sourceSnapshot.status = "LOST";
    await storage.replaceWindow(month, rows);
    setEventPlanStorageForTests(storage);
    vi.mocked(loadStaffingCards).mockResolvedValue({});
    const result = await loadAdminOperations(new Date("2026-06-01T13:00:00Z"), month);
    expect(result.windowStart).toBe(month.startDate);
    expect(result.windowEnd).toBe(month.endDate);
    expect(result.completeness.map(({ eventId }) => eventId)).toEqual([1002, 1001]);
  });
});
