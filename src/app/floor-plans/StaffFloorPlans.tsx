"use client";

import { useEffect, useMemo, useState, useTransition, type CSSProperties } from "react";
import { useRouter } from "next/navigation";
import {
  Archive, ArrowRight, CalendarDays, Check, ChevronDown, ChevronLeft, ChevronRight,
  CircleAlert, CircleCheck, Clock3, Expand, Info, MapPin, Minus, Plus, Printer,
  Pencil, RefreshCw, Shrink, Ticket, Users,
} from "lucide-react";
import { PortalShell } from "@/app/_components/PortalShell";
import AssetImageWithOverlays from "@/app/_components/AssetImageWithOverlays";
import type { AdminAssetOverlay, AdminState } from "@/lib/admin-types";
import { addCalendarDays, formatClock, formatFullDate, isValidEntertainmentDate, zonedDateTimeToIso } from "@/lib/entertainment/time";
import { areaUsesSeatingBuffer, getFloorPlanArea } from "@/lib/floor-plans/configuration/areas";
import { readableOverlayText } from "@/lib/floor-plans/configuration/colors";
import { floorPlanEventView } from "@/lib/floor-plans/event-view";
import { assignedVipRoom, staffDayView, type PlanMode } from "@/lib/floor-plans/staff-day-view";
import type { StaffFloorPlanPayload } from "@/lib/floor-plans/staff-publication";
import type { FloorPlanEvent } from "@/lib/floor-plans/types";
import { operationalEventRequestHref } from "@/lib/operations/event-context";
import { findOperationalFloorPlanEvent, operationalFloorPlanEventId } from "@/lib/operations/floor-plan-context";
import { reservationOccupancy } from "@/lib/operations/reservation-buffer";
import { STAFF_OVERVIEW } from "@/lib/operations/staff-workspace";
import type { FloorPlanLiveState, FloorPlanPublication, FloorPlanUpcomingEntry } from "./FloorPlansClient";
import FloorPlanCalendar from "./FloorPlanCalendar";
import FloorPlanDayHighlights, { FloorPlanDayHighlightNotice } from "./FloorPlanDayHighlights";
import { StaffVenueMap } from "./StaffVenueMap";
import styles from "./StaffFloorPlans.module.css";

export type FloorStaff = Record<string, { names: string[]; status: string }>;
type Props = {
  today: string;
  liveByDate: Record<string, FloorPlanLiveState>;
  onSync: (date: string, version: number) => void;
  savedDates: string[] | null;
  requestedDate: string | null;
  upcoming: FloorPlanUpcomingEntry[];
  archived: FloorPlanUpcomingEntry[];
  pending: FloorPlanPublication[];
  overlays: AdminState["overlaysByAsset"];
  highlights: Readonly<Record<string, readonly AdminAssetOverlay[]>>;
  staffing: FloorStaff;
};

function range({ startAt, endAt }: { startAt: string | null; endAt: string | null }) {
  return startAt && endAt && Number.isFinite(Date.parse(startAt)) && Date.parse(endAt) > Date.parse(startAt)
    ? `${formatClock(startAt)} – ${formatClock(endAt)}` : "Time needs review";
}

function room(event: FloorPlanEvent, plan: StaffFloorPlanPayload["plan"]) {
  if (event.fullBuyout) return "Entire facility";
  const assigned = assignedVipRoom(plan, event.id);
  if (assigned) return assigned.name;
  return event.contractedAreaIds.map(id => getFloorPlanArea(id)?.name).filter(Boolean).join(", ") ||
    event.source.rooms.join(", ");
}

function assignmentDetails(payload: StaffFloorPlanPayload, event: FloorPlanEvent) {
  const { plan, entertainmentReservations } = floorPlanEventView(payload.plan, payload.entertainmentReservations, event.id);
  const holds = new Set<string>();
  const activities = new Map<string, Set<string>>();
  function addActivity(name: string, time: string) {
    const names = activities.get(time) ?? new Set();
    names.add(name);
    activities.set(time, names);
  }
  for (const r of plan.reservations) {
    if (r.reservationType === "custom") continue;
    if (areaUsesSeatingBuffer(r.areaId)) {
      const hold = reservationOccupancy(r.startAt, r.endAt);
      holds.add(hold ? range(hold) : "Time needs review");
    } else {
      const area = getFloorPlanArea(r.areaId);
      if (area?.entertainmentResourceId) addActivity(area.name, range(r));
    }
  }
  for (const r of entertainmentReservations) if (r.active) addActivity(r.resourceName, range(r));
  return { holds: [...holds], activities: Array.from(activities, ([time, names]) => ({ time, name: [...names].join(", ") })) };
}

