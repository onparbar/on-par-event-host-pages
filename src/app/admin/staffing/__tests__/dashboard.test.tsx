import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { StaffingState } from "@/lib/staffing/storage";
import StaffingDashboard from "../StaffingDashboard";
import { MANUAL_BROOKE } from "@/lib/staffing/domain";

vi.mock("next/navigation", () => ({ usePathname: () => "/admin/staffing", useRouter: () => ({ push: vi.fn() }) }));

const window = { startDate: "2026-11-10", endDate: "2026-11-16", shiftStartDate: "2026-11-09" };
const event = { eventId: "111", eventName: "Redacted open staffing alert", date: "2026-11-10", startAt: "2026-11-10T22:00:00Z", endAt: "2026-11-11T01:00:00Z" };
const shift = { shiftId: "112", employeeId: "113", employeeName: "Redacted shift employee", startAt: "2026-11-10T21:00:00Z", endAt: "2026-11-11T01:00:00Z" };
const state: StaffingState = {
  version: 4, keepClearEventIds: [], policy: {}, failure: null, lastAttemptAt: null, dailyScheduleComplete: true,
  events: [event], shifts: [shift,
    { ...shift, shiftId: "114", employeeName: "Earlier shift employee", corporate: false, endAt: "2026-11-10T21:15:00Z" },
    { ...shift, shiftId: "115", employeeName: "Different day employee", startAt: "2026-11-11T22:00:00Z", endAt: "2026-11-12T01:00:00Z" }],
  reconciliation: {
    window, dataStatus: "verified", lastSuccessfulSyncAt: "2026-11-10T15:00:00Z",
    assignments: [], eventStatuses: { "111": "unassigned" }, reviews: [{ code: "ambiguous-event", eventIds: ["111"], shiftId: "112" }],
    alerts: [
      { key: "open-111", eventId: "111", eventName: event.eventName, eventDate: event.date, startAt: event.startAt, endAt: event.endAt, openedAt: "2026-11-10T15:00:00Z", resolvedAt: null },
      { key: "resolved-115", eventId: "115", eventName: "Resolved test alert", eventDate: event.date, startAt: event.startAt, endAt: event.endAt, openedAt: "2026-11-10T15:00:00Z", resolvedAt: "2026-11-10T15:05:00Z" },
    ],
  },
};

