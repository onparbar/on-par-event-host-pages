import type { AdminCompletenessKey, AdminEventCompleteness, AdminOperationsConflict } from "@/lib/admin-operations";

export const columns = ["Staff", "Floor plan", "Kitchen", "Itinerary", "Contract", "Schedule"] as const;
export type Area = typeof columns[number];
export type Filter = "Events" | "Needs review" | "Unassigned" | "Plans pending" | "Conflicts";
export type ReadinessApproval = { fingerprint: string; approvedAt: string | null };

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
    const conflicts = overlaps.filter(c => area === "Schedule" ? c.kind === "entertainment" || c.kind === "combined"
      : area === "Floor plan" && c.kind !== "entertainment");
    const missing = issues.some(check => check.status === "missing");
    const status = conflicts.length ? "Conflict" : missing ? (area === "Staff" ? "Assign" : "Missing")
      : issues.length ? "Review" : checks.length && checks.every(c => c.status === "not-applicable") ? "N/A"
      : !checks.length && !(area === "Contract" && event.contractVerified) ? "Unknown" : "Ready";
    const flagged = status === "Review" || status === "Missing" || status === "Conflict";
    const approval = flagged ? event.readiness?.[area] : undefined;
    return { area, status, checks, conflicts, flagged, approval, issues: approval?.approvedAt ? [] : issues };
  });
  const matches = (filter: Filter) => {
    switch (filter) {
      case "Events": return true;
      case "Needs review": return cells.some(cell => cell.issues.length || (cell.conflicts.length && !cell.approval?.approvedAt));
      case "Unassigned": return cells.some(cell => cell.status === "Assign");
      case "Plans pending": return cells.some(cell => cell.area === "Floor plan" && cell.issues.length > 0);
      case "Conflicts": return overlaps.length > 0;
    }
  };
  return { event, overlaps, cells, matches };
}

export type Review = ReturnType<typeof eventReview>;
