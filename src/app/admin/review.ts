import type { AdminCompletenessKey, AdminEventCompleteness, AdminOperationsConflict } from "@/lib/admin-operations";
import { addCalendarDays, startOfWeek } from "@/lib/entertainment/time";

export const columns = ["Staff", "Floor plan", "Kitchen", "Itinerary", "Contract", "Schedule"] as const;
export type Area = typeof columns[number];
export type Filter = "Events" | "Needs review" | "Unassigned" | "Plans pending" | "Conflicts";
export type Period = "Today" | "Tomorrow" | "This week" | "Next week" | "Month" | "Pick date";

export function reviewWindow(today: string, period: Period, selected = today) {
  const week = startOfWeek(today);
  if (period === "This week" || period === "Next week") {
    const startDate = addCalendarDays(week, period === "Next week" ? 7 : 0);
    return { startDate, endDate: addCalendarDays(startDate, 6) };
  }
  if (period === "Month") {
    const startDate = selected.slice(0, 7) + "-01";
    const next = addCalendarDays(startDate, 31).slice(0, 7) + "-01";
    return { startDate, endDate: addCalendarDays(next, -1) };
  }
  const day = period === "Tomorrow" ? addCalendarDays(today, 1) : period === "Today" ? today : selected;
  return { startDate: day, endDate: day };
}

const byArea: Record<Area, AdminCompletenessKey[]> = {
  Staff: ["staff-assignments"],
  "Floor plan": ["floor-plan"],
  Kitchen: ["food-service-time", "food-quantities"],
  Itinerary: ["guest-count", "end-time", "reserved-section"],
  Contract: ["contract"],
  Schedule: ["entertainment-duration"],
};

export function eventReview(event: AdminEventCompleteness, conflicts: AdminOperationsConflict[]) {
  const overlaps = conflicts.filter(c => c.date === event.date &&
    c.eventIds.some(id => id === String(event.eventId) || id === event.sourceEventId));
  const cells = columns.map(area => {
    const checks = event.checks.filter(item => byArea[area].includes(item.key));
    const issues = checks.filter(check => check.status === "missing" || check.status === "needs-review");
    const conflict = overlaps.some(c => area === "Schedule" ? c.kind === "entertainment" || c.kind === "combined"
      : area === "Floor plan" && c.kind !== "entertainment");
    const missing = issues.some(check => check.status === "missing");
    const status = conflict ? "Conflict" : missing ? (area === "Staff" ? "Assign" : "Missing")
      : issues.length ? "Review" : checks.length && checks.every(c => c.status === "not-applicable") ? "N/A"
      : !checks.length && !(area === "Contract" && event.contractVerified) ? "Unknown" : "Ready";
    return { area, status, checks, issues };
  });
  const matches = (filter: Filter) => {
    switch (filter) {
      case "Events": return true;
      case "Needs review": return event.issueCount > 0 || overlaps.length > 0;
      case "Unassigned": return cells.some(cell => cell.status === "Assign");
      case "Plans pending": return cells.some(cell => cell.area === "Floor plan" && cell.issues.length > 0);
      case "Conflicts": return overlaps.length > 0;
    }
  };
  return { event, overlaps, cells, matches };
}

export type Review = ReturnType<typeof eventReview>;