describe("Admin staffing controls", () => {
  it("shows shift options for all roles that day and flags shifts that do not cover the event", () => {
    const html = renderToStaticMarkup(<StaffingDashboard rolloutEnabled initialFresh initialEventId="111" initialState={state} window={window} />);
    expect(html).toContain("Redacted open staffing alert");
    expect(html).toContain("5:00 PM – 8:00 PM");
    expect(html).toContain("More than one event could match the shift.");
    expect(html).toMatch(/<input[^>]*type="checkbox"[^>]*value="112"/);
    expect(html).not.toContain("Resolved test alert");
    expect(html).toContain("Employees working this day");
    expect(html).toContain("uncheck names to remove them");
    expect(html).toContain("Earlier shift employee");
    expect(html).toContain("Other station or role");
    expect(html).toContain("Does not cover full event");
    expect(html).not.toContain("Different day employee");
  });

  it("does not present a legacy Corporate Parties-only snapshot as the full day roster", () => {
    const html = renderToStaticMarkup(<StaffingDashboard rolloutEnabled initialFresh initialEventId="111"
      initialState={{ ...state, dailyScheduleComplete: undefined }} window={window} />);
    expect(html).toContain("Refresh to load the full location schedule");
    expect(html).not.toMatch(/<input[^>]*type="checkbox"[^>]*value="112"/);
  });

  it("marks an employee's overlapping event even when a different shift was used", () => {
    const other = { ...event, eventId: "222", eventName: "Other party" };
    const html = renderToStaticMarkup(<StaffingDashboard rolloutEnabled initialFresh initialEventId="111" window={window}
      initialState={{ ...state, events: [event, other], reconciliation: { ...state.reconciliation!, assignments: [
        { eventId: other.eventId, eventDate: event.date, employeeId: shift.employeeId, employeeName: shift.employeeName, shiftId: "999", source: "manual" },
      ] } }} />);
    expect(html).toContain("Existing assignment needs review");
  });

  it("shows an advisory warning without disabling a published shift assigned to an overlapping event", () => {
    const other = { ...event, eventId: "222", eventName: "Overlapping party" };
    const html = renderToStaticMarkup(<StaffingDashboard rolloutEnabled initialFresh initialEventId="111" window={window}
      initialState={{ ...state, events: [event, other], reconciliation: { ...state.reconciliation!, assignments: [
        { eventId: other.eventId, eventDate: event.date, employeeId: shift.employeeId, employeeName: shift.employeeName, shiftId: shift.shiftId, source: "manual" },
      ] } }} />);
    expect(html.match(/<input\b[^>]*value="112"[^>]*>/)?.[0]).not.toContain('disabled=""');
    expect(html).toContain("Existing assignment needs review");
  });

  it.each([
    ["2026-11-10T18:00:00Z", "2026-11-10T21:00:00Z"],
    ["2026-11-10T20:00:00Z", "2026-11-10T22:00:00Z"],
    ["2026-11-11T01:00:00Z", "2026-11-11T02:00:00Z"],
  ])("keeps same-shift sharing available for verified separated or adjacent event times %s–%s", (startAt, endAt) => {
    const other = { ...event, eventId: "222", eventName: "Other party", startAt, endAt };
    const html = renderToStaticMarkup(<StaffingDashboard rolloutEnabled initialFresh initialEventId="111" window={window}
      initialState={{ ...state, events: [event, other], reconciliation: { ...state.reconciliation!, assignments: [
        { eventId: other.eventId, eventDate: event.date, employeeId: shift.employeeId, employeeName: shift.employeeName, shiftId: shift.shiftId, source: "manual" },
      ] } }} />);
    expect(html.match(/<input\b[^>]*value="112"[^>]*>/)?.[0]).not.toContain('disabled=""');
    expect(html).not.toContain("Existing assignment needs review");
  });

  it("warns about a provider Brooke shift conflicting with manual Brooke without disabling selection", () => {
    const other = { ...event, eventId: "222", eventName: "Overlapping party" };
    const html = renderToStaticMarkup(<StaffingDashboard rolloutEnabled initialFresh initialEventId="111" window={window}
      initialState={{ ...state, shifts: [{ ...shift, employeeName: MANUAL_BROOKE.employeeName }], events: [event, other],
        reconciliation: { ...state.reconciliation!, assignments: [
          { ...MANUAL_BROOKE, eventId: other.eventId, eventDate: event.date, shiftId: null, source: "manual" },
        ] } }} />);
    expect(html.match(/<input\b[^>]*value="112"[^>]*>/)?.[0]).not.toContain('disabled=""');
    expect(html).toContain("Existing assignment needs review");
  });

  it("keeps an advisory warning but permits a shift whose prior-event timing cannot be verified", () => {
    const other = { ...event, eventId: "222", eventName: "Unverified party", startAt: null };
    const html = renderToStaticMarkup(<StaffingDashboard rolloutEnabled initialFresh initialEventId="111" window={window}
      initialState={{ ...state, events: [event, other], reconciliation: { ...state.reconciliation!, assignments: [
        { eventId: other.eventId, eventDate: event.date, employeeId: shift.employeeId, employeeName: shift.employeeName, shiftId: shift.shiftId, source: "manual" },
      ] } }} />);
    expect(html.match(/<input\b[^>]*value="112"[^>]*>/)?.[0]).not.toContain('disabled=""');
    expect(html).toContain("Existing assignment needs review");
  });

  it("keeps saved evidence readable but disables shift corrections on an unverified snapshot", () => {
    const html = renderToStaticMarkup(<StaffingDashboard rolloutEnabled initialFresh={false} initialEventId="111" initialState={{ ...state, failure: "shifts" }} window={window} />);
    expect(html).toContain("Published 7shifts schedules could not be verified.");
    expect(html).toContain("Redacted open staffing alert");
    expect(html).toMatch(/<fieldset[^>]* disabled="".*?<input[^>]*value="112"/);
    expect(html).toMatch(/<button[^>]* disabled=""[^>]*>Save staffing team/);
  });

  it("opens the roster with the existing team selected for editing", () => {
    const html = renderToStaticMarkup(<StaffingDashboard rolloutEnabled initialFresh initialEventId="111" window={window}
      initialState={{ ...state, reconciliation: { ...state.reconciliation!, assignments: [
        { eventId: event.eventId, eventDate: event.date, employeeId: shift.employeeId, employeeName: shift.employeeName, shiftId: shift.shiftId, source: "automatic" },
      ] } }} />);
    expect(html).toMatch(/<input[^>]*type="checkbox"[^>]*checked=""[^>]*value="112"/);
    expect(html).toContain("Save staffing team (1)");
  });

  it("shows the selected future range and disables assignments until that week is verified", () => {
    const html = renderToStaticMarkup(<StaffingDashboard rolloutEnabled initialFresh initialEventId="111" initialState={state}
      requestedDate="2026-11-17" window={{ startDate: "2026-11-17", endDate: "2026-11-23" }} />);
    expect(html).toContain("Schedule to verify");
    expect(html).toContain("Tuesday, November 17, 2026");
    expect(html).toContain("Monday, November 23, 2026");
    expect(html).toContain("A current staffing snapshot is not available for this date.");
    expect(html).not.toContain("Redacted shift employee");
    expect(html).not.toContain("Save staffing team");
    expect(html).toContain('href="/?date=2026-11-17"');
  });

  it("allows assignment from a verified selected future week rather than the old rolling week", () => {
    const futureWindow = { startDate: "2026-11-17", endDate: "2026-11-23", shiftStartDate: "2026-11-16" };
    const futureEvent = { ...event, date: "2026-11-17", startAt: "2026-11-17T22:00:00Z", endAt: "2026-11-18T01:00:00Z" };
    const futureShift = { ...shift, startAt: "2026-11-17T21:00:00Z", endAt: "2026-11-18T01:00:00Z" };
    const html = renderToStaticMarkup(<StaffingDashboard rolloutEnabled initialFresh initialEventId="111" requestedDate="2026-11-17"
      window={futureWindow} initialState={{ ...state, events: [futureEvent], shifts: [futureShift],
        reconciliation: { ...state.reconciliation!, window: futureWindow } }} />);
    expect(html).toContain("Verified schedule");
    expect(html).toContain("Redacted shift employee");
    expect(html).not.toMatch(/<fieldset[^>]* disabled=""/);
  });
});
