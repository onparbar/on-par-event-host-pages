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
  const approved = { fingerprint: "sample", approvedAt: "2027-01-08T14:00:00Z" };
  it("clears only approved areas from pending filters and retains the original checks", () => {
    const pending: AdminEventCompleteness = { ...event, issueCount: 2, checks: [
      { key: "floor-plan", status: "needs-review", label: "Floor plan", detail: "Draft" },
      { key: "food-quantities", status: "missing", label: "Food quantities", detail: "No quantities" },
    ] };
    const plan = eventReview({ ...pending, readiness: { "Floor plan": approved } }, []);
    expect(plan.matches("Plans pending")).toBe(false);
    expect(plan.matches("Needs review")).toBe(true);
    expect(plan.cells.find(c => c.area === "Floor plan")).toMatchObject({
      status: "Review", checks: [pending.checks[0]], issues: [], approval: approved,
    });
    const both = eventReview({ ...pending, readiness: { "Floor plan": approved, Kitchen: approved } }, []);
    expect(both.matches("Needs review")).toBe(false);
    expect(both.cells.find(c => c.area === "Kitchen")).toMatchObject({
      status: "Missing", checks: [pending.checks[1]], issues: [], approval: approved,
    });
  });
  it("requires separate approvals for combined conflicts without removing blocking overlaps", () => {
    const plan = eventReview({ ...event, readiness: { "Floor plan": approved } }, [conflict]);
    expect(plan.matches("Needs review")).toBe(true);
    expect(plan.cells.find(c => c.area === "Schedule")?.approval).toBeUndefined();
    const both = eventReview({ ...event, readiness: { "Floor plan": approved, Schedule: approved } }, [conflict]);
    expect(both.matches("Needs review")).toBe(false);
    expect(both.matches("Conflicts")).toBe(true);
    expect(both.overlaps).toEqual([conflict]);
  });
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
    const empty = eventReview({ ...event, issueCount: 1, readiness: { Staff: approved }, checks: [
      { key: "staff-assignments", status: "missing", label: "Staff", detail: "No staff" },
    ] }, []);
    expect(empty.matches("Unassigned")).toBe(true);
    expect(empty.matches("Needs review")).toBe(true);
    expect(empty.cells.find(c => c.area === "Staff")).toMatchObject({
      status: "Assign", flagged: false, approval: undefined,
    });
  });
});
