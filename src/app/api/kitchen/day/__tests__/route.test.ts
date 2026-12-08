import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { generateKitchenChecklist } from "@/lib/kitchen/rules";
import { vipPrepKitchenEvents } from "@/lib/vip-prep/client";
import { vipPrepPayload } from "@/lib/vip-prep/__tests__/fixtures";
import { reconcileStaffing } from "@/lib/staffing/domain";
import { emptyStaffingState } from "@/lib/staffing/storage";

vi.mock("server-only", () => ({}));

const { getKitchenDay, listEventFoodDelivery, listVipCheckinsForDate, vipFoodReleaseState, confirmVipArrival, processGoTabDispatches, loadStaffingCards, strongAdmin, adminSession } = vi.hoisted(() => ({
  getKitchenDay: vi.fn(), listEventFoodDelivery: vi.fn(), listVipCheckinsForDate: vi.fn(), vipFoodReleaseState: vi.fn(), confirmVipArrival: vi.fn(), processGoTabDispatches: vi.fn(), loadStaffingCards: vi.fn(), strongAdmin: vi.fn(() => false), adminSession: vi.fn(() => false),
}));
vi.mock("@/lib/kitchen/sync", () => ({ getKitchenDay, assertKitchenDate: (date: string) => { if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error("Invalid date"); } }));
vi.mock("@/lib/gotab/storage", () => ({ GoTabIntegrationStorage: class { listEventFoodDelivery = listEventFoodDelivery; listVipCheckinsForDate = listVipCheckinsForDate; } }));
vi.mock("@/lib/vip-checkin/service", () => ({ vipFoodReleaseState, confirmVipArrival }));
vi.mock("@/lib/gotab/worker", () => ({ processGoTabDispatches }));
vi.mock("@/lib/staffing/service", () => ({ loadStaffingCards }));
vi.mock("next/headers", () => ({ cookies: async () => new Map() }));
vi.mock("@/lib/admin-auth", () => ({ requiresStrongAdminSession: strongAdmin, hasAdminSession: adminSession }));
import { GET } from "../route";

beforeEach(() => {
  vi.stubEnv("EVENT_HOST_PUBLIC_STAFFING_ENABLED", "false");
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Kitchen day tests must not contact providers or real storage."); }));
});
afterEach(() => { expect(fetch).not.toHaveBeenCalled(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("kitchen VIP arrival projection is read-only", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    const booking = structuredClone(vipPrepPayload.reservations[0]);
    booking.status = "checked_in";
    const checklist = generateKitchenChecklist(vipPrepKitchenEvents([booking])[0]);
    getKitchenDay.mockResolvedValue({ date: "2026-08-15", events: [checklist], warnings: [] });
    listEventFoodDelivery.mockResolvedValue([]);
    listVipCheckinsForDate.mockResolvedValue([]);
  });

  it("does not treat external checked_in as Event Host arrival or submit food during repeated refreshes", async () => {
    for (let refresh = 0; refresh < 2; refresh += 1) {
      const response = await GET(new Request("https://example.test/api/kitchen/day?date=2026-08-15"));
      expect(response.status).toBe(200);
      const body = await response.json();
      expect(body.events[0].vipArrival).toEqual({ checkedInAt: null, checkedInBy: null, foodStatus: "NOT_CHECKED_IN", scheduledReleaseAt: null, itemIssues: [] });
    }
    expect(vipFoodReleaseState).not.toHaveBeenCalled();
    expect(confirmVipArrival).not.toHaveBeenCalled();
    expect(processGoTabDispatches).not.toHaveBeenCalled();
  });

  it("shows actual checked-in employee and partial release facts without creating or retrying a dispatch", async () => {
    listVipCheckinsForDate.mockResolvedValue([{ event_id: "vip-reservation-uuid", reservation_id: "reservation-uuid", employee_name: "Lex", checked_in_at: "2026-08-15T20:00:00Z" }]);
    vipFoodReleaseState.mockResolvedValue({ foodStatus: "FOOD_PARTIAL", scheduledReleaseAt: "2026-08-15T21:15:00Z", itemIssues: ["Mozzarella Sticks: held; review mapping."] });
    const body = await (await GET(new Request("https://example.test/api/kitchen/day?date=2026-08-15"))).json();
    expect(body.events[0].vipArrival).toEqual({ checkedInAt: "2026-08-15T20:00:00Z", checkedInBy: "Lex", foodStatus: "FOOD_PARTIAL", scheduledReleaseAt: "2026-08-15T21:15:00Z", itemIssues: ["Mozzarella Sticks: held; review mapping."] });
    expect(vipFoodReleaseState).toHaveBeenCalledTimes(1);
    expect(vipFoodReleaseState.mock.calls[0][2]).toMatchObject({ id: "reservation-uuid", foodPrep: vipPrepPayload.reservations[0].foodPrep });
    expect(confirmVipArrival).not.toHaveBeenCalled();
    expect(processGoTabDispatches).not.toHaveBeenCalled();
  });

  it("does not claim arrival or release when the Event Host status lookup is unavailable", async () => {
    listVipCheckinsForDate.mockRejectedValue(new Error("private database detail"));
    const body = await (await GET(new Request("https://example.test/api/kitchen/day?date=2026-08-15"))).json();
    expect(body.events[0].vipArrival.foodStatus).toBe("STATUS_UNAVAILABLE");
    expect(body.events[0].vipArrival.itemIssues).toContain("Event Host check-in status could not be verified. No food release is implied.");
    expect(JSON.stringify(body)).not.toContain("private database detail");
    expect(vipFoodReleaseState).not.toHaveBeenCalled();
  });
});

