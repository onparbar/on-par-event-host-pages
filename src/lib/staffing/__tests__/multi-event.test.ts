import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StaleSaveError } from "@/lib/stale-save";
import { MANUAL_BROOKE, reconcileStaffing, type CorporateStaffShift, type StaffingAssignment, type StaffingEvent } from "../domain";
import { loadOperationalStaffingRoster, saveOperationalStaffingTeam } from "../operational";
import { loadStaffingCards, loadStaffingPrefills, refreshStaffing, updateStaffingOverride } from "../service";
import { emptyStaffingState, type StaffingState } from "../storage";

vi.mock("server-only", () => ({}));
const now = new Date("2026-12-07T14:00:00Z"), date = "2026-12-07";
const events: StaffingEvent[] = [10, 12, 14].map((hour, index) => ({ eventId: String(501 + index), eventName: `Synthetic event ${index + 1}`,
  date, startAt: `${date}T${hour}:00:00-05:00`, endAt: `${date}T${hour + 2}:00:00-05:00` }));
const shift: CorporateStaffShift = { shiftId: "synthetic-shift", employeeId: "synthetic-employee", employeeName: "Synthetic employee",
  startAt: `${date}T09:00:00-05:00`, endAt: `${date}T18:00:00-05:00`, corporate: false };
