import "server-only";
import { isValidEntertainmentDate, localDateForIso } from "@/lib/entertainment/time";
import { getFloorPlanArea, seatingInventoryForArea } from "@/lib/floor-plans/configuration/areas";
import { isVipOnlyFloorPlanEvent } from "@/lib/floor-plans/generator";
import { floorPlanEventSourceIds } from "@/lib/floor-plans/identity";
import { projectDecemberOwnerHoldFloorPlanVisibility } from "@/lib/floor-plans/owner-holds";
import { summarizeEventSeating } from "@/lib/floor-plans/seating-summary";
import { getFloorPlanStorage } from "@/lib/floor-plans/storage";
import type { FloorPlanDocument, FloorPlanEvent } from "@/lib/floor-plans/types";
import { findOperationalFloorPlanEvent, operationalFloorPlanEventId } from "./floor-plan-context";

export type StaffFloorReadiness = {
  status: "approved" | "draft" | "missing" | "unavailable" | "seating-review";
  coveredSeats: number | null;
  message: string;
};

const missing: StaffFloorReadiness = { status: "missing", coveredSeats: null, message: "No saved floor plan. See manager." };
const unavailable: StaffFloorReadiness = { status: "unavailable", coveredSeats: null, message: "Floor plan not verified. See manager." };

function readiness(plan: FloorPlanDocument, saved: FloorPlanEvent, guestCount = saved.guestCount): StaffFloorReadiness {
  const event = guestCount === saved.guestCount ? saved : { ...saved, guestCount };
  if (event.source.staffLayoutSourceUnconfirmed || event.unresolvedAreaNames.length || !event.contractedAreaIds.length ||
    event.contractedAreaIds.some((id) => !getFloorPlanArea(id))) return unavailable;

  const seatingExpected = !isVipOnlyFloorPlanEvent(event) && event.contractedAreaIds.some((id) =>
    id === "facility" || getFloorPlanArea(id)!.capacity > 0 || seatingInventoryForArea(id).length > 0);
  let coveredSeats: number | null = null;
  if (seatingExpected) {
    const summary = summarizeEventSeating(event, plan.reservations, { includeManualSeating: true });
    if (!summary.requiredInterval || localDateForIso(summary.requiredInterval.startAt) !== plan.eventDate ||
      !Number.isInteger(event.guestCount) || event.guestCount <= 0) return unavailable;
    coveredSeats = summary.coveredCapacity;
    if (!summary.fullEventCoverage) {
      const seatsAssigned = plan.reservations.some((row) => row.floorPlanEventId === event.id &&
        (row.reservationType === "seating" || (row.reservationType === "room" && getFloorPlanArea(row.areaId)?.capacity)));
      const message = !seatsAssigned ? "No seats assigned. See manager."
        : coveredSeats > 0 && coveredSeats < event.guestCount ? `${coveredSeats} of ${event.guestCount} seats covered. See manager.`
        : "Check full-event seating with a manager.";
      return { status: "seating-review", coveredSeats, message };
    }
  }
  const approved = guestCount === saved.guestCount && plan.status === "Approved" && plan.approvedAt &&
    !event.source.floorPlanChanges?.some((change) => change.assignmentsReconciled === false) &&
    !event.source.seatingGenerationIssues?.some((issue) => issue.blocking);
  return approved
    ? { status: "approved", coveredSeats, message: "Saved floor plan approved." }
    : { status: "draft", coveredSeats, message: "Draft floor plan. Confirm with a manager." };
}

/** One saved document for the day. Never generate, reconcile or refresh live bookings on the dashboard. */
export async function loadStaffFloorReadiness(
  date: string, requests?: readonly (string | { eventId: string; guestCount?: number })[],
): Promise<Record<string, StaffFloorReadiness>> {
  const currentCounts = new Map<string, number>();
  const eventIds = requests?.map((request) => {
    if (typeof request === "string") return request;
    const { eventId, guestCount } = request;
    const previous = currentCounts.get(eventId);
    // A missing or conflicting current count must not fall back to the saved headcount.
    currentCounts.set(eventId, previous !== undefined && previous !== guestCount ? 0 : guestCount ?? 0);
    return eventId;
  });
  const fallback = (value: StaffFloorReadiness) => Object.fromEntries((eventIds ?? []).map((id) => [id, value]));
  if (!isValidEntertainmentDate(date) || eventIds?.length === 0) return fallback(unavailable);
  try {
    const saved = await getFloorPlanStorage().get(date);
    if (!saved) return fallback(missing);
    if (saved.eventDate !== date) return fallback(unavailable);
    const plan = projectDecemberOwnerHoldFloorPlanVisibility(saved);
    const ids = eventIds ?? plan.events.flatMap((event) => [...floorPlanEventSourceIds(event), operationalFloorPlanEventId(event)]);
    return Object.fromEntries([...new Set(ids)].map((id) => {
      const event = findOperationalFloorPlanEvent(plan.events, id);
      if (event) return [id, readiness(plan, event, currentCounts.get(id))];
      const ambiguous = plan.events.some((candidate) => findOperationalFloorPlanEvent([candidate], id));
      return [id, ambiguous ? unavailable : missing];
    }));
  } catch {
    return fallback(unavailable);
  }
}