describe("kitchen event staffing display defaults", () => {
  const event = { eventId: "42", localDate: "2026-08-15", startTime: "2026-08-15T20:00:00Z", endTime: "2026-08-15T23:00:00Z" };
  const checklist = { event, foodRunnerOrBwa: "", foodRunners: [], assignmentUpdatedAt: null };
  const expectedEvents = ["42", "43", "44"].map((eventId) => ({ eventId, date: event.localDate,
    startAt: "2026-08-15T20:00:00.000Z", endAt: "2026-08-15T23:00:00.000Z" }));

  beforeEach(() => {
    vi.clearAllMocks();
    getKitchenDay.mockResolvedValue({ date: "2026-08-15", events: [
      checklist,
      { ...checklist, event: { ...event, eventId: "43" }, foodRunners: ["Saved Runner"] },
      { ...checklist, event: { ...event, eventId: "44" }, assignmentUpdatedAt: "2026-08-15T19:00:00Z" },
    ], warnings: [] });
    listEventFoodDelivery.mockResolvedValue([]);
    loadStaffingCards.mockResolvedValue({ "2026-08-15:42": { status: "review", names: ["Sample Staff A", "Sample Staff B"] },
      "2026-08-15:43": { status: "assigned", names: ["Ignored"] }, "2026-08-15:44": { status: "assigned", names: ["Ignored"] } });
  });

  it("projects explicitly enabled public team defaults without changing saved names or explicit blanks", async () => {
    vi.stubEnv("EVENT_HOST_PUBLIC_STAFFING_ENABLED", "true");
    const response = await GET(new Request("https://example.test/api/kitchen/day?date=2026-08-15"));
    const payload = await response.json();
    expect(loadStaffingCards).toHaveBeenCalledExactlyOnceWith(expectedEvents, { allowPublicAssignments: true });
    expect(payload.events[0]).toMatchObject({ foodRunners: [], staffingFoodRunners: ["Sample Staff A", "Sample Staff B"], assignedStaffNames: ["Sample Staff A", "Sample Staff B"] });
    expect(payload.events[1]).toMatchObject({ foodRunners: ["Saved Runner"], assignedStaffNames: ["Ignored"] });
    expect(payload.events[2]).toMatchObject({ foodRunners: [], assignmentUpdatedAt: "2026-08-15T19:00:00Z", assignedStaffNames: ["Ignored"] });
    expect(payload.events[1]).not.toHaveProperty("staffingFoodRunners");
    expect(payload.events[2]).not.toHaveProperty("staffingFoodRunners");
    expect(adminSession).not.toHaveBeenCalled();
    expect(response.headers.get("cache-control")).toBe("private, no-store");
  });

  it("projects the exact event's names without altering the saved field or an explicit blank", async () => {
    strongAdmin.mockReturnValueOnce(true);
    adminSession.mockReturnValueOnce(true);
    const response = await GET(new Request("https://example.test/api/kitchen/day?date=2026-08-15"));
    const payload = await response.json();
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(loadStaffingCards).toHaveBeenCalledExactlyOnceWith(expectedEvents, { allowAdminPreview: true });
    expect(payload.events[0]).toMatchObject({ foodRunnerOrBwa: "", foodRunners: [], staffingFoodRunners: ["Sample Staff A", "Sample Staff B"], assignedStaffNames: ["Sample Staff A", "Sample Staff B"] });
    expect(payload.events[1]).toMatchObject({ foodRunners: ["Saved Runner"], assignedStaffNames: ["Ignored"] });
    expect(payload.events[2]).toMatchObject({ foodRunners: [], assignmentUpdatedAt: "2026-08-15T19:00:00Z", assignedStaffNames: ["Ignored"] });
    expect(payload.events[1]).not.toHaveProperty("staffingFoodRunners");
    expect(payload.events[2]).not.toHaveProperty("staffingFoodRunners");
    expect(checklist).not.toHaveProperty("staffingFoodRunners");
    expect(checklist).not.toHaveProperty("assignedStaffNames");
  });

  it("leaves the kitchen day available when the optional staffing lookup fails", async () => {
    strongAdmin.mockReturnValueOnce(true);
    adminSession.mockReturnValueOnce(true);
    loadStaffingCards.mockRejectedValueOnce(new Error("Internal failure"));
    const response = await GET(new Request("https://example.test/api/kitchen/day?date=2026-08-15"));
    expect(response.status).toBe(200);
    expect((await response.json()).events[0]).toEqual(checklist);
  });

  it("does not access or return staffing without a verified strong Admin session", async () => {
    strongAdmin.mockReturnValueOnce(true);
    const body = await (await GET(new Request("https://example.test/api/kitchen/day?date=2026-08-15"))).json();
    expect(body.events[0]).toEqual(checklist);
    expect(loadStaffingCards).not.toHaveBeenCalled();
  });

  it("does not project corporate staffing onto a VIP booking even with public team access enabled", async () => {
    vi.stubEnv("EVENT_HOST_PUBLIC_STAFFING_ENABLED", "true");
    const vip = generateKitchenChecklist(vipPrepKitchenEvents([structuredClone(vipPrepPayload.reservations[0])])[0]);
    getKitchenDay.mockResolvedValue({ date: "2026-08-15", events: [vip], warnings: [] });
    listVipCheckinsForDate.mockResolvedValue([]);
    const body = await (await GET(new Request("https://example.test/api/kitchen/day?date=2026-08-15"))).json();
    expect(loadStaffingCards).not.toHaveBeenCalled();
    expect(body.events[0]).not.toHaveProperty("staffingFoodRunners");
    expect(body.events[0]).not.toHaveProperty("assignedStaffNames");
    expect(vip).not.toHaveProperty("staffingFoodRunners");
  });

  it("normalizes Eastern clock times and projects only exact-date source names without changing saved role data", async () => {
    vi.stubEnv("EVENT_HOST_PUBLIC_STAFFING_ENABLED", "true");
    const items = [
      { ...checklist, event: { ...event, startTime: "4:00 PM", endTime: "7:00 PM", room: "VIP 1" }, preppedBy: "", verifiedBy: "" },
      { ...checklist, event: { ...event, eventId: "45", localDate: "2026-08-16" } },
      { ...checklist, event: { ...event, eventId: "" } },
      { ...checklist, event: { ...event, eventId: "43" }, foodRunners: ["Saved Runner"], preppedBy: "Prep Employee", verifiedBy: "Different Verifier" },
      { ...checklist, event: { ...event, eventId: "44" }, assignmentUpdatedAt: "2026-08-15T19:00:00Z" },
    ];
    const before = structuredClone(items);
    getKitchenDay.mockResolvedValue({ date: event.localDate, events: items, warnings: [] });
    loadStaffingCards.mockResolvedValueOnce({
      "2026-08-15:42": { status: "review", names: ["Assigned Alex", "Assigned Jordan"] },
      "2026-08-16:42": { status: "assigned", names: ["Wrong date employee"] },
      "2026-08-15:45": { status: "assigned", names: ["Wrong event employee"] },
    });
    const body = await (await GET(new Request("https://example.test/api/kitchen/day?date=2026-08-15"))).json();
    expect(loadStaffingCards).toHaveBeenCalledExactlyOnceWith(expectedEvents, { allowPublicAssignments: true });
    expect(body.events[0]).toMatchObject({ event: items[0].event, staffingFoodRunners: ["Assigned Alex", "Assigned Jordan"], preppedBy: "", verifiedBy: "" });
    expect(body.events.slice(1)).toEqual(items.slice(1));
    expect(items).toEqual(before);
    expect(confirmVipArrival).not.toHaveBeenCalled();
    expect(processGoTabDispatches).not.toHaveBeenCalled();
  });

  it.each(["automatic", "manual"] as const)("keeps the Home projection's %s identity/timing safeguards for invalid kitchen intervals", async (source) => {
    vi.stubEnv("EVENT_HOST_PUBLIC_STAFFING_ENABLED", "true");
    const known = { eventId: "42", eventName: "Synthetic event", date: event.localDate, startAt: event.startTime, endAt: event.endTime };
    const shift = { shiftId: "synthetic-shift", employeeId: "synthetic-employee", employeeName: "Assigned Employee",
      startAt: "2026-08-15T19:00:00Z", endAt: "2026-08-15T23:00:00Z" };
    const now = new Date("2026-08-15T18:00:00Z");
    const reconciliation = reconcileStaffing({ events: [known], shifts: [shift], complete: true, now });
    const state = { ...emptyStaffingState(), events: [known], shifts: [shift], reconciliation: { ...reconciliation,
      assignments: reconciliation.assignments.map((row) => ({ ...row, source })) } };
    const actual = await vi.importActual<typeof import("@/lib/staffing/service")>("@/lib/staffing/service");
    loadStaffingCards.mockImplementationOnce((events, options) => actual.loadStaffingCards(events, { ...options, now, load: async () => state }));
    const invalid = { ...checklist, event: { ...event, startTime: "unknown", endTime: "unknown" } };
    getKitchenDay.mockResolvedValue({ date: event.localDate, events: [invalid], warnings: [] });
    const body = await (await GET(new Request("https://example.test/api/kitchen/day?date=2026-08-15"))).json();
    expect(loadStaffingCards).toHaveBeenCalledExactlyOnceWith([
      { eventId: "42", date: event.localDate, startAt: null, endAt: null },
    ], { allowPublicAssignments: true });
    if (source === "manual") expect(body.events[0].staffingFoodRunners).toEqual(["Assigned Employee"]);
    else expect(body.events[0]).not.toHaveProperty("staffingFoodRunners");
    expect(body.events[0].assignedStaffNames).toEqual(source === "manual" ? ["Assigned Employee"] : []);
    expect(invalid).not.toHaveProperty("staffingFoodRunners");
  });

  it("returns an authoritative empty team only for an exact matching unassigned card", async () => {
    vi.stubEnv("EVENT_HOST_PUBLIC_STAFFING_ENABLED", "true");
    loadStaffingCards.mockResolvedValueOnce({
      "2026-08-15:42": { status: "unassigned", names: [] },
      "2026-08-16:43": { status: "assigned", names: ["Another day"] },
    });
    const body = await (await GET(new Request("https://example.test/api/kitchen/day?date=2026-08-15"))).json();
    expect(body.events[0].assignedStaffNames).toEqual([]);
    expect(body.events[0]).not.toHaveProperty("staffingFoodRunners");
    expect(body.events[1]).not.toHaveProperty("assignedStaffNames");
    expect(body.events[1].foodRunners).toEqual(["Saved Runner"]);
    expect(body.events[2]).not.toHaveProperty("assignedStaffNames");
  });
});
