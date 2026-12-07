import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StaleSaveError } from "@/lib/stale-save";
import { MANUAL_BROOKE, reconcileStaffing, type CorporateStaffShift, type StaffingAssignment, type StaffingEvent } from "../domain";
import { loadOperationalStaffingRoster, saveOperationalStaffingTeam } from "../operational";
import { loadStaffingCards, loadStaffingPrefills, refreshStaffing } from "../service";
import { emptyStaffingState, type StaffingState } from "../storage";

vi.mock("server-only", () => ({}));
const now = new Date("2026-12-07T15:00:00Z"), date = "2026-12-07";
const event: StaffingEvent = { eventId: "501", eventName: "Synthetic evening event", date,
  startAt: `${date}T18:00:00-05:00`, endAt: `${date}T21:00:00-05:00` };
const other: StaffingEvent = { ...event, eventId: "502", eventName: "Synthetic other event" };
const partial: CorporateStaffShift = { shiftId: "published-partial", employeeId: "employee-1", employeeName: "Synthetic staff", corporate: false,
  startAt: `${date}T10:00:00-05:00`, endAt: `${date}T11:00:00-05:00` };
function dependencies(initial = emptyStaffingState(), schedule = [partial]) {
  let state = structuredClone(initial);
  return { now, getSecret: () => "synthetic-unrestricted-selection-session-secret",
    load: vi.fn(async () => structuredClone(state)),
    save: vi.fn(async (next: StaffingState, version: number) => {
      if (state.version !== version || next.version !== version) throw new StaleSaveError();
      state = structuredClone({ ...next, version: version + 1 });
      return structuredClone(state);
    }), readEvents: vi.fn(async () => [event, other]), readShifts: vi.fn(async () => schedule) };
}
async function fresh(schedule = [partial]) {
  return refreshStaffing({ ...dependencies(emptyStaffingState(), schedule), save: async (next) => next });
}
async function saveTeam(dep: ReturnType<typeof dependencies>, choices: Parameters<typeof saveOperationalStaffingTeam>[0]["choices"], target = event) {
  const roster = (await loadOperationalStaffingRoster(target.eventId, target.date, dep))!;
  return saveOperationalStaffingTeam({ eventId: target.eventId, eventDate: target.date,
    expectedVersion: roster.version, reviewToken: roster.reviewToken, choices }, dep);
}
beforeEach(() => vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Real provider/storage calls are forbidden."); })));
afterEach(() => { expect(fetch).not.toHaveBeenCalled(); vi.unstubAllGlobals(); });

describe("explicit manual choices override schedule advisories", () => {
  it.each(["overlap", "unknown"])("saves partial-day staff with an %s other assignment, retains warnings and prefills without confirmations", async (risk) => {
    const initial = await fresh();
    const existing: StaffingAssignment = { eventId: risk === "overlap" ? other.eventId : "missing-other", eventDate: date,
      employeeId: partial.employeeId, employeeName: partial.employeeName, shiftId: partial.shiftId, source: "manual" };
    initial.reconciliation!.assignments = [existing];
    const dep = dependencies(initial);
    const roster = (await loadOperationalStaffingRoster(event.eventId, date, dep))!;
    expect(roster.shifts[0]).toMatchObject({ coversEvent: false, conflict: true });
    await saveTeam(dep, [{ shiftId: partial.shiftId }]);
    const saved = await dep.load();
    expect(saved.reconciliation!.assignments).toContainEqual(existing);
    expect(saved.reconciliation!.assignments).toContainEqual({ ...existing, eventId: event.eventId });
    expect(saved.reconciliation!.eventStatuses[event.eventId]).toBe("review");
    expect(saved.reconciliation!.reviews).toContainEqual({ code: "manual-coverage", eventIds: [event.eventId], shiftId: partial.shiftId });
    expect(saved.reconciliation!.reviews).toContainEqual(expect.objectContaining({
      code: risk === "overlap" ? "overlapping-shifts" : "unverified-assignment", eventIds: [event.eventId],
    }));
    const options = { ...dep, allowPublicAssignments: true };
    expect(await loadStaffingCards([event], options)).toEqual({ [`${date}:501`]: { status: "review", names: [partial.employeeName] } });
    expect(await loadStaffingPrefills([event], options)).toEqual({ 501: [partial.employeeName] });
    for (const invalid of [
      { ...saved, failure: "events" as const },
      { ...saved, reconciliation: { ...saved.reconciliation!, eventStatuses: { 501: "unverified" as const } } },
      { ...saved, events: [...saved.events, event] },
      { ...saved, shifts: [{ ...partial, startAt: "2026-12-06T10:00:00-05:00", endAt: "2026-12-06T11:00:00-05:00" }] },
    ]) expect(await loadStaffingPrefills([event], { ...options, load: async () => invalid })).toEqual({});
    expect(await loadStaffingPrefills([{ ...event, startAt: `${date}T18:01:00-05:00` }], options)).toEqual({});
    expect(await loadStaffingPrefills([event], { ...options, now: new Date(now.getTime() + 46 * 60_000) })).toEqual({});
  });

  it("allows approved manual Brooke despite another overlapping team, without forging a provider shift", async () => {
    const initial = await fresh([]);
    const existing: StaffingAssignment = { eventId: other.eventId, eventDate: date, ...MANUAL_BROOKE, shiftId: null, source: "manual" };
    initial.reconciliation!.assignments = [existing];
    const dep = dependencies(initial, []);
    await saveTeam(dep, [{ manualEmployeeId: MANUAL_BROOKE.employeeId }]);
    const saved = await dep.load();
    expect(saved.shifts).toEqual([]);
    expect(saved.reconciliation!.assignments).toEqual([existing, { ...existing, eventId: event.eventId }]);
    expect(saved.reconciliation!.eventStatuses[event.eventId]).toBe("review");
    expect(await loadStaffingPrefills([event], { ...dep, allowPublicAssignments: true })).toEqual({ 501: [MANUAL_BROOKE.employeeName] });
  });

  it.each(["same", "different"])("preserves a valid prior automatic team when the employee manually shares a %s shift across overlapping events", async (selected) => {
    const first = { ...event, startAt: `${date}T10:00:00-05:00`, endAt: `${date}T11:30:00-05:00` };
    const second = { ...other, startAt: `${date}T11:00:00-05:00`, endAt: `${date}T14:00:00-05:00` };
    const published = { ...partial, corporate: true, startAt: `${date}T09:00:00-05:00`,
      endAt: `${date}T${selected === "same" ? "18" : "12"}:00:00-05:00`, notes: "Event ID: 501" };
    const nextShift = { ...partial, shiftId: "published-next", startAt: `${date}T12:00:00-05:00`, endAt: `${date}T18:00:00-05:00` };
    const dep = dependencies(emptyStaffingState(), selected === "same" ? [published] : [published, nextShift]);
    dep.readEvents.mockResolvedValue([first, second]);
    const initial = await refreshStaffing(dep);
    const automatic = initial.reconciliation!.assignments[0];
    expect(automatic).toMatchObject({ eventId: first.eventId, source: "automatic" });
    await saveTeam(dep, [{ shiftId: selected === "same" ? published.shiftId : nextShift.shiftId }], second);
    const saved = await dep.load();
    expect(saved.reconciliation!.assignments).toContainEqual(automatic);
    expect(saved.reconciliation!.assignments).toHaveLength(2);
    expect(saved.reconciliation!.eventStatuses).toEqual({ 501: "review", 502: "review" });
    const refreshed = await refreshStaffing(dep);
    expect(refreshed.reconciliation!.assignments).toEqual(saved.reconciliation!.assignments);
    expect(await loadStaffingPrefills([first, second], { ...dep, allowPublicAssignments: true })).toEqual({ 502: [partial.employeeName] });
  });

  it("keeps valid prior automatic source membership when another retained manual event's timing is unknown, without inferring a third", () => {
    const published = { ...partial, corporate: true, startAt: `${date}T17:00:00-05:00`, endAt: `${date}T23:00:00-05:00`, notes: "Event ID: 501" };
    const automatic: StaffingAssignment = { eventId: event.eventId, eventDate: date, employeeId: published.employeeId,
      employeeName: published.employeeName, shiftId: published.shiftId, source: "automatic" };
    const unknown: StaffingAssignment = { ...automatic, eventId: "missing-manual", source: "manual" };
    const result = reconcileStaffing({ events: [event, other], shifts: [published], complete: true, now, previousAssignments: [automatic, unknown] });
    expect(result.assignments).toEqual(expect.arrayContaining([automatic, unknown]));
    expect(result.assignments).toHaveLength(2);
    expect(result.eventStatuses[event.eventId]).toBe("review");
    expect(result.reviews).toContainEqual({ code: "unverified-assignment", eventIds: [event.eventId], shiftId: published.shiftId });
  });

  it.each(["invalid-current-time", "wrong-current-day", "duplicate-source"])("still rejects %s before a storage write", async (problem) => {
    const initial = await fresh();
    initial.events = problem === "duplicate-source" ? [...initial.events, other]
      : [{ ...event, startAt: problem === "invalid-current-time" ? "unknown" : "2026-12-06T18:00:00-05:00" }, other];
    const dep = dependencies(initial);
    await expect(saveTeam(dep, [{ shiftId: partial.shiftId }])).rejects.toThrow(/event time|Verify the published schedule/);
    expect(dep.save).not.toHaveBeenCalled();
    expect(await dep.load()).toEqual(initial);
    expect(await loadStaffingPrefills([event], { ...dep, allowPublicAssignments: true })).toEqual({});
  });
});
