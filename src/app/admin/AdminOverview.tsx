import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import {
  ArrowRight, CalendarDays, ChevronDown, ChevronRight, CircleAlert, CircleCheck, ClipboardList,
  Clock, Map, Minus, Search, TriangleAlert, UserRoundX, X,
} from "lucide-react";
import { EventStaffingPicker } from "@/app/_components/EventStaffingPicker";
import type { AdminEventCompleteness, AdminOperationsPayload } from "@/lib/admin-operations";
import { isValidEntertainmentDate } from "@/lib/entertainment/time";
import { formatEventDate } from "@/lib/event-format";
import { columns, eventReview, reviewWindow, type Area, type Filter, type Period, type Review } from "./review";
import styles from "./AdminDashboard.module.css";

const filters = [
  ["Events", CalendarDays, ""], ["Needs review", ClipboardList, styles.amber],
  ["Unassigned", UserRoundX, styles.red], ["Plans pending", Map, styles.amber], ["Conflicts", TriangleAlert, styles.red],
] as const;
const periods = ["Today", "Tomorrow", "This week", "Next week", "Month"] as const;
const region = "America/New_York";
const clock = new Intl.DateTimeFormat("en-US", { timeZone: region, hour: "numeric", minute: "2-digit" });
const stamp = new Intl.DateTimeFormat("en-US", { timeZone: region, weekday: "short" });
const calendar = new Intl.DateTimeFormat("en-US", { timeZone: region, month: "long", day: "numeric", year: "numeric" });
const month = new Intl.DateTimeFormat("en-US", { timeZone: region, month: "long" });
const noon = (date: string) => new Date(date + "T12:00:00Z");

function destination(event: AdminEventCompleteness, area: Area) {
  const params = "?date=" + event.date + "&eventId=" + event.eventId;
  switch (area) {
    case "Staff": return "/admin/staffing?date=" + event.date + "&eventId=" + encodeURIComponent(event.sourceEventId ?? event.eventId);
    case "Floor plan": return "/admin/floor-plans?date=" + event.date;
    case "Kitchen": return "/kitchen" + params;
    case "Itinerary": return "/admin/itineraries" + params;
    case "Contract": return "/contract" + params;
    case "Schedule": return "/entertainment-schedules?date=" + event.date;
  }
}

function Status({ status }: { status: string }) {
  const Icon = status === "Ready" || status === "Approved" ? CircleCheck : status === "N/A" ? Minus
    : status === "Conflict" ? TriangleAlert : status === "Review" ? Clock : CircleAlert;
  return <span className={styles.signal} data-status={status}><Icon aria-hidden />
    <span>{status}</span></span>;
}

