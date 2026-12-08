import { describe, expect, it } from "vitest";
import { generateKitchenChecklist } from "@/lib/kitchen/rules";
import { MOCK_KITCHEN_EVENTS } from "@/lib/kitchen/fixtures";
import { kitchenAssignedEventStaff, kitchenFoodRunnerPrefill } from "../staff-prefill";

describe("automatic kitchen event-team names", () => {
  const checklist = { ...generateKitchenChecklist(MOCK_KITCHEN_EVENTS[0]), staffingFoodRunners: [" Assigned A ", "Assigned B", "Assigned A", ""] };
  it("shows every unique assigned name without changing saved kitchen roles or prep evidence", () => {
    const before = structuredClone(checklist);
    expect(kitchenFoodRunnerPrefill(checklist)).toBe("Assigned A, Assigned B");
    expect(checklist).toEqual(before);
  });
  it("preserves a manually selected runner, legacy BWA, saved blank, and local clear", () => {
    for (const manual of [{ foodRunners: ["Ryan"] }, { foodRunnerOrBwa: "Saved BWA" }, { assignmentUpdatedAt: "2026-12-07T19:00:00Z" }]) {
      expect(kitchenFoodRunnerPrefill({ ...checklist, ...manual })).toBeUndefined();
    }
    expect(kitchenFoodRunnerPrefill(checklist, true)).toBeUndefined();
  });
  it("does not invent a name for unassigned or VIP sheets", () => {
    expect(kitchenFoodRunnerPrefill({ ...checklist, staffingFoodRunners: [] })).toBeUndefined();
    expect(kitchenFoodRunnerPrefill({ ...checklist, event: { ...checklist.event, eventId: "vip-501" } })).toBeUndefined();
  });
  it("shows the current event team separately from saved roles, while authoritative removal does not revive an older default", () => {
    const assigned = { ...checklist, assignedStaffNames: ["Current Team A", "Current Team B"], foodRunners: ["Saved Runner"], assignmentUpdatedAt: "2026-12-07T19:00:00Z" };
    expect(kitchenAssignedEventStaff(assigned)).toBe("Current Team A, Current Team B");
    expect(kitchenFoodRunnerPrefill(assigned)).toBeUndefined();
    expect(kitchenAssignedEventStaff({ ...assigned, assignedStaffNames: [] })).toBeUndefined();
    expect(kitchenFoodRunnerPrefill({ ...checklist, assignedStaffNames: [] })).toBeUndefined();
  });
});
