"use client";

import { useEffect, useRef, useState } from "react";
import { Search } from "lucide-react";
import { formatClock } from "@/lib/entertainment/time";
import { staffingEmployeeIdentity } from "@/lib/staffing/domain";
import { broadcastStaffingUpdate } from "@/lib/staffing/live-updates";
import "./event-command-center.css";

type ExistingAssignment = {
  eventId: string;
  eventDate: string;
  eventName: string | null;
  startAt: string | null;
  endAt: string | null;
  verified: boolean;
  overlaps: boolean;
};
type Shift = {
  shiftId: string;
  employeeId: string;
  employeeName: string;
  startAt: string;
  endAt: string;
  coversEvent: boolean;
  conflict: boolean;
  existingAssignments?: ExistingAssignment[];
};
type ManualEmployee = { employeeId: string; employeeName: string; conflict: boolean; existingAssignments?: ExistingAssignment[] };
type Roster = { version: number; selectedShiftIds: string[]; shifts: Shift[]; reviewToken: string;
  selectedManualEmployeeIds?: string[]; manualEmployees?: ManualEmployee[] };

export function EventStaffingPicker({ id, eventId, date, onClose, onSaved }: {
  id: string;
  eventId: string;
  date: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const panel = useRef<HTMLElement>(null);
  const controller = useRef<AbortController | null>(null);
  const [roster, setRoster] = useState<Roster | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [stale, setStale] = useState(false);
  const [saved, setSaved] = useState(false);
  const [search, setSearch] = useState("");

  useEffect(() => {
    panel.current?.focus();
    const request = new AbortController();
    controller.current = request;
    void loadRoster(request.signal);
    return () => request.abort();
  }, [eventId, date]);

  async function loadRoster(signal = controller.current?.signal) {
    setRoster(null);
    setSelected([]);
    setStale(false);
    setSaved(false);
    setSearch("");
    setMessage("");
    const query = new URLSearchParams({ eventId, date });
    try {
      const response = await fetch(`/api/staffing?${query}`, { cache: "no-store", signal });
      const result = await response.json().catch(() => null);
      if (signal?.aborted) return;
      if (!response.ok || !result) throw new Error(result?.error || "The shift list couldn’t be loaded.");
      setRoster(result);
      setSelected([...result.selectedShiftIds, ...(result.selectedManualEmployeeIds ?? [])]);
    } catch (error) {
      if (!signal?.aborted) setMessage(error instanceof Error ? error.message : "The shift list couldn’t be loaded.");
    }
  }

  const choices = roster?.shifts.filter((shift) => selected.includes(shift.shiftId)) ?? [];
  const manualChoices = roster?.manualEmployees?.filter((employee) => selected.includes(employee.employeeId)) ?? [];
  const term = search.trim().toLocaleLowerCase("en-US");
  const matches = ({ employeeName }: { employeeName: string }) => employeeName.toLocaleLowerCase("en-US").includes(term);
  // Search affects the list only. A saved team must include checked employees outside the current search.
  const shifts = roster?.shifts.filter(matches) ?? [];
  const manual = roster?.manualEmployees?.filter(matches) ?? [];
  const employees = new Set([...choices, ...manualChoices].map(staffingEmployeeIdentity));
  const choiceCount = choices.length + manualChoices.length;
  const canSave = roster && !busy && !stale && !saved && (choiceCount > 0 || roster.selectedShiftIds.length > 0 || Boolean(roster.selectedManualEmployeeIds?.length));

  function employeeForChoice(key: string) {
    return roster?.shifts.find((shift) => shift.shiftId === key) ?? roster?.manualEmployees?.find((employee) => employee.employeeId === key);
  }

  function toggleEmployee(key: string, employee: { employeeId: string; employeeName: string }) {
    setSelected((current) => current.includes(key) ? current.filter((value) => value !== key) : [
      ...current.filter((value) => {
        const previous = employeeForChoice(value);
        return !previous || staffingEmployeeIdentity(previous) !== staffingEmployeeIdentity(employee);
      }), key,
    ]);
  }

  async function save() {
    if (!roster || !canSave) return;
    const warnings = [
      [...roster.selectedShiftIds, ...(roster.selectedManualEmployeeIds ?? [])].some((key) => {
        const employee = employeeForChoice(key);
        return employee ? !employees.has(staffingEmployeeIdentity(employee)) : !selected.includes(key);
      }) ? "Unchecked staff will be removed from this event." : "",
    ].filter(Boolean);
    if (warnings.length && !globalThis.confirm(`${warnings.join(" ")} Continue?`)) return;
    setBusy(true);
    setMessage("");
    const signal = controller.current?.signal;
    try {
      const response = await fetch("/api/staffing", {
        method: "POST", headers: { "content-type": "application/json" }, signal,
        body: JSON.stringify({ action: "replace-team", eventId, eventDate: date, expectedVersion: roster.version, reviewToken: roster.reviewToken,
          choices: [...choices.map((shift) => ({ shiftId: shift.shiftId })),
            ...manualChoices.map((employee) => ({ manualEmployeeId: employee.employeeId }))],
        }),
      });
      const result = await response.json().catch(() => null);
      if (signal?.aborted) return;
      if (!response.ok || !Number.isSafeInteger(result?.version)) {
        if ([401, 403, 409, 422, 503].includes(response.status)) setStale(true);
        throw new Error(result?.error || "The team couldn’t be saved.");
      }
      setSaved(true);
      setMessage("Staffing team saved.");
      broadcastStaffingUpdate(eventId, date);
      onSaved();
    } catch (error) {
      if (!signal?.aborted) setMessage(error instanceof Error ? error.message : "The team couldn’t be saved.");
    } finally {
      if (!signal?.aborted) setBusy(false);
    }
  }

  return <section id={id} aria-label="Event staffing picker" tabIndex={-1} ref={panel} className="op-stafflist"
    onKeyDown={(event) => { if (event.key === "Escape" && !busy) { event.stopPropagation(); onClose(); } }}>
    <div className="op-split">
      <h3>Assign staff</h3>
      <button className="op-cancel" disabled={busy} type="button" onClick={onClose}>{saved ? "Done" : "Cancel"}</button>
    </div>
    {!roster && !message ? <p role="status">Loading published shifts…</p> : null}
    {roster && !saved ? <>
      <label className="op-search"><Search />
        <input aria-label="Find staff" placeholder="Find staff" type="search" value={search} onChange={(event) => setSearch(event.target.value)} />
      </label>
      {!shifts.length && !manual.length && term ? <p role="status">No matching staff</p> : null}
      {!roster.shifts.length && !term ? <p>No published employee shifts for this day.</p> : null}
      <div className="op-roster">
      {shifts.length ? (
        <fieldset disabled={busy || stale} aria-label="Select employees from published shifts">
          {shifts.map((shift) => {
            const checked = selected.includes(shift.shiftId);
            return <label className="op-choice" key={shift.shiftId}>
              <input type="checkbox" checked={checked} disabled={busy || stale}
                onChange={() => toggleEmployee(shift.shiftId, shift)} />
              <span>{shift.employeeName}<small>{formatClock(shift.startAt)} – {formatClock(shift.endAt)}
                {shift.conflict ? " · Existing assignment needs review" : shift.existingAssignments?.length ? " · Also assigned to other events" : ""}
                {shift.existingAssignments?.some((assignment) => assignment.overlaps) ? " · Overlaps this event" : ""}
                {shift.existingAssignments?.some((assignment) => !assignment.verified) ? " · Time needs review" : ""}
                {!shift.coversEvent ? " · Partial coverage" : ""}</small></span>
            </label>;
          })}
        </fieldset>
      ) : null}
      {manual.length ? <fieldset disabled={busy || stale} aria-label="Approved manual employee">
        <legend>Manual assignment · not a published shift</legend>
        {manual.map((employee) => {
          const checked = selected.includes(employee.employeeId);
          return <label className="op-choice" key={employee.employeeId}>
            <input type="checkbox" checked={checked} disabled={busy || stale}
              onChange={() => toggleEmployee(employee.employeeId, employee)} />
            <span>{employee.employeeName}<small>{employee.conflict ? "Existing assignment needs review" : "Manually assigned · schedule coverage not verified"}
              {!employee.conflict && employee.existingAssignments?.length ? " · Also assigned to other events" : ""}
              {employee.existingAssignments?.some((assignment) => assignment.overlaps) ? " · Overlaps this event" : ""}
              {employee.existingAssignments?.some((assignment) => !assignment.verified) ? " · Time needs review" : ""}</small></span>
          </label>;
        })}
      </fieldset> : null}
      </div>
      <button className="op-main op-full" type="button" disabled={!canSave} onClick={() => void save()}>{busy ? "Saving…" : `Save staffing team (${choiceCount})`}</button>
    </> : null}
    {message ? <p role={saved ? "status" : "alert"}>{message}</p> : null}
    {(stale || (!roster && message)) ? <button className="op-outline" type="button" disabled={busy} onClick={() => void loadRoster()}>Reload employees</button> : null}
  </section>;
}
