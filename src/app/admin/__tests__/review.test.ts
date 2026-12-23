import { describe, expect, it } from "vitest";
import type { AdminOperationsConflict, AdminEventCompleteness } from "@/lib/admin-operations";
import { eventReview, reviewWindow } from "../review";

describe("Admin overview calendar", () => {
  it("uses Sunday through Saturday across a year boundary", () => {
    expect(reviewWindow("2026-12-31", "This week")).toEqual({ startDate: "2026-12-27", endDate: "2027-01-02" });
    expect(reviewWindow("2026-12-31", "Next week")).toEqual({ startDate: "2027-01-03", endDate: "2027-01-09" });
  });

  it("includes all days of a picked month and keeps Eastern dates over DST", () => {
    expect(reviewWindow("2026-12-31", "Month", "2028-02-11")).toEqual({ startDate: "2028-02-01", endDate: "2028-02-29" });
    expect(reviewWindow("2027-03-14", "Tomorrow").startDate).toBe("2027-03-15");
    expect(reviewWindow("2027-01-01", "Pick date", "2026-07-12").startDate).toBe("2026-07-12");
  });
});

describe("Admin readiness filters", () => {
  const event: AdminEventCompleteness = {
    eventName: "Sample", eventId: 23, sourceEventId: "ts:23", date: "2027-01-09", time: "5:00 PM - 6:00 PM",
    color: "#18332f", checks: [], issueCount: 0,
  };
  const conflict: AdminOperationsConflict = {
    id: "overlap", date: event.date, kind: "combined", eventIds: ["ts:23", "24"], resourceId: "vip-2",
    resourceName: "VIP 2", eventNames: ["Sample", "Another"], eventColors: [],
    startAt: "2027-01-09T17:30:00-05:00", endAt: "2027-01-09T18:00:00-05:00", blocking: true,
  };
  it("only flags an overlap on the matching date and exposes both affected areas", () => {
    const row = eventReview(event, [conflict]);
    expect(row.matches("Conflicts")).toBe(true);
    expect(row.matches("Needs review")).toBe(true);
    expect(row.cells.filter(cell => cell.status === "Conflict").map(cell => cell.area)).toEqual(["Floor plan", "Schedule"]);
    expect(eventReview(event, [{ ...conflict, date: "2027-01-10" }]).matches("Conflicts")).toBe(false);
  });
  it("never counts unavailable staff as confirmed unassigned", () => {
    const row = eventReview({ ...event, issueCount: 2, checks: [
      { key: "staff-assignments", status: "needs-review", label: "Staff", detail: "Unavailable" },
      { key: "floor-plan", status: "needs-review", label: "Floor plan", detail: "Draft" },
    ] }, []);
    expect(row.matches("Unassigned")).toBe(false);
    expect(row.matches("Plans pending")).toBe(true);
    const empty = eventReview({ ...event, issueCount: 1, checks: [
      { key: "staff-assignments", status: "missing", label: "Staff", detail: "No staff" },
    ] }, []);
    expect(empty.matches("Unassigned")).toBe(true);
  });
});
