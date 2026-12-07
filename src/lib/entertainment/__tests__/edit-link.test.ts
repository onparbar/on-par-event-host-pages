import { describe, expect, it } from "vitest";
import { entertainmentEditRequest, findEntertainmentEditReservation } from "../edit-link";
import type { EntertainmentDayPayload, EntertainmentReservation } from "../types";

const reservation: EntertainmentReservation = {
  id: "reservation-1", syncKey: null, localEventId: "local-1", tripleseatEventId: "77", tripleseatBookingId: null,
  eventName: "Redacted event", operatingDate: "2026-12-07", resourceId: "bowling-1", resourceCategory: "bowling", resourceName: "Bowling Lane 1",
  startAt: "2026-12-07T18:00:00Z", endAt: "2026-12-07T20:00:00Z", sourceStartAt: null, sourceEndAt: null, sourceResourceId: null,
  eventColor: "#297025", colorSource: "manual", source: "manual", sourceReference: null, manualOverride: true, hasSourceUpdate: false,
  needsReview: false, reviewIssues: [], autoAssigned: false, notes: "", sourceUpdatedAt: null, lastTripleseatSyncAt: null, active: true,
  createdAt: "2026-12-07T12:00:00Z", updatedAt: "2026-12-07T12:00:00Z", updatedBy: "redacted",
};
const request = { date: "2026-12-07", reservationId: "reservation-1", eventId: "77" };
const payload: EntertainmentDayPayload = {
  date: request.date, events: [], reservations: [reservation], conflicts: [], sync: null, sourceMode: "mock", warnings: [], missingEnvironmentVariables: [], canEdit: true,
};

describe("Event Host source editor links", () => {
  it("accepts only a complete valid date and opaque reservation ID", () => {
    expect(entertainmentEditRequest(request)).toEqual(request);
    expect(entertainmentEditRequest({ ...request, eventId: undefined })).toEqual({ ...request, eventId: null });
  });

  it.each([
    {}, { ...request, date: "2026-02-30" }, { ...request, date: [request.date] },
    { ...request, reservationId: [request.reservationId] }, { ...request, eventId: ["77"] },
    { ...request, reservationId: "../another-block" }, { ...request, reservationId: "x".repeat(201) },
    { ...request, eventId: "" }, { ...request, date: undefined },
  ])("rejects ambiguous or malformed request %j", (query) => {
    expect(entertainmentEditRequest(query)).toBeNull();
  });

  it("resolves the exact existing active block without changing the payload", () => {
    const before = JSON.stringify(payload);
    expect(findEntertainmentEditReservation(payload, request)).toBe(reservation);
    expect(JSON.stringify(payload)).toBe(before);
  });

  it("supports a manual source block with no event ID", () => {
    expect(findEntertainmentEditReservation(payload, { ...request, eventId: null })).toBe(reservation);
    expect(findEntertainmentEditReservation({ ...payload, reservations: [{ ...reservation, tripleseatEventId: null }] }, { ...request, eventId: "local-1" })?.id).toBe(reservation.id);
  });

  it.each([
    { ...payload, canEdit: false },
    { ...payload, date: "2026-12-08" },
    { ...payload, reservations: [] },
    { ...payload, reservations: [{ ...reservation, active: false }] },
    { ...payload, reservations: [{ ...reservation, operatingDate: "2026-12-08" }] },
    { ...payload, reservations: [{ ...reservation, tripleseatEventId: "88" }] },
    { ...payload, reservations: [reservation, reservation] },
    { ...payload, reservations: [{ ...reservation, id: "different-block" }] },
  ])("never substitutes a missing, inactive, ambiguous or differently scoped block", (day) => {
    expect(findEntertainmentEditReservation(day, request)).toBeNull();
  });
});