const assignment = (event: StaffingEvent, source: "manual" | "automatic" = "manual"): StaffingAssignment => ({
  eventId: event.eventId, eventDate: event.date, employeeId: shift.employeeId, employeeName: shift.employeeName, shiftId: shift.shiftId, source,
});
function persistence(initial = emptyStaffingState()) {
  let state = structuredClone(initial);
  return { load: vi.fn(async () => structuredClone(state)), save: vi.fn(async (next: StaffingState, version: number) => {
    if (state.version !== version || next.version !== version) throw new StaleSaveError();
    state = structuredClone({ ...next, version: version + 1 });
    return structuredClone(state);
  }) };
}
function dependencies(initial = emptyStaffingState(), sources = events, schedule = [shift]) {
  return { ...persistence(initial), now, getSecret: () => "synthetic-multi-event-review-session-secret",
    readEvents: vi.fn(async () => structuredClone(sources)), readShifts: vi.fn(async () => structuredClone(schedule)) };
}
async function fresh(sources = events, schedule = [shift]) {
  return refreshStaffing({ ...dependencies(emptyStaffingState(), sources, schedule), save: async (next) => next });
}
async function saveTeam(dep: ReturnType<typeof dependencies>, event: StaffingEvent, choices: Parameters<typeof saveOperationalStaffingTeam>[0]["choices"]) {
  const roster = (await loadOperationalStaffingRoster(event.eventId, event.date, dep))!;
  await saveOperationalStaffingTeam({ eventId: event.eventId, eventDate: event.date,
    expectedVersion: roster.version, reviewToken: roster.reviewToken, choices }, dep);
}
beforeEach(() => vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Real provider/storage calls are forbidden."); })));
afterEach(() => { expect(fetch).not.toHaveBeenCalled(); vi.unstubAllGlobals(); });

describe("one employee across multiple event teams", () => {
  it("keeps three adjacent same-shift manual memberships, then removes only the selected event across refresh", async () => {
    const dep = dependencies(await fresh());
    for (const event of events) await saveTeam(dep, event, [{ shiftId: shift.shiftId }]);
    const saved = await dep.load();
    expect(saved.reconciliation!.assignments).toEqual(events.map((event) => assignment(event)));
    expect(saved.reconciliation!.eventStatuses).toEqual({ 501: "assigned", 502: "assigned", 503: "assigned" });
    expect(saved.suppressedAssignments).toEqual([]);
    const roster = (await loadOperationalStaffingRoster(events[1].eventId, date, dep))!;
    expect(roster.shifts[0]).toMatchObject({ conflict: false, needsMove: false, existingAssignments: [
      { eventId: "501", eventDate: date, verified: true, overlaps: false }, { eventId: "503", eventDate: date, verified: true, overlaps: false },
    ] });
    await refreshStaffing(dep, saved.version);
    expect((await dep.load()).reconciliation!.assignments).toEqual(saved.reconciliation!.assignments);
    expect(await loadStaffingPrefills(events, { ...dep, allowPublicAssignments: true })).toEqual({
      501: [shift.employeeName], 502: [shift.employeeName], 503: [shift.employeeName],
    });
    await saveTeam(dep, events[1], []);
    const removed = await dep.load();
    await refreshStaffing(dep, removed.version);
    expect((await dep.load()).reconciliation!.assignments).toEqual([assignment(events[0]), assignment(events[2])]);
    expect(await loadStaffingCards(events, { ...dep, allowPublicAssignments: true })).toEqual({
      [`${date}:501`]: { status: "assigned", names: [shift.employeeName] },
      [`${date}:502`]: { status: "unassigned", names: [] },
      [`${date}:503`]: { status: "assigned", names: [shift.employeeName] },
    });
  });

  it("retains a prior automatic event and its source when the same shift is manually shared, without inferring a third", async () => {
    const published = { ...shift, corporate: true, notes: "Event ID: 501" };
    const dep = dependencies(await fresh(events, [published]), events, [published]);
    const before = await dep.load();
    expect(before.reconciliation!.assignments).toEqual([assignment(events[0], "automatic")]);
    await saveTeam(dep, events[1], [{ shiftId: shift.shiftId }]);
    const shared = await dep.load();
    expect(shared.reconciliation!.assignments).toEqual([assignment(events[0], "automatic"), assignment(events[1])]);
    expect(shared.reconciliation!.eventStatuses).toMatchObject({ 501: "assigned", 502: "assigned" });
    await refreshStaffing(dep, shared.version);
    expect((await dep.load()).reconciliation!.assignments).toEqual(shared.reconciliation!.assignments);
    expect(await loadStaffingCards(events.slice(0, 2), { ...dep, allowPublicAssignments: true })).toEqual({
      [`${date}:501`]: { status: "assigned", names: [shift.employeeName] },
      [`${date}:502`]: { status: "assigned", names: [shift.employeeName] },
    });
    expect(await loadStaffingPrefills(events, { ...dep, allowPublicAssignments: true })).toEqual({ 502: [shift.employeeName] });
  });

  it.each(["other-event-note", "unknown-note", "station-change", "coverage-change", "policy-change"])("revalidates a shared prior automatic membership after %s", async (change) => {
    const previous = [assignment(events[0], "automatic"), assignment(events[1])];
    const published = { ...shift, corporate: true, notes: "Event ID: 501" };
    const updated = change === "other-event-note" ? { ...published, notes: "Event ID: 502" }
      : change === "unknown-note" ? { ...published, notes: "Event ID: unknown" }
      : change === "station-change" ? { ...published, corporate: false }
      : change === "coverage-change" ? { ...published, startAt: `${date}T11:00:00-05:00` }
      : { ...published, startAt: `${date}T09:30:00-05:00` };
    const result = reconcileStaffing({ complete: true, now, events, shifts: [updated], previousAssignments: previous,
      manualTeams: [{ eventId: "502", eventDate: date }] });
    expect(result.assignments).toEqual([assignment(events[1])]);
    if (change !== "station-change") expect(result.eventStatuses["501"]).toBe("review");
  });

  it.each(["missing", "invalid", "moved-date", "duplicate"])("warns for %s prior metadata, but only malformed duplicate source IDs block a new team", async (problem) => {
    const initial = await fresh();
    initial.reconciliation!.assignments = [assignment(events[0])];
    initial.events = problem === "missing" ? events.slice(1)
      : problem === "invalid" ? [{ ...events[0], startAt: "unknown" }, ...events.slice(1)]
      : problem === "moved-date" ? [{ ...events[0], date: "2026-12-08" }, ...events.slice(1)]
      : [...events, events[0]];
    const dep = dependencies(initial);
    const roster = (await loadOperationalStaffingRoster(events[1].eventId, date, dep))!;
    expect(roster.shifts[0]).toMatchObject({ conflict: true, needsMove: false, existingAssignments: [
      { eventId: "501", eventDate: date, verified: false, overlaps: false, startAt: null, endAt: null },
    ] });
    if (problem === "duplicate") {
      await expect(saveTeam(dep, events[1], [{ shiftId: shift.shiftId }])).rejects.toThrow("Verify the published schedule");
      expect(dep.save).not.toHaveBeenCalled();
      expect(await dep.load()).toEqual(initial);
    } else {
      await saveTeam(dep, events[1], [{ shiftId: shift.shiftId }]);
      const saved = await dep.load();
      expect(saved.reconciliation!.assignments).toContainEqual(initial.reconciliation!.assignments[0]);
      expect(saved.reconciliation!.assignments).toHaveLength(2);
      expect(saved.reconciliation!.eventStatuses[events[1].eventId]).toBe("review");
      expect(dep.save).toHaveBeenCalledOnce();
    }
  });

  it("keeps a verified historical assignment navigable without blocking a later event or deleting history", async () => {
    const historical = { ...events[0], date: "2026-11-30", startAt: "2026-11-30T18:00:00-05:00", endAt: "2026-11-30T20:00:00-05:00" };
    const initial = await fresh([historical, ...events.slice(1)]);
    const prior = assignment(historical);
    initial.reconciliation!.assignments = [prior];
    const dep = dependencies(initial, [historical, ...events.slice(1)]);
    const roster = (await loadOperationalStaffingRoster(events[1].eventId, date, dep))!;
    expect(roster.shifts[0]).toMatchObject({ conflict: false, existingAssignments: [
      { eventId: historical.eventId, eventDate: historical.date, eventName: historical.eventName, verified: true, overlaps: false },
    ] });
    await saveTeam(dep, events[1], [{ shiftId: shift.shiftId }]);
    expect((await dep.load()).reconciliation!.assignments).toContainEqual(prior);
  });

  it("allows approved manual Brooke on nonoverlapping events while preserving her identity and existing-event references", async () => {
    const dep = dependencies(await fresh(events, []), events, []);
    await saveTeam(dep, events[0], [{ manualEmployeeId: MANUAL_BROOKE.employeeId }]);
    const roster = (await loadOperationalStaffingRoster(events[1].eventId, date, dep))!;
    expect(roster.manualEmployees[0]).toMatchObject({ ...MANUAL_BROOKE, conflict: false,
      existingAssignments: [{ eventId: "501", eventDate: date, verified: true, overlaps: false }] });
    await saveTeam(dep, events[1], [{ manualEmployeeId: MANUAL_BROOKE.employeeId }]);
    expect((await dep.load()).reconciliation!.assignments).toEqual(events.slice(0, 2).map((event) => ({
      eventId: event.eventId, eventDate: date, ...MANUAL_BROOKE, shiftId: null, source: "manual",
    })));
  });

  it("allows a true same-shift overlap with warnings without removing the original event's assignment", async () => {
    const overlapping = { ...events[1], startAt: `${date}T11:59:59-05:00` };
    const dep = dependencies(await fresh([events[0], overlapping]), [events[0], overlapping]);
    await saveTeam(dep, events[0], [{ shiftId: shift.shiftId }]);
    const before = await dep.load();
    dep.save.mockClear();
    await saveTeam(dep, overlapping, [{ shiftId: shift.shiftId }]);
    expect(dep.save).toHaveBeenCalledOnce();
    const saved = await dep.load();
    expect(saved.reconciliation!.assignments).toContainEqual(before.reconciliation!.assignments[0]);
    expect(saved.reconciliation!.assignments).toHaveLength(2);
    expect(saved.reconciliation!.eventStatuses).toEqual({ 501: "review", 502: "review" });
  });
});