function Party({ event, payload, number, active, select, conflict, phase, staffing, past }: {
  event: FloorPlanEvent; payload: StaffFloorPlanPayload; number: number; active: boolean;
  select: () => void; conflict: boolean; phase?: string; staffing: FloorStaff; past: boolean;
}) {
  const id = operationalFloorPlanEventId(event);
  const vip = id.startsWith("vip-");
  const linked = (vip || /^[1-9]\d*$/.test(id)) && findOperationalFloorPlanEvent(payload.plan.events, id) === event;
  const staff = linked ? staffing[`${payload.date}:${id}`] : null;
  const area = room(event, payload.plan);
  const { holds, activities } = assignmentDetails(payload, event);
  return <article className={styles.party} style={{ "--tone": event.color } as CSSProperties}>
    <button type="button" aria-pressed={active} onClick={select}>
      <span className={styles.title}>
        <b style={{ color: readableOverlayText(event.color) }}>{number}</b>
        {event.name}{active ? <Check /> : <ChevronRight />}
      </span>
      <strong>{range(event)}</strong>
      <span className={styles.meta}>
        {area && <span><MapPin />{area}</span>}
        {event.guestCount > 0 && <span><Users />{event.guestCount} guests</span>}
      </span>
      {activities.length > 0 && <span className={styles.activity}><Ticket />{activities.map(a => a.name).join(" · ")}</span>}
      {!active && activities.map(a => <span key={a.time} className={styles.printTime}>{a.name} · {a.time}</span>)}
      {phase && <span className={styles.phase}>{phase}</span>}
      {conflict && <span className={styles.danger}><CircleAlert />Reservation conflict</span>}
    </button>
    {active && <div className={styles.details}>
      <dl>
        {holds.length > 0 && <><dt>Seating hold</dt><dd>{holds.join(" · ")}</dd></>}
        {activities.map(a => <div key={a.time}><dt>{a.name}</dt><dd>{a.time}</dd></div>)}
        {!vip && !past && linked && <><dt>Assigned staff</dt><dd>{staff?.names.join(", ") || (staff?.status === "unassigned" ? "Not assigned" : "Not confirmed")}
          {staff?.names.length && staff.status !== "assigned" ? " · Verify schedule" : null}</dd></>}
      </dl>
      {linked && <a href={operationalEventRequestHref(vip ? "/vip-check-in" : STAFF_OVERVIEW, id, payload.date)}>
        {vip ? "VIP Check-In" : "Open Event"} <ArrowRight />
      </a>}
    </div>}
  </article>;
}

function PlanStatus({ payload, conflict }: { payload: StaffFloorPlanPayload; conflict: boolean }) {
  if (conflict) return <strong className={styles.danger} role="status"><CircleAlert />Conflict · Confirm with manager</strong>;
  if (payload.incomplete || payload.plan.status !== "Approved") {
    return <strong className={styles.warning} role="status"><CircleAlert />Not finalized · Confirm with manager</strong>;
  }
  return <strong className={styles.ok} role="status"><CircleCheck />Finalized</strong>;
}

type Selection = { mode: PlanMode; time?: string };

function clockOptions(date: string) {
  return Array.from({ length: 64 }, (_, index) => {
    const hour = 9 + Math.floor(index / 4);
    const iso = zonedDateTimeToIso(hour >= 24 ? addCalendarDays(date, 1) : date, hour % 24, (index % 4) * 15);
    return { iso, label: formatClock(iso) + (hour >= 24 ? " (+1 day)" : "") };
  });
}

