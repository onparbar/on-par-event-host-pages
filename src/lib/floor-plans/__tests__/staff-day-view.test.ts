import { describe, expect, it } from "vitest";
import type { EntertainmentReservation } from "@/lib/entertainment/types";
import { staffDayView } from "../staff-day-view";
import type { StaffFloorPlanPayload } from "../staff-publication";
import type { FloorPlanEvent, FloorPlanReservation } from "../types";

const date = "2027-01-05";
const iso = (clock: string) => `${date}T${clock}:00-05:00`;
const at = (clock: string) => new Date(iso(clock));

function party(id: string, start = "18:00", end = "20:00"): FloorPlanEvent {
  return {
    id, floorPlanId: "day", tripleseatEventId: id, name: `Party ${id}`, status: "", guestCount: 20,
    startAt: iso(start), endAt: iso(end), contractedAreaIds: ["vip-1"], unresolvedAreaNames: [],
    color: "#18332F", beoLastModifiedAt: null, fullBuyout: false,
    source: { rooms: [], food: [], entertainment: [], operationalNotes: [], reviewReasons: [] },
  };
}

function seat(e: FloorPlanEvent, areaId = "vip-1"): FloorPlanReservation {
  return {
    id: e.id + areaId, floorPlanEventId: e.id, areaId, reservationType: "room", label: "",
    source: "manual", lockedByUser: true, startAt: e.startAt, endAt: e.endAt,
  };
}

function lane(e: FloorPlanEvent, start = "18:00", end = "19:00"): EntertainmentReservation {
  return {
    id: e.id + "-lane", syncKey: null, localEventId: null, tripleseatEventId: e.tripleseatEventId,
    tripleseatBookingId: null, eventName: e.name, operatingDate: date, resourceId: "bowling-1",
    resourceCategory: "bowling", resourceName: "Lane 1", startAt: iso(start), endAt: iso(end),
    sourceStartAt: null, sourceEndAt: null, sourceResourceId: null, eventColor: e.color,
    colorSource: "floor-plan-assignment", source: "tripleseat", sourceReference: null,
    manualOverride: false, hasSourceUpdate: false, needsReview: false, reviewIssues: [],
    autoAssigned: false, notes: "", sourceUpdatedAt: null, lastTripleseatSyncAt: null,
    active: true, createdAt: "", updatedAt: "", updatedBy: "",
  };
}

function day(events: FloorPlanEvent[], reservations: FloorPlanReservation[], entertainmentReservations: EntertainmentReservation[] = []): StaffFloorPlanPayload {
  return { date, incomplete: true, entertainmentReservations, plan: {
    id: "day", eventDate: date, status: "Draft", version: 1, ruleVersion: "test", lastTripleseatSyncAt: null,
    createdAt: "", updatedAt: "", approvedAt: null, approvedBy: null, events, reservations,
  } };
}

describe("staff floor plan time views", () => {
  const a = party("a");
  const source = day([a], [seat(a)], [lane(a)]);
  it.each([
    ["16:59", undefined, 0], ["17:00", "Setup", 0], ["18:00", "In progress", 1],
    ["19:00", "In progress", 0], ["20:00", "Cleanup", 0], ["20:30", undefined, 0],
  ] as const)("respects seating and activity boundaries at %s Eastern", (time, phase, lanes) => {
    const view = staffDayView(source, "time", at(time));
    expect(view.phases.get(a.id)).toBe(phase);
    expect(view.payload.plan.reservations).toHaveLength(phase ? 1 : 0);
    expect(view.payload.entertainmentReservations).toHaveLength(lanes);
    expect(view.payload.incomplete).toBe(true);
  });

  it("uses saved seat overrides, exact local room times, and undisturbed all-day labels", () => {
    const early = { ...seat(a), startAt: iso("16:00"), endAt: iso("17:00") };
    const room = seat(a, "prime-room");
    const input = day([a], [early, room]);
    expect(staffDayView(input, "now", at("15:00")).payload.plan.reservations).toEqual([early]);
    expect(staffDayView(input, "now", at("18:00")).payload.plan.reservations).toEqual([room]);
    expect(staffDayView(input, "all", at("18:00")).payload).toBe(input);
    expect(input.plan.reservations).toEqual([early, room]);
  });

  it("flags unverified local intervals without guessing a time or hiding the hold", () => {
    const input = day([a], [{ ...seat(a), endAt: null }]);
    const view = staffDayView(input, "now", at("14:00"));
    expect(view.phases.get(a.id)).toBe("Time needs review");
    expect(view.payload.plan.reservations).toHaveLength(1);
  });

  it("supports a booking-only event with overnight cleanup in absolute time", () => {
    const e = { ...party("vip-1"), endAt: "2027-01-06T00:15:00-05:00" };
    const input = day([e], [seat(e)]);
    expect(staffDayView(input, "time", new Date("2027-01-06T05:44:00Z")).phases.get(e.id)).toBe("Cleanup");
    expect(staffDayView(input, "time", new Date("2027-01-06T05:45:00Z")).payload.plan.events).toEqual([]);
  });

  it("warns only visible parties about overlapping buffered seating including in Later", () => {
    const b = party("b", "21:00", "22:00");
    const input = day([a, b], [seat(a), seat(b)]);
    expect(staffDayView(input, "now", at("19:30")).conflictIds.size).toBe(0);
    expect(staffDayView(input, "now", at("20:00")).conflictIds).toEqual(new Set(["a", "b"]));
    const later = staffDayView(input, "later", at("18:00"));
    expect(later.payload.plan.events).toEqual([b]);
    expect(later.payload.plan.reservations).toEqual([seat(b)]);
    expect(later.conflictIds).toEqual(new Set(["b"]));
  });

  it("uses linked resource IDs and exact overlaps, not adjacent bookings, for lane warnings", () => {
    const b = party("b");
    b.source.verifiedSourceEventIds = ["linked"];
    const other = { ...lane(b, "18:30", "19:30"), tripleseatEventId: "linked", eventName: "Different label" };
    const input = day([a, b], [], [lane(a), other]);
    expect(staffDayView(input, "all", at("12:00")).conflictIds).toEqual(new Set(["a", "b"]));
    expect(staffDayView(input, "time", at("18:30")).conflictIds).toEqual(new Set(["a", "b"]));
    expect(staffDayView(input, "time", at("19:00")).conflictIds.size).toBe(0);
    expect(staffDayView(day([a, b], [], [lane(a), lane(b, "19:00", "20:00")]), "all", at("12:00")).conflictIds.size).toBe(0);
  });
});
