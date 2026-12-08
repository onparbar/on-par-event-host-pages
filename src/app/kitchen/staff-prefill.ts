import type { KitchenChecklist } from "@/lib/kitchen/types";
import { assignedTeamActor } from "@/lib/operations/assigned-team-actor";

export type KitchenSheetChecklist = KitchenChecklist & { assignedStaffNames?: string[]; staffingFoodRunners?: string[] };

/** Assigned event staff are not prep or verification sign-offs. */
export function kitchenAssignedEventStaff(checklist: KitchenSheetChecklist) {
  return !checklist.event.vipBooking && !String(checklist.event.eventId).startsWith("vip-")
    ? assignedTeamActor(checklist.assignedStaffNames) || undefined : undefined;
}

export function canPrefillKitchenFoodRunner(checklist: KitchenChecklist) {
  return !checklist.event.vipBooking && !String(checklist.event.eventId).startsWith("vip-") &&
    checklist.assignmentUpdatedAt == null && !checklist.foodRunners?.length && !checklist.foodRunnerOrBwa;
}

/** An event-assignment default is displayed but never sent to the kitchen Save action. */
export function kitchenFoodRunnerPrefill(checklist: KitchenSheetChecklist, foodRunnerEdited = false) {
  return !foodRunnerEdited && canPrefillKitchenFoodRunner(checklist)
    ? assignedTeamActor(checklist.assignedStaffNames ?? checklist.staffingFoodRunners) || undefined
    : undefined;
}