function Controls({ zoom, setZoom, expanded, setExpanded, reset }: {
  zoom: number; setZoom: (value: number) => void; expanded?: boolean; setExpanded?: (value: boolean) => void; reset: () => void;
}) {
  return <div className={styles.controls} role="group" aria-label="Map controls">
    <button type="button" aria-label="Zoom out" disabled={zoom <= 100} onClick={() => setZoom(Math.max(100, zoom - 35))}><Minus /></button>
    <button type="button" aria-label="Fit entire venue" onClick={reset}>{Math.round(zoom)}%</button>
    <button type="button" aria-label="Zoom in" disabled={zoom >= 400} onClick={() => setZoom(Math.min(400, zoom + 35))}><Plus /></button>
    <button type="button" aria-label="Print floor plan" onClick={() => window.print()}><Printer /></button>
    {setExpanded && <button type="button" aria-label={expanded ? "Restore event list" : "Expand map"} aria-pressed={expanded} onClick={() => setExpanded(!expanded)}>
      {expanded ? <Shrink /> : <Expand />}
    </button>}
  </div>;
}

export function StaffPlanDay({ payload, highlights, staffing, today, actions, children }: {
  payload: StaffFloorPlanPayload;
  highlights: readonly AdminAssetOverlay[];
  staffing: FloorStaff;
  today: string;
  actions?: React.ReactNode;
  children?: React.ReactNode;
}) {
  const [selected, setSelected] = useState<string | null>(null);
  const [zoom, setZoom] = useState(100);
  const [expanded, setExpanded] = useState(false);
  const [filter, setFilter] = useState<Selection>({ mode: "all" });
  const [clock, setClock] = useState(0);
  const live = filter.mode === "now" || filter.mode === "later";
  const times = useMemo(() => clockOptions(payload.date), [payload.date]);
  const instant = filter.time ? Date.parse(filter.time) : clock;
  const view = useMemo(() => staffDayView(payload, filter.mode, new Date(instant)), [payload, filter.mode, instant]);
  const events = view.payload.plan.events;
  const current = events.find(event => event.id === selected);
  const choose = (id: string | null) => { setSelected(id); setZoom(100); };
  const reset = () => choose(null);
  const change = (next: Selection) => { reset(); setClock(Date.now()); setFilter(next); };
  const timeLabel = filter.mode === "all" ? "All day" :
    (filter.mode === "later" ? "Starts after " : "") + formatClock(new Date(instant).toISOString()) +
    (filter.time && times.find(t => t.iso === filter.time)?.label.includes("+1") ? " (+1 day)" : "") + " ET";

  useEffect(() => {
    if (!live) return;
    const timer = window.setInterval(() => setClock(Date.now()), 30_000);
    const tick = () => setClock(Date.now());
    document.addEventListener("visibilitychange", tick);
    return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", tick); };
  }, [live]);
  useEffect(() => {
    if (selected && !current) { setZoom(100); setSelected(null); }
  }, [current, selected]);
  useEffect(() => {
    if (!expanded) return;
    const exit = (e: KeyboardEvent) => { if (e.key === "Escape") setExpanded(false); };
    window.addEventListener("keydown", exit);
    return () => window.removeEventListener("keydown", exit);
  }, [expanded]);

  return <>
    <div className={styles.datebar}>{children}<PlanStatus payload={payload} conflict={view.conflictIds.size > 0} /></div>
    {highlights.length > 0 && <FloorPlanDayHighlightNotice />}
    <div className={styles.work} data-expanded={expanded}>
      <div className={styles.toolbar}>
        <div className={styles.filters}>
          <div role="group" aria-label="Reservation time">
            <button type="button" aria-pressed={filter.mode === "all"} onClick={() => change({ mode: "all" })}>All day</button>
            {payload.date === today && <>
              <button type="button" aria-pressed={filter.mode === "now"} onClick={() => change({ mode: "now" })}>Now</button>
              <button type="button" aria-pressed={filter.mode === "later"} onClick={() => change({ mode: "later" })}>Later</button>
            </>}
          </div>
          <label className={styles.picker} data-active={filter.mode === "time"}>
            <Clock3 />{filter.time ? timeLabel : "Pick time"}<ChevronDown />
            <select aria-label="View floor plan at Eastern time" value={filter.time ?? ""} onChange={e => change({ mode: "time", time: e.target.value })}>
              <option value="" disabled>Eastern time</option>
              {times.map(t => <option key={t.iso} value={t.iso}>{t.label}</option>)}
            </select>
          </label>
        </div>
        {actions}
        <Controls {...{ zoom, setZoom, expanded, setExpanded, reset }} />
      </div>
      <aside className={styles.events} aria-label="Event assignments">
        <div className={styles.count}><h2>Events <span>{events.length}</span></h2>
          {current && <button onClick={reset} type="button">Show all</button>}
        </div>
        <div className={styles.list}>
          {events.map((event, i) => <Party event={event} key={event.id} payload={payload} number={i + 1}
            active={current === event} select={() => choose(current === event ? null : event.id)}
            staffing={staffing} past={payload.date < today} phase={view.phases.get(event.id)} conflict={view.conflictIds.has(event.id)} />)}
          {!events.length && <div>No events in this view. {filter.mode !== "all" && <button type="button" onClick={() => change({ mode: "all" })}>See full day</button>}</div>}
        </div>
      </aside>
      <section className={styles.map} aria-label="Venue map">
        <StaffVenueMap payload={view.payload} selectedId={current?.id ?? null} highlights={highlights} onSelect={choose} zoom={zoom} onZoom={setZoom} expanded={expanded} />
        <div className={styles.caption}>
          <span aria-live="polite">{current?.name ?? "Full venue"} · {timeLabel}</span>
          {(current || zoom !== 100) && <button onClick={reset} type="button">Reset map</button>}
        </div>
      </section>
    </div>
    <footer className={styles.note}><Info />Seating includes 1 hour before and 30 minutes after. Activities use booked times only.</footer>
  </>;
}

