import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import StaffingDashboard from "../StaffingDashboard";
import type { StaffingState } from "@/lib/staffing/storage";

const hooks = vi.hoisted(() => ({ index: 0, draft: null as string[] | null }));
vi.mock("react", async (original) => ({ ...await original<typeof import("react")>(),
  useState: (initial: unknown) => [hooks.index++ === 3 ? hooks.draft : initial, vi.fn()],
}));

const window = { startDate: "2026-12-07", endDate: "2026-12-13", shiftStartDate: "2026-12-06" };
const event = { eventId: "111", eventName: "Later event", date: "2026-12-07", startAt: "2026-12-07T22:00:00Z", endAt: "2026-12-08T01:00:00Z" };
const earlier = { ...event, eventId: "222", eventName: "Earlier event", startAt: "2026-12-07T18:00:00Z", endAt: "2026-12-07T21:00:00Z" };
const shifts = ["First employee", "Second employee"].map((employeeName, index) => ({
  shiftId: `shift-${index}`, employeeId: `employee-${index}`, employeeName, startAt: "2026-12-07T17:00:00Z", endAt: "2026-12-08T02:00:00Z",
}));
const state: StaffingState = { version: 4, events: [event, earlier], shifts, dailyScheduleComplete: true,
  keepClearEventIds: [], policy: {}, failure: null, lastAttemptAt: null,
  reconciliation: { window, dataStatus: "verified", lastSuccessfulSyncAt: "2026-12-07T15:00:00Z", eventStatuses: { 111: "assigned", 222: "assigned" }, reviews: [], alerts: [],
    assignments: [...shifts.map((shift) => ({ eventId: event.eventId, eventDate: event.date, employeeId: shift.employeeId,
      employeeName: shift.employeeName, shiftId: shift.shiftId, source: "manual" as const })),
    { eventId: earlier.eventId, eventDate: earlier.date, employeeId: shifts[0].employeeId, employeeName: shifts[0].employeeName,
      shiftId: shifts[0].shiftId, source: "manual" }],
  } };
type ElementProps = { children?: unknown; onClick?: () => void };
function elements(node: unknown): Array<ReactElement<ElementProps>> {
  if (!node || typeof node !== "object") return [];
  if (Array.isArray(node)) return node.flatMap(elements);
  const element = node as ReactElement<ElementProps>;
  return [element, ...elements(element.props?.children)];
}
async function save(initialState = state, count = 2) {
  hooks.index = 0;
  const tree = elements(StaffingDashboard({ rolloutEnabled: true, initialFresh: true, initialEventId: event.eventId, initialState, window }));
  const button = tree.find((element) => element.type === "button" &&
    Array.isArray(element.props.children) && element.props.children.join("") === `Save staffing team (${count})`)!;
  button.props.onClick!();
  await new Promise<void>((resolve) => setImmediate(resolve));
  return JSON.parse(vi.mocked(fetch).mock.calls[0][1]!.body as string);
}
beforeEach(() => {
  hooks.index = 0; hooks.draft = null;
  vi.stubGlobal("confirm", vi.fn(() => true));
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ state, fresh: true })));
});
afterEach(() => vi.unstubAllGlobals());

describe("Admin team saves preserve other event memberships", () => {
  it("saves multiple selected employees without a move flag or move confirmation", async () => {
    expect(await save()).toEqual({ action: "replace-team", eventId: event.eventId, eventDate: event.date,
      choices: shifts.map(({ shiftId }) => ({ shiftId })), expectedVersion: state.version });
    expect(globalThis.confirm).not.toHaveBeenCalled();
  });

  it("retains the explicit warning for removing unchecked staff only from the selected event", async () => {
    hooks.draft = [shifts[1].shiftId];
    expect((await save(state, 1)).choices).toEqual([{ shiftId: shifts[1].shiftId }]);
    expect(globalThis.confirm).toHaveBeenCalledWith("This will remove unchecked staff from this event. Continue?");
  });

  it("retains partial-coverage confirmation without implying an assignment will be moved", async () => {
    const partial = { ...state, shifts: [{ ...shifts[0], endAt: "2026-12-08T00:00:00Z" }, shifts[1]] };
    expect((await save(partial)).choices).toEqual([{ shiftId: shifts[0].shiftId, confirmPartialCoverage: true }, { shiftId: shifts[1].shiftId }]);
    expect(globalThis.confirm).toHaveBeenCalledWith("One or more shifts do not cover the full event. The event will still need review. Continue?");
  });
});
