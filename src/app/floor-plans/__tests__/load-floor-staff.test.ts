import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FloorPlanDocument, FloorPlanEvent } from "@/lib/floor-plans/types";
import { loadStaffingCards } from "@/lib/staffing/service";
import { loadFloorStaff } from "../load-floor-staff";

vi.mock("@/lib/staffing/service", () => ({ loadStaffingCards: vi.fn() }));

const today = "2027-01-05";
const event: FloorPlanEvent = {
  id: "floor-plan-event-42", floorPlanId: "plan", tripleseatEventId: "source-42", name: "Staff training",
  startAt: "2027-01-05T23:00:00Z", endAt: "2027-01-06T01:00:00Z", guestCount: 20,
  status: "Definite", contractedAreaIds: ["vip-1"], unresolvedAreaNames: [], fullBuyout: false,
  color: "#18332F", beoLastModifiedAt: null,
  source: { rooms: ["VIP 1"], food: [], entertainment: [], operationalNotes: [], reviewReasons: [] },
};
function publication(eventDate: string, events: FloorPlanEvent[]) {
  const plan: FloorPlanDocument = {
    id: "plan", eventDate, status: "Draft", version: 1, ruleVersion: "test", events, reservations: [],
    createdAt: "", updatedAt: "", approvedAt: null, approvedBy: null, lastTripleseatSyncAt: null,
  };
  return { plan };
}

beforeEach(() => {
  vi.stubEnv("EVENT_HOST_PUBLIC_STAFFING_ENABLED", "true");
  vi.mocked(loadStaffingCards).mockReset();
});
afterEach(() => vi.unstubAllEnvs());

describe("staff floor-plan public team projection", () => {
  it("batches eligible saved event identities without including names, notes, past events or VIP bookings in the lookup", async () => {
    const next = { ...event, id: "floor-plan-event-58", tripleseatEventId: "58", startAt: null, endAt: null };
    const team = { [today + ":42"]: { names: ["Sample Host"], status: "review" as const } };
    vi.mocked(loadStaffingCards).mockResolvedValue(team);
    const staff = await loadFloorStaff([
      publication("2027-01-04", [event]),
      publication(today, [event, { ...event, id: "floor-plan-event-1", tripleseatEventId: "vip-123" }]),
      publication("2027-01-06", [next]),
    ], today);
    expect(loadStaffingCards).toHaveBeenCalledExactlyOnceWith([
      { eventId: "42", date: today, startAt: event.startAt, endAt: event.endAt },
      { eventId: "58", date: "2027-01-06", startAt: null, endAt: null },
    ], { allowPublicAssignments: true });
    expect(staff).toEqual(team);
  });

  it("skips ambiguous aliases and non-event holds without loading staff", async () => {
    const hold = { ...event, id: "hold", tripleseatEventId: "manual", source: { ...event.source, sourceEventIds: ["42"] } };
    expect(await loadFloorStaff([publication(today, [event, hold])], today)).toEqual({});
    expect(loadStaffingCards).not.toHaveBeenCalled();
  });

  it("keeps staffing unknown on a disabled flag or read failure", async () => {
    const plans = [publication(today, [event])];
    vi.stubEnv("EVENT_HOST_PUBLIC_STAFFING_ENABLED", "false");
    expect(await loadFloorStaff(plans, today)).toEqual({});
    expect(loadStaffingCards).not.toHaveBeenCalled();
    vi.stubEnv("EVENT_HOST_PUBLIC_STAFFING_ENABLED", "true");
    vi.mocked(loadStaffingCards).mockRejectedValue(new Error("Storage unavailable"));
    expect(await loadFloorStaff(plans, today)).toEqual({});
  });
});