export default function StaffFloorPlans({ today, liveByDate, onSync, savedDates, requestedDate, upcoming, archived, pending, overlays, highlights, staffing }: Props) {
  const router = useRouter();
  const [loading, startTransition] = useTransition();
  const requested = requestedDate && isValidEntertainmentDate(requestedDate) ? requestedDate : null;
  const [archiveTab, setArchiveTab] = useState(false);
  const past = requested ? requested < today ||
    archived.some(e => e.date === requested) && !upcoming.some(e => e.date === requested) : archiveTab;
  const entries = past ? archived : upcoming;
  const all = [...upcoming, ...archived];
  const plans = new Set(savedDates ?? []);
  for (const { plan } of pending) plans.delete(plan.eventDate);
  for (const entry of all) if (entry.kind !== "notes") plans.add(entry.date);
  const noteDates = new Set(all.filter(e => e.kind === "notes").map(e => e.date));
  const future = past ? [] : (savedDates ?? []).filter(d => d >= today);
  const dates = [...new Set([
    ...future,
    ...entries.map(e => e.date),
    ...pending.filter(p => (p.plan.eventDate < today) === past).map(p => p.plan.eventDate),
    ...(requested ? [requested] : []),
  ])].sort();
  const date = requested ?? (past ? dates.at(-1) : dates[0]);
  const index = date ? dates.indexOf(date) : -1;
  const items = entries.filter(e => e.date === date);
  const saved = items.find(e => e.kind === "saved")?.publication.payload;
  const version = saved?.plan.version ?? pending.find(p => p.plan.eventDate === date)?.plan.version ?? 0;
  const sync = date ? liveByDate[date] : undefined;
  const syncing = sync?.status === "syncing";
  const actions = date && !past && <div className={styles.dayActions}>
    <button type="button" disabled={syncing} onClick={() => onSync(date, version)}
      title="Refresh Tripleseat and On Par Bookings for this date">
      <RefreshCw />{syncing ? "Syncing…" : "Sync Tripleseat"}
    </button>
    <a href={`/admin/floor-plans?date=${encodeURIComponent(date)}`}><Pencil />Edit in Admin</a>
  </div>;
  const notes = date ? highlights[date] ?? [] : [];
  const [imageZoom, setImageZoom] = useState(100);
  // A saved date outside the loaded window needs a server read, not just a URL change.
  const firstUnloaded = !requested && date && future.includes(date) && !saved ? date : null;
  useEffect(() => {
    if (firstUnloaded) router.replace("/floor-plans?date=" + firstUnloaded, { scroll: false });
  }, [firstUnloaded, router]);
  function go(next: string | null, archive = false) {
    setArchiveTab(archive); setImageZoom(100);
    const href = next ? "/floor-plans?date=" + next : "/floor-plans";
    if (next && !all.some(e => e.kind === "saved" && e.date === next)) {
      startTransition(() => router.replace(href, { scroll: false }));
    } else {
      window.history.replaceState(null, "", href);
    }
  }
  const picker = date && <div className={styles.walk}>
    <button type="button" disabled={index <= 0} aria-label="Previous floor plan" onClick={() => go(dates[index - 1])}><ChevronLeft /></button>
    <label className={styles.picker}><span>{formatFullDate(date)}</span><ChevronDown />
      <select value={date} aria-label="Choose floor plan date" onChange={e => go(e.target.value)}>
        {dates.map(d => <option key={d} value={d}>{formatFullDate(d)}</option>)}
      </select>
    </label>
    <button type="button" disabled={index >= dates.length - 1} aria-label="Next floor plan" onClick={() => go(dates[index + 1])}><ChevronRight /></button>
  </div>;
  return <PortalShell sectionTitle="Floor Plans" sectionSubtitle="Event Host" mainClassName={styles.page} allowFullscreen
    actions={<div className={styles.tabs}>
      <button aria-pressed={!past} type="button" onClick={() => go(null)}><CalendarDays />Upcoming</button>
      <button aria-pressed={past} type="button" onClick={() => go(null, true)}><Archive />Archive</button>
    </div>}>
    <div className={styles.calendarLayout}>
      <FloorPlanCalendar today={today} date={date} plans={plans} notes={noteDates} onChoose={go} />
      <div className={styles.planColumn} aria-busy={loading || !!firstUnloaded}>
        {!past && !loading && sync?.message && <p role="status" className={sync.status === "error" ? styles.danger : styles.ok}>
          {sync.message}
        </p>}
        {past && <form className={styles.archive} action="/floor-plans" method="get">
          <label>Archived date <input type="date" name="date" key={date} max={addCalendarDays(today, -1)}
            defaultValue={date && date < today ? date : addCalendarDays(today, -1)} required /></label>
          <button type="submit">Open date</button>
        </form>}
        {!past && savedDates === null && <form className={styles.archive} action="/floor-plans" method="get">
          <span role="status">Some upcoming dates could not load.</span>
          <label>Event date <input type="date" name="date" min={today} required /></label>
          <button type="submit">Open date</button>
        </form>}
        {loading || firstUnloaded ? <p role="status">Loading floor plan…</p> :
        saved && saved.date === date && saved.plan.eventDate === date ?
          <StaffPlanDay key={date} payload={saved} highlights={notes} staffing={staffing} today={today} actions={actions}>{picker}</StaffPlanDay> :
          <>
            <div className={styles.datebar}>{picker}{actions}
              {items.length > 0 && <Controls zoom={imageZoom} setZoom={setImageZoom} reset={() => setImageZoom(100)} />}
            </div>
            {!date ? <p>No {past ? "archived" : "upcoming"} floor plans loaded.</p> :
              !items.length ? <p role="status">No published map for {formatFullDate(date)}. Confirm assignments with a manager.</p> :
              items.map(item => {
                const asset = item.kind === "static" ? item.asset : null;
                const dayNotes = asset?.specialPage ? [] : notes;
                return <section key={item.key} className={styles.image}>
                  <strong>{asset ? asset.label + " · Image only" : "Date-wide notes only · No seating assignments shown"}</strong>
                  {dayNotes.length > 0 && <FloorPlanDayHighlightNotice />}
                  <div><div className="asset-image-stage" style={{ width: imageZoom + "%" }}>
                    <AssetImageWithOverlays image={asset?.image ?? "/floor-plans/blank-floor-map.png"}
                      alt={asset?.label ?? formatFullDate(date)} overlays={asset ? overlays[asset.image] : []} />
                    <FloorPlanDayHighlights highlights={dayNotes} />
                  </div></div>
                </section>;
              })}
          </>}
      </div>
    </div>
  </PortalShell>;
}
