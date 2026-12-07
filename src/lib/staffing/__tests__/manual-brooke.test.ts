import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StaleSaveError } from "@/lib/stale-save";
import { MANUAL_BROOKE, reconcileStaffing, type CorporateStaffShift, type StaffingAssignment, type StaffingEvent } from "../domain";
import { loadOperationalStaffingRoster, saveOperationalStaffingTeam } from "../operational";
import { loadStaffingCards, loadStaffingPrefills, refreshStaffing, staffingEditorRoster, updateStaffingOverride, type StaffingAssignmentChoice } from "../service";
import { emptyStaffingState, type StaffingState } from "../storage";

vi.mock("server-only", () => ({}));
const now = new Date("2026-12-07T15:00:00Z");
const date = "2026-12-10";
const event: StaffingEvent = { eventId: "501", eventName: "Synthetic event", date,
  startAt: `${date}T17:00:00-05:00`, endAt: `${date}T20:00:00-05:00` };
const other = { ...event, eventId: "502" };
const shift: CorporateStaffShift = { shiftId: "published-1", employeeId: "provider-1", employeeName: "Jordan", corporate: false,
  startAt: `${date}T16:00:00-05:00`, endAt: `${date}T21:00:00-05:00` };
const publishedBrooke = { ...shift, shiftId: "published-brooke", employeeId: "provider-brooke", employeeName: MANUAL_BROOKE.employeeName };
const manual: StaffingAssignment = { ...MANUAL_BROOKE, eventId: event.eventId, eventDate: date, shiftId: null, source: "manual" };

function dependencies(schedule = [shift], events = [event, other]) {
  let state = emptyStaffingState();
  return {
    now, date, getSecret: () => "synthetic-manual-brooke-review-secret-at-least-32-characters",
    load: vi.fn(async () => structuredClone(state)),
    save: vi.fn(async (next: StaffingState, expectedVersion: number) => {
      if (state.version !== expectedVersion) throw new StaleSaveError();
      state = structuredClone({ ...next, version: expectedVersion + 1 });
      return structuredClone(state);
    }),
    readEvents: vi.fn(async () => structuredClone(events)),
    readShifts: vi.fn(async () => structuredClone(schedule)),
  };
}

async function saveTeam(dep: ReturnType<typeof dependencies>, eventId: string, choices: StaffingAssignmentChoice[]) {
  const roster = (await loadOperationalStaffingRoster(eventId, date, dep))!;
  return saveOperationalStaffingTeam({ eventId, eventDate: date, expectedVersion: roster.version, reviewToken: roster.reviewToken, choices }, dep);
}

