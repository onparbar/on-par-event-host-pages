import { isValidEntertainmentDate } from "@/lib/entertainment/time";
import type { FloorPlanDocument } from "@/lib/floor-plans/types";
import { findOperationalFloorPlanEvent, operationalFloorPlanEventId } from "@/lib/operations/floor-plan-context";
import type { StaffingCard } from "@/lib/staffing/service";

/** Project the same saved, public assignments as Home without refreshing the provider roster. */
export async function loadFloorStaff(
  publications: readonly { plan: FloorPlanDocument }[],
  today: string,
): Promise<Record<string, StaffingCard>> {
  if (process.env.EVENT_HOST_PUBLIC_STAFFING_ENABLED !== "true") return {};
  const events = publications.flatMap(({ plan }) => {
    const date = plan.eventDate;
    if (date < today || !isValidEntertainmentDate(date)) return [];
    return plan.events.flatMap((event) => {
      const eventId = operationalFloorPlanEventId(event);
      if (!/^[1-9]\d*$/.test(eventId) || findOperationalFloorPlanEvent(plan.events, eventId) !== event) return [];
      return [{ eventId, date, startAt: event.startAt, endAt: event.endAt }];
    });
  });
  if (!events.length) return {};
  try {
    const { loadStaffingCards } = await import("@/lib/staffing/service");
    return await loadStaffingCards(events, { allowPublicAssignments: true });
  } catch {
    return {};
  }
}