type Focus = { row: Review; area?: Area };
function EventDialog({ focus, close, viewSource, saved }: {
  focus: Focus; close: () => void; viewSource: () => void; saved: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { event, cells } = focus.row;
  const [area, setArea] = useState(focus.area);
  const cell = cells.find(item => item.area === area);
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  return <dialog ref={dialog} aria-labelledby="review-name" className={styles.dialog} onCancel={close}>
    <div className={styles.head}>
      <div><h2 id="review-name">{event.eventName}</h2>
        <small>{formatEventDate(event.date)} · {event.time}{event.guestCount ? " · " + event.guestCount + " guests" : ""}</small>
      </div>
      <button type="button" className={styles.outline} onClick={close} aria-label="Close event details"><X /></button>
    </div>
    {area && cell ? <>
      <div className={styles.head}><h3>{area}</h3><Status status={cell.status} /></div>
      {cell.approval?.approvedAt && <p>Approved in Event readiness on {calendar.format(new Date(cell.approval.approvedAt))} at {clock.format(new Date(cell.approval.approvedAt))} ET. Source details are unchanged.</p>}
      {cell.checks.map(check => <div key={check.key} className={styles.check}>
        <b>{check.label}</b> · {check.status.replaceAll("-", " ")}<p>{check.detail}</p>
      </div>)}
      {cell.conflicts.map(c =>
        <p key={c.id} className={styles.check}><b>{c.resourceName}</b> · {clock.format(new Date(c.startAt))}–{clock.format(new Date(c.endAt))}<br />{c.eventNames.join(" ↔ ")}</p>)}
      {area === "Staff" ? <EventStaffingPicker id="admin-team" eventId={event.sourceEventId ?? String(event.eventId)}
        date={event.date} onClose={close} onSaved={saved} /> : null}
    </> : <div className={styles.detailRows}>
      {cells.map(item => <button type="button" key={item.area} onClick={() => setArea(item.area)}>
        {item.area}<span>{item.area === "Staff" && event.assignedStaff?.join(", ")}</span>
        <Status status={item.approval?.approvedAt ? "Approved" : item.status} /><ChevronRight /></button>)}
    </div>}
    <div className={styles.actions}>
      {area && <button type="button" className={styles.outline} onClick={() => setArea(undefined)}>Event details</button>}
      <button type="button" className={styles.outline} onClick={viewSource}>View Source</button>
      <Link className={styles.primary} prefetch={false} href={area ? destination(event, area) : "/checklists?view=overview&date=" + event.date + "&eventId=" + encodeURIComponent(event.sourceEventId ?? event.eventId)}>
        {area ? "Open " + area.toLowerCase() : "Open event"}<ArrowRight />
      </Link>
    </div>
  </dialog>;
}

export function AdminOperationsReview({ operations, today = operations.windowStart, onViewSource, onLoaded, onStaffSaved }: {
  operations: AdminOperationsPayload;
  today?: string;
  onViewSource: (eventId: number) => void;
  onLoaded?: (payload: AdminOperationsPayload) => void;
  onStaffSaved?: (event: AdminEventCompleteness) => void;
}) {
  const [period, setPeriod] = useState<Period>("This week");
  const [selected, setSelected] = useState(today);
  const [filter, setFilter] = useState<Filter>("Events");
  const [search, setSearch] = useState("");
  const [collapsed, setCollapsed] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [focus, setFocus] = useState<Focus | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState("");
  const [saveError, setSaveError] = useState("");
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);

  async function signOff(event: AdminEventCompleteness, area: Area) {
    const approval = event.readiness?.[area];
    if (!approval || saving) return;
    setSaving(event.eventId + ":" + area);
    setSaveError("");
    try {
      const response = await fetch("/api/admin/operations", {
        method: "PUT", headers: { "content-type": "application/json" },
        body: JSON.stringify({ date: event.date, eventId: event.eventId, area, ...approval }),
      });
      const result = await response.json();
      if (!response.ok || result.fingerprint !== approval.fingerprint ||
          (approval.approvedAt ? result.approvedAt !== null : !Number.isFinite(Date.parse(result.approvedAt)))) {
        setSaveError(result.error || "Could not confirm this approval. Refresh and try again.");
        return;
      }
      onLoaded?.({ ...operations, completeness: operations.completeness.map(item =>
        item === event ? { ...item, readiness: { ...item.readiness, [area]: result } } : item) });
    } catch {
      setSaveError("Could not confirm this approval. Refresh and try again.");
    } finally {
      setSaving("");
    }
  }

  async function load(next: Period, date = selected, refresh = false) {
    controller.current?.abort();
    const request = new AbortController();
    controller.current = request;
    setPending(true);
    setError("");
    setSaveError("");
    if (!refresh) {
      setFilter("Events"); setSearch(""); setExpanded(false); setMessage("");
      setPeriod(next); setSelected(date);
    }
    try {
      const range = reviewWindow(today, next, date);
      const response = await fetch("/api/admin/operations?" + new URLSearchParams(range), { cache: "no-store", signal: request.signal });
      if (response.status === 401) throw new Error("Admin session expired. Reload and sign in again.");
      if (!response.ok) throw new Error();
      const result: AdminOperationsPayload = await response.json();
      if (range.startDate !== result.windowStart || range.endDate !== result.windowEnd) throw new Error();
      if (!request.signal.aborted) onLoaded?.(result);
    } catch (err) {
      if (!request.signal.aborted) setError(err instanceof Error && err.message.startsWith("Admin session") ? err.message : "Could not load these dates. Please try again.");
    } finally {
      if (!request.signal.aborted) setPending(false);
    }
  }

  const term = search.trim().toLocaleLowerCase("en-US");
  const matchName = (name: string) => name.toLocaleLowerCase("en-US").includes(term);
  const rows = operations.completeness.map(event => eventReview(event, operations.conflicts)).filter(row => matchName(row.event.eventName));
  const visible = rows.filter(row => row.matches(filter));
  const matchingConflicts = operations.conflicts.filter(c =>
    !term || c.eventNames.some(matchName) || rows.some(row => row.overlaps.includes(c)));
  const conflicts = matchingConflicts.filter(c =>
    ["Events", "Needs review", "Conflicts"].includes(filter) || visible.some(row => row.overlaps.includes(c)));
  const attention = visible.flatMap(row => {
    const issues = row.cells.filter(cell => cell.issues.length && (filter === "Unassigned" ? cell.status === "Assign" :
      filter === "Plans pending" ? cell.area === "Floor plan" : filter !== "Conflicts"));
    return issues.length ? [{ row, issues }] : [];
  });
  const count = attention.length + conflicts.length;
  // ICU uses different spaces around the date separator in Node and browsers.
  const scope = calendar.formatRange(noon(operations.windowStart), noon(operations.windowEnd)).replace(/\s+/g, " ");
  return <div className={styles.overview}>
    <div className={styles.heading}>
      <div><h1>Admin dashboard</h1><small>{pending ? "Loading dates…" : error ? "Dates unavailable" : scope}</small></div>
      <div className={styles.ranges}>
        <div className={styles.segments} role="group" aria-label="Review period">
          {periods.map(name => <button key={name} type="button" disabled={!!saving} aria-pressed={period === name}
            onClick={() => void load(name, name === "Month" ? selected : today)}>
            {name === "Month" ? month.format(noon(selected)) : name}
          </button>)}
        </div>
        <label className={styles.date}><CalendarDays />{period === "Pick date" ? formatEventDate(selected) : "Pick date"}
          <input type="date" disabled={!!saving} aria-label="Pick date" value={period === "Pick date" ? selected : ""}
            onChange={event => {
              const date = event.currentTarget.value;
              if (isValidEntertainmentDate(date)) void load("Pick date", date);
            }} />
        </label>
      </div>
    </div>
    {message && <p role="status">{message}</p>}
    {pending ? <p role="status">Checking event readiness…</p> : error ? <div role="alert">{error} <button type="button" className={styles.outline} onClick={() => void load(period)}>Retry</button></div> : <>
      <div className={styles.totals} aria-label="Filter events by status">
        {filters.map(([name, Icon, tone]) => {
          const value = name === "Conflicts" ? matchingConflicts.length : rows.filter(row => row.matches(name)).length;
          return <button type="button" key={name} aria-pressed={filter === name} onClick={() => {setFilter(name); setExpanded(false); setCollapsed(false);}}>
            <span className={styles.stamp + " " + (value ? tone : "")}><Icon aria-hidden /></span>
            <span><b>{value}</b>{name}</span>
          </button>;
        })}
      </div>
      {operations.warnings.length > 0 && <section role="status" className="admin-operations-warning">
        <strong>Some readiness sources are unavailable</strong>
        <ul>{operations.warnings.map(warning => <li key={warning}>{warning}</li>)}</ul>
      </section>}
      {count > 0 && <section className={styles.panel} aria-label="Events needing attention">
        <div className={styles.head}>
          <h2><CircleAlert />Needs your attention</h2>
          <button type="button" className={styles.plain} aria-expanded={!collapsed} onClick={() => setCollapsed(!collapsed)}>
            {collapsed ? "Show " + count : "Hide"} <ChevronDown />
          </button>
        </div>
        {!collapsed && <>
          {conflicts.length > 0 && <div aria-label="Entertainment & floor-plan conflicts" role="group">
            {conflicts.map(c => <div className={styles.task} key={c.id}>
              <div><b>{c.eventNames.join(" ↔ ")}</b><small>{formatEventDate(c.date)} · {clock.format(new Date(c.startAt))}–{clock.format(new Date(c.endAt))}</small></div>
              <strong className={styles.conflict}><TriangleAlert />{c.resourceName} · {c.blocking ? "Blocking overlap" : "Overlap"}</strong>
              <div className={styles.actions}>
                {c.kind !== "entertainment" && <Link prefetch={false} className={styles.outline} href={"/admin/floor-plans?date=" + c.date}>Review plan<ArrowRight /></Link>}
                {(c.kind === "entertainment" || c.kind === "combined") && <Link prefetch={false} className={styles.outline} href={"/entertainment-schedules?date=" + c.date}>Review schedule<ArrowRight /></Link>}
              </div>
            </div>)}
          </div>}
          {attention.slice(0, expanded ? undefined : 4).map(({ row, issues }) => {
            const first = issues[0];
            const event = row.event;
            const label = first.status === "Assign" ? "Assign staff" : first.area === "Floor plan" ? "Review plan" : "Review event";
            return <div key={event.eventId} className={styles.task}>
              <div><b>{event.eventName}</b><small>{formatEventDate(event.date)} · {event.time}</small></div>
              <details>
                <summary>{first.status === "Assign" ? "No staff assigned" : first.issues[0].label + " · " + first.status}
                  {issues.length > 1 && " +" + (issues.length - 1)}</summary>
                {issues.flatMap(cell => cell.issues).map(check => <p key={check.key}><b>{check.label}</b> · {check.status === "missing" ? "Missing" : "Review"} — {check.detail}</p>)}
                <button className={styles.plain} type="button" onClick={() => onViewSource(event.eventId)}>View Source</button>
              </details>
              <button className={styles.outline} type="button" onClick={() => setFocus({ row, area: label === "Review event" ? undefined : first.area })}>
                {label}<ArrowRight />
              </button>
            </div>;
          })}
          {attention.length > 4 && <button className={styles.more} type="button" onClick={() => setExpanded(!expanded)}>
            {expanded ? "Show fewer" : "Show all " + attention.length + " events needing review"}</button>}
        </>}
      </section>}
      <section className={styles.panel} aria-label="Upcoming event readiness">
        <div className={styles.head}>
          <div>
            <h2>Event readiness <small aria-live="polite">{visible.length} {visible.length === 1 ? "event" : "events"}</small></h2>
            <small className={styles.tip}>Click Review, Missing or Conflict to approve. Click Approved to undo. Open the event name for details.</small>
          </div>
          <label className={styles.search}><Search /><input type="search" aria-label="Search events" placeholder="Search events" value={search} onChange={e => setSearch(e.target.value)} /></label>
        </div>
        {saveError && <div className={styles.failure} role="alert">{saveError}
          <button className={styles.plain} type="button" onClick={() => void load(period, selected, true)}>Refresh</button>
        </div>}
        {visible.length ? <>
          <div className={styles.labels}><span>Event</span>{columns.map(name => <span key={name}>{name}</span>)}</div>
          {visible.map(row => {
            const event = row.event;
            return <div className={styles.line} key={event.eventId}>
              <button className={styles.entry} type="button" onClick={() => setFocus({ row })}>
                <span className={styles.day}>{stamp.format(noon(event.date))}<b>{Number(event.date.slice(-2))}</b></span>
                <span>{event.eventName}<small>{event.time}{event.guestCount ? " · " + event.guestCount + " guests" : ""}</small></span>
              </button>
              {row.cells.map(cell => {
                const approved = !!cell.approval?.approvedAt;
                const busy = saving === event.eventId + ":" + cell.area;
                const action = cell.approval ? approved ? "Undo approval" : "Approve" : "View details";
                const label = action + " · " + event.eventName + " · " + cell.area + ": " + cell.status;
                return <button key={cell.area} type="button" className={styles.cell}
                  aria-label={label} title={label} aria-busy={busy} disabled={!!saving && !!cell.approval}
                  onClick={() => cell.approval ? void signOff(event, cell.area) : setFocus({ row, area: cell.area })}>
                  <span>{cell.area}</span>
                  {busy ? <small role="status">Saving…</small> : <Status status={approved ? "Approved" : cell.status} />}
                </button>;
              })}
              <button type="button" className={styles.go} aria-label={"Open " + event.eventName} onClick={() => setFocus({ row })}><ChevronRight /></button>
            </div>;
          })}
        </> : <p className={styles.empty}>{operations.completeness.length ? "No events match these filters." : "No events found for these dates."}</p>}
      </section>
      <small>Reviewed {calendar.format(new Date(operations.generatedAt))} at {clock.format(new Date(operations.generatedAt))} ET</small>
    </>}
    {focus && <EventDialog focus={focus} close={() => setFocus(null)}
      viewSource={() => { setFocus(null); onViewSource(focus.row.event.eventId); }}
      saved={() => {
        onStaffSaved?.(focus.row.event);
        setMessage("Staffing saved for " + focus.row.event.eventName + ".");
        setFocus(null);
        void load(period, selected, true);
      }} />}
  </div>;
}
