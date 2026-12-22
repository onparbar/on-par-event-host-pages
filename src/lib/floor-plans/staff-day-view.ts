import { detectEntertainmentConflicts, validEntertainmentInterval } from "@/lib/entertainment/domain";
import { reservationOccupancy } from "@/lib/operations/reservation-buffer";
import { areaUsesSeatingBuffer, floorPlanAreaBelongsToSection, getFloorPlanArea } from "./configuration/areas";
import { detectFloorPlanConflicts } from "./conflicts";
import { eventForFloorPlanEntertainment } from "./presentation";
import type { StaffFloorPlanPayload } from "./staff-publication";

export type PlanMode = "all" | "now" | "later" | "time";

// The karaoke-side conversation wall is shared. Use the room actually assigned
// to this party, not the wall's historic VIP 1 parent or the contract request.
export function assignedVipRoom(plan: StaffFloorPlanPayload["plan"], eventId: string) {
  const seats = plan.reservations.filter(r => r.floorPlanEventId === eventId &&
    (r.reservationType === "room" || r.reservationType === "seating") && areaUsesSeatingBuffer(r.areaId));
  const vip = seats.find(r => r.areaId === "vip-1" || r.areaId === "vip-2");
  return vip && seats.every(r => floorPlanAreaBelongsToSection(r.areaId, vip.areaId))
    ? getFloorPlanArea(vip.areaId) : null;
}

type Interval = { startAt: string | null; endAt: string | null };

function booked({ startAt, endAt }: Interval) {
  return startAt && endAt && validEntertainmentInterval(startAt, endAt) ? { startAt, endAt } : null;
}

/** Display projection only. Keep the original reservation times for labels and conflict detection. */
export function staffDayView(source: StaffFloorPlanPayload, mode: PlanMode, instant: Date) {
  const { plan, entertainmentReservations } = source;
  const at = instant.getTime();
  const point = mode === "now" || mode === "time";
  const phases = new Map<string, string>();
  const active = (time: { startAt: string; endAt: string }) =>
    Date.parse(time.startAt) <= at && at < Date.parse(time.endAt);

  // Resolve shared resources against the full roster, not a filtered list of similar names.
  const owners = new Map(entertainmentReservations.map((row) => [
    row.id, eventForFloorPlanEntertainment(plan, row)?.id,
  ]));
  let payload = source;
  if (mode !== "all") {
    const visible = new Set<string>();
    const review = new Set<string>();
    for (const event of plan.events) {
      const time = booked(event);
      if (!time) review.add(event.id);
      if (mode === "later") {
        if (time && Date.parse(time.startAt) > at) visible.add(event.id);
      } else if (!time || active(time)) visible.add(event.id);
    }

    function show(id: string, interval: ReturnType<typeof booked>) {
      if (!point) return visible.has(id);
      if (interval && !active(interval)) return false;
      // Never treat a missing/ambiguous hold interval as a free table.
      if (!interval) review.add(id);
      visible.add(id);
      return true;
    }
    const reservations = plan.reservations.filter((row) => show(row.floorPlanEventId,
      areaUsesSeatingBuffer(row.areaId) ? reservationOccupancy(row.startAt, row.endAt) : booked(row),
    ));
    const entertainment = entertainmentReservations.filter((row) => {
      const id = owners.get(row.id);
      return row.active && id && show(id, booked(row));
    });
    const events = plan.events.filter((event) => visible.has(event.id));
    if (point) {
      for (const event of events) {
        const time = booked(event);
        phases.set(event.id, !time || review.has(event.id) ? "Time needs review" :
          at < Date.parse(time.startAt) ? "Setup" : at >= Date.parse(time.endAt) ? "Cleanup" : "In progress");
      }
    }
    payload = { ...source, plan: { ...plan, events, reservations }, entertainmentReservations: entertainment };
  }

  // A hidden party or an unlinked activity can still conflict with a visible booking.
  const conflictIds = new Set<string>();
  const shown = new Set(payload.plan.events.map((event) => event.id));
  for (const conflict of detectFloorPlanConflicts(plan)) {
    if (point && !active(conflict)) continue;
    for (const id of conflict.eventIds) if (shown.has(id)) conflictIds.add(id);
  }
  for (const conflict of detectEntertainmentConflicts(entertainmentReservations)) {
    if (point && !active(conflict)) continue;
    for (const id of conflict.reservationIds) {
      const owner = owners.get(id);
      if (owner && shown.has(owner)) conflictIds.add(owner);
    }
  }
  return { payload, conflictIds, phases };
}