beforeEach(() => vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Real provider calls are forbidden."); })));
afterEach(() => { expect(fetch).not.toHaveBeenCalled(); vi.unstubAllGlobals(); });

describe("explicitly approved manual Brooke staffing", () => {
  it("offers a distinct manual choice without fabricating a published shift or writing on GET", async () => {
    const dep = dependencies();
    await refreshStaffing(dep);
    dep.save.mockClear(); dep.readEvents.mockClear(); dep.readShifts.mockClear();
    const roster = (await loadOperationalStaffingRoster(event.eventId, date, dep))!;
    expect(roster).toMatchObject({ selectedManualEmployeeIds: [], manualEmployees: [{ ...MANUAL_BROOKE, conflict: false }] });
    expect(roster.shifts).toEqual([expect.objectContaining({ employeeName: "Jordan" })]);
    expect(dep.save).not.toHaveBeenCalled(); expect(dep.readEvents).not.toHaveBeenCalled(); expect(dep.readShifts).not.toHaveBeenCalled();
  });

  it("saves a mixed team, shows Brooke on cards and prefills, then removes only Brooke", async () => {
    const dep = dependencies();
    await saveTeam(dep, event.eventId, [{ shiftId: shift.shiftId }, { manualEmployeeId: MANUAL_BROOKE.employeeId }]);
    const state = await dep.load();
    expect(state.shifts).toEqual([shift]);
    expect(state.reconciliation!.assignments).toContainEqual(manual);
    expect(state.reconciliation!.eventStatuses[event.eventId]).toBe("assigned");
    expect(await loadStaffingCards([event], { ...dep, allowPublicAssignments: true })).toEqual({ [`${date}:501`]: { status: "assigned", names: ["Brooke Swallows", "Jordan"] } });
    expect(await loadStaffingPrefills([event], { ...dep, allowPublicAssignments: true })).toEqual({ 501: ["Brooke Swallows", "Jordan"] });
    const roster = (await loadOperationalStaffingRoster(event.eventId, date, dep))!;
    expect(roster.selectedManualEmployeeIds).toEqual([MANUAL_BROOKE.employeeId]);
    await saveTeam(dep, event.eventId, [{ shiftId: shift.shiftId }]);
    expect((await dep.load()).reconciliation!.assignments).toEqual([expect.objectContaining({ employeeName: "Jordan" })]);
  });

  it("retains the approved manual assignment through refresh without treating other null-shift rows as verified", async () => {
    const dep = dependencies();
    await saveTeam(dep, event.eventId, [{ manualEmployeeId: MANUAL_BROOKE.employeeId }]);
    const refreshed = await refreshStaffing(dep);
    expect(refreshed.reconciliation!.assignments).toContainEqual(manual);
    expect(refreshed.reconciliation!.eventStatuses[event.eventId]).toBe("assigned");
    const unknown = { ...manual, employeeId: "unknown", employeeName: "Unknown employee" };
    const reconciliation = reconcileStaffing({ events: [event], shifts: [], complete: true, now, startDate: date,
      previousAssignments: [unknown], manualTeams: [{ eventId: event.eventId, eventDate: date }] });
    expect(reconciliation.eventStatuses[event.eventId]).toBe("review");
    expect(reconciliation.reviews).toContainEqual({ code: "unverified-assignment", eventIds: [event.eventId] });
  });

  it("prefers a verified exact-full-name published shift and rejects a new manual bypass", async () => {
    const dep = dependencies([publishedBrooke]);
    const roster = (await loadOperationalStaffingRoster(event.eventId, date, dep))!;
    expect(roster.manualEmployees).toEqual([]);
    expect(roster.shifts[0].employeeName).toBe("Brooke Swallows");
    await expect(saveTeam(dep, event.eventId, [{ manualEmployeeId: MANUAL_BROOKE.employeeId }])).rejects.toThrow("approved manual employee");
    expect(dep.save).not.toHaveBeenCalled();
  });

  it("keeps a saved manual choice editable when a provider shift appears and rejects duplicate identities", async () => {
    const dep = dependencies();
    await saveTeam(dep, event.eventId, [{ manualEmployeeId: MANUAL_BROOKE.employeeId }]);
    dep.readShifts.mockResolvedValue([shift, publishedBrooke]);
    await refreshStaffing(dep);
    const roster = (await loadOperationalStaffingRoster(event.eventId, date, dep))!;
    expect(roster.selectedManualEmployeeIds).toEqual([MANUAL_BROOKE.employeeId]);
    expect(roster.manualEmployees).toHaveLength(1);
    for (const choices of [
      [{ manualEmployeeId: MANUAL_BROOKE.employeeId }, { shiftId: publishedBrooke.shiftId }],
      [{ shiftId: publishedBrooke.shiftId }, { manualEmployeeId: MANUAL_BROOKE.employeeId }],
    ]) await expect(saveTeam(dep, event.eventId, choices)).rejects.toThrow(/only once|one published shift per employee/);
    const current = await dep.load();
    const changed = await updateStaffingOverride({ action: "assign", eventId: event.eventId, expectedVersion: current.version, shiftId: publishedBrooke.shiftId }, dep);
    expect(changed.reconciliation!.assignments).toEqual([expect.objectContaining({ employeeId: publishedBrooke.employeeId, shiftId: publishedBrooke.shiftId })]);
  });

  it("allows manual and published Brooke choices to overlap a retained team while preserving warning metadata", async () => {
    const dep = dependencies();
    await saveTeam(dep, event.eventId, [{ manualEmployeeId: MANUAL_BROOKE.employeeId }]);
    const roster = (await loadOperationalStaffingRoster(other.eventId, date, dep))!;
    expect(roster.manualEmployees[0].conflict).toBe(true);
    await saveTeam(dep, other.eventId, [{ manualEmployeeId: MANUAL_BROOKE.employeeId }]);
    dep.readShifts.mockResolvedValue([shift, publishedBrooke]);
    await refreshStaffing(dep);
    const published = (await loadOperationalStaffingRoster(other.eventId, date, dep))!;
    expect(published.shifts.find((row) => row.shiftId === publishedBrooke.shiftId)!.conflict).toBe(true);
    await saveTeam(dep, other.eventId, [{ shiftId: publishedBrooke.shiftId }]);
    const saved = await dep.load();
    expect(saved.reconciliation!.assignments).toContainEqual(manual);
    expect(saved.reconciliation!.assignments).toHaveLength(2);
    expect(saved.reconciliation!.eventStatuses[other.eventId]).toBe("review");
  });

  it("rejects arbitrary manual IDs and duplicate manual selection without any write", async () => {
    const dep = dependencies();
    for (const choices of [[{ manualEmployeeId: "unapproved" }], [{ manualEmployeeId: MANUAL_BROOKE.employeeId }, { manualEmployeeId: MANUAL_BROOKE.employeeId }]]) {
      await expect(saveTeam(dep, event.eventId, choices)).rejects.toThrow(/approved manual employee|only once/);
    }
    expect(dep.save).not.toHaveBeenCalled();
  });

  it("does not identify the legacy first-name Brooke as the approved full-name employee", async () => {
    const dep = dependencies([{ ...publishedBrooke, employeeName: "Brooke" }]);
    const roster = (await loadOperationalStaffingRoster(event.eventId, date, dep))!;
    expect(roster.manualEmployees).toHaveLength(1);
    await saveTeam(dep, event.eventId, [{ manualEmployeeId: MANUAL_BROOKE.employeeId }, { shiftId: publishedBrooke.shiftId }]);
    expect((await dep.load()).reconciliation!.assignments).toHaveLength(2);
  });

  it("retains stale-version and signed-review protection for manual selections", async () => {
    const dep = dependencies();
    const roster = (await loadOperationalStaffingRoster(event.eventId, date, dep))!;
    const change = { eventId: event.eventId, eventDate: date, expectedVersion: roster.version, reviewToken: roster.reviewToken,
      choices: [{ manualEmployeeId: MANUAL_BROOKE.employeeId }] };
    const token = roster.reviewToken.split(".");
    token[3] = `${token[3][0] === "A" ? "B" : "A"}${token[3].slice(1)}`;
    await expect(saveOperationalStaffingTeam({ ...change, reviewToken: token.join(".") }, dep)).rejects.toThrow("Reload");
    await saveOperationalStaffingTeam(change, dep);
    await expect(saveOperationalStaffingTeam(change, dep)).rejects.toBeInstanceOf(StaleSaveError);
    const state = await dep.load();
    expect(staffingEditorRoster(state, "vip-501", date, now)).toBeNull();
  });

  it("marks approved manual Brooke for review when a retained same-person assignment has unverifiable event timing", () => {
    const reconciliation = reconcileStaffing({ events: [event], shifts: [], complete: true, now, startDate: date,
      previousAssignments: [manual, { ...manual, eventId: "missing-other-event", employeeId: "provider-brooke", shiftId: "missing-published-shift" }],
      manualTeams: [{ eventId: event.eventId, eventDate: date }] });
    expect(reconciliation.eventStatuses[event.eventId]).toBe("review");
    expect(reconciliation.reviews).toContainEqual({ code: "unverified-assignment", eventIds: [event.eventId] });
  });
});
