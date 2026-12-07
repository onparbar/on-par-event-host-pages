import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import StaffingDashboard from "../StaffingDashboard";
import type { StaffingState } from "@/lib/staffing/storage";
import { MANUAL_BROOKE } from "@/lib/staffing/domain";

const hooks = vi.hoisted(() => ({ index: 0, draft: null as string[] | null, setters: [] as Array<ReturnType<typeof vi.fn>> }));
vi.mock("react", async (original) => ({ ...await original<typeof import("react")>(),
  useState: (initial: unknown) => {
    const index = hooks.index++;
    const setter = hooks.setters[index] ??= vi.fn();
    return [index === 3 ? hooks.draft : initial, setter];
  },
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
type ElementProps = { children?: unknown; value?: string; disabled?: boolean; onClick?: () => void; onChange?: () => void };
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
  hooks.index = 0; hooks.draft = null; hooks.setters = [];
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

  it("allows partial coverage with no required confirmation flag or modal", async () => {
    const partial = { ...state, shifts: [{ ...shifts[0], endAt: "2026-12-08T00:00:00Z" }, shifts[1]] };
    expect((await save(partial)).choices).toEqual([{ shiftId: shifts[0].shiftId }, { shiftId: shifts[1].shiftId }]);
    expect(globalThis.confirm).not.toHaveBeenCalled();
  });

  it.each([event.startAt, null])("saves a selected team despite overlapping or unknown prior-event timing (%s)", async (startAt) => {
    const warning = { ...state, events: [event, { ...earlier, startAt, endAt: event.endAt }] };
    expect((await save(warning)).choices).toEqual(shifts.map(({ shiftId }) => ({ shiftId })));
    expect(globalThis.confirm).not.toHaveBeenCalled();
  });

  it("replaces a selected shift for the same canonical employee instead of disabling the alternative", () => {
    const first = { ...shifts[0], employeeName: MANUAL_BROOKE.employeeName };
    const alternative = { ...first, shiftId: "alternative-shift", employeeId: "other-provider-id" };
    const initialState = { ...state, shifts: [first, shifts[1], alternative], reconciliation: { ...state.reconciliation!,
      assignments: state.reconciliation!.assignments.map((row) => row.employeeId === first.employeeId ? { ...row, employeeName: MANUAL_BROOKE.employeeName } : row) } };
    hooks.index = 0;
    const tree = elements(StaffingDashboard({ rolloutEnabled: true, initialFresh: true, initialEventId: event.eventId, initialState, window }));
    const checkbox = tree.find((element) => element.type === "input" && element.props.value === alternative.shiftId)!;
    expect(checkbox.props.disabled).not.toBe(true);
    checkbox.props.onChange!();
    expect(hooks.setters[3]).toHaveBeenCalledExactlyOnceWith([shifts[1].shiftId, alternative.shiftId]);
  });
});
