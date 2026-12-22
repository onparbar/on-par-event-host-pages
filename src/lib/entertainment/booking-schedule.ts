import { createHash } from "node:crypto";
import { floorPlanEventSourceIds } from "../floor-plans/identity";
import { projectDecemberOwnerHoldFloorPlanVisibility } from "../floor-plans/owner-holds";
import type { FloorPlanDocument } from "../floor-plans/types";
import { getEntertainmentResource } from "./resources";
import type { EntertainmentReservation } from "./types";

function bookingRow(row: EntertainmentReservation) {
  return {
    id: row.id,
    operatingDate: row.operatingDate,
    eventId: row.tripleseatEventId ?? row.localEventId ?? null,
    eventName: row.eventName,
    resourceId: row.resourceId,
    resourceName: row.resourceName,
    resourceCategory: row.resourceCategory,
    startAt: row.startAt,
    endAt: row.endAt,
    eventColor: row.eventColor,
    source: row.source,
    manualOverride: row.manualOverride,
    needsReview: row.needsReview,
    updatedAt: row.updatedAt,
  };
}

type BookingRow = Omit<ReturnType<typeof bookingRow>, "source"> & {
  source: EntertainmentReservation["source"] | "floor-plan";
};

/** Send only gaps, preserving the identities and times of existing schedule entries. */
function uncoveredTimes(start: number, end: number, covered: BookingRow[]) {
  const gaps: [number, number][] = [];
  let cursor = start;
  for (const row of covered.sort((a, b) => Date.parse(a.startAt) - Date.parse(b.startAt))) {
    const from = Date.parse(row.startAt);
    if (from >= end) break;
    if (from > cursor) gaps.push([cursor, from]);
    cursor = Math.max(cursor, Date.parse(row.endAt));
    if (cursor >= end) break;
  }
  if (cursor < end) gaps.push([cursor, end]);
  return gaps;
}

/** Project saved VIP assignments on each Bookings read, never as a second writable reservation. */
export function bookingSchedule(
  reservations: readonly EntertainmentReservation[],
  saved: FloorPlanDocument | null,
) {
  const rows: BookingRow[] = reservations.map(bookingRow);
  if (!saved || saved.status === "Archived" || saved.status === "Completed") return rows;

  const plan = projectDecemberOwnerHoldFloorPlanVisibility(saved);
  const events = new Map(plan.events.map((event) => [event.id, event]));
  for (const hold of plan.reservations) {
    if (hold.areaId !== "vip-1" && hold.areaId !== "vip-2") continue;
    if (hold.reservationType !== "room" && hold.reservationType !== "seating") continue;
    const event = events.get(hold.floorPlanEventId);
    if (!event || event.source.staffLayoutSourceUnconfirmed ||
        ["LOST", "PROSPECT", "CANCELLED", "CANCELED", "UNCONFIRMED"].includes(event.status.trim().toUpperCase())) continue;
    const start = Date.parse(hold.startAt ?? "");
    const end = Date.parse(hold.endAt ?? "");
    if (!(end > start)) continue;
    const resource = getEntertainmentResource(`private-room-${hold.areaId}`)!;
    const ids = floorPlanEventSourceIds(event);
    ids.add(event.id);
    const related = rows.filter((row) => row.eventId && ids.has(row.eventId));

    // A saved copy of a guest booking must not resurrect a cancelled or moved native room.
    if (event.tripleseatEventId.startsWith("vip-")) {
      if (!related.some((row) => row.source === "vip-prep")) continue;
      if (hold.source === "generated" && hold.timingSource !== "staff-override" &&
          (event.source.onParBookingAreaIds ?? event.contractedAreaIds).includes(hold.areaId)) continue;
    }
    const covered = related.filter((row) => row.resourceId === resource.id);
    for (const [from, to] of uncoveredTimes(start, end, covered)) {
      const identity = JSON.stringify([plan.eventDate, event.id, hold.areaId, from, to]);
      rows.push({
        id: `floor-plan.${createHash("sha256").update(identity).digest("hex")}`,
        operatingDate: plan.eventDate,
        eventId: event.tripleseatEventId,
        eventName: event.name,
        resourceId: resource.id,
        resourceName: resource.canonicalName,
        resourceCategory: resource.category,
        startAt: new Date(from).toISOString(),
        endAt: new Date(to).toISOString(),
        eventColor: event.color,
        source: "floor-plan",
        manualOverride: hold.source === "manual" || hold.lockedByUser,
        needsReview: plan.status !== "Approved",
        updatedAt: plan.updatedAt,
      });
    }
  }
  return rows;
}
