"use client";

import { ArrowRight, CheckCheck, ChevronLeft, ChevronRight, CircleArrowRight, Clock3, MapPin, Pencil, Search, TriangleAlert, UserPlus, Users } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { formatEventDate } from "@/lib/event-format";
import { easternDateValue } from "@/lib/event-lifecycle";
import { addCalendarDays, formatClock, isValidEntertainmentDate } from "@/lib/entertainment/time";
import type { OperationalEventSummary } from "@/lib/operations/command-center";
import type { StaffFloorReadiness } from "@/lib/operations/staff-floor-readiness";
import { eventSelectionHref } from "@/lib/operations/staff-workspace";
import type { StaffingCard } from "@/lib/staffing/service";
import { EventSelectionBridge, useEventContext } from "./EventContext";
import { EventStaffingPicker } from "./EventStaffingPicker";

type EventCard = Omit<OperationalEventSummary, "attention" | "hostAssigned"> & { reviewHint?: string | null };
const eventKey = ({ event }: EventCard) => `${event.date}:${event.eventId}`;
const shortDate = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "short", day: "numeric", month: "short" });

function describeEvent(item: EventCard, staffing: StaffingCard | undefined, floor: StaffFloorReadiness | undefined, now: number) {
  const completed = item.checklistStatus === "submitted";
  const upcoming = !completed && Boolean(item.startsAt && now < Date.parse(item.startsAt));
  const inProgress = !completed && Boolean(item.startsAt && item.endsAt && now >= Date.parse(item.startsAt) && now < Date.parse(item.endsAt));
  const needsStaff = staffing?.status === "unassigned" && !staffing.names.length;
  const checkStaff = staffing?.status === "unverified" || staffing?.status === "review";
  const floorWarning = floor && floor.status !== "approved" && floor.status !== "draft" ? floor.message : null;
  const warning = floorWarning || (item.checklistStatus === "unavailable" ? "Checklist unavailable. See a manager." : item.reviewHint);
  const attention = !completed && Boolean(warning || needsStaff || checkStaff || !item.startsAt || !item.endsAt);
  const [tone, label] = completed ? ["green", "Completed"]
    : warning ? ["amber", "Needs review"]
    : needsStaff ? ["red", "Needs staff"]
    : attention ? ["amber", "Needs review"]
    : inProgress ? ["blue", "In progress"]
    : upcoming ? ["gray", "Upcoming"] : ["gray", "Ended"];
  const hint = completed ? "Checklist submitted" : warning || (needsStaff ? "Assign staff to continue."
    : checkStaff ? "Confirm the staffing schedule."
    : !item.startsAt || !item.endsAt ? "Confirm the event time."
    : item.nextTask || "Review the checklist for closeout.");
  return { upcoming, inProgress, attention, tone, label, hint, completed };
}

export function EventCommandCenter({ events, initialNow, staffingByEvent = {}, floorReadiness = {}, sourceWarning }: {
  events: EventCard[];
  initialNow: string;
  staffingByEvent?: Record<string, StaffingCard>;
  floorReadiness?: Record<string, StaffFloorReadiness>;
  sourceWarning?: string;
}) {
  const router = useRouter();
  const { preferredEventId, requestedDate, openStaffEvent } = useEventContext();
  const today = easternDateValue(new Date(initialNow));
  const date = requestedDate && isValidEntertainmentDate(requestedDate) ? requestedDate : today;
  const [clock, setClock] = useState(initialNow);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<"all" | "upcoming" | "inProgress" | "attention">("all");
  const [staffingId, setStaffingId] = useState<string | null>(null);
  const staffingTrigger = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    setClock(initialNow);
    const timer = window.setInterval(() => {
      const now = new Date();
      setClock(now.toISOString());
      if (easternDateValue(now) !== today) router.refresh();
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [initialNow, router, today]);
  useEffect(() => { setStaffingId(null); setFilter("all"); }, [date]);

  const term = search.trim().toLocaleLowerCase("en-US");
  const unique = [...new Map(events.map((item) => [eventKey(item), item])).values()];
  const day = unique.filter((item) => item.event.date === date);
  const selected = day.find((item) => item.event.eventId === preferredEventId);
  const matches = (item: EventCard) => item.event.eventName.toLocaleLowerCase("en-US").includes(term);
  const cards = day.filter(matches).map((item) => {
    const key = eventKey(item);
    const isVip = item.event.eventId.startsWith("vip-");
    const staffing = isVip ? undefined : staffingByEvent[key];
    return { item, key, isVip, staffing, ...describeEvent(item, staffing, floorReadiness[item.event.eventId], Date.parse(clock)) };
  });
  const filters = [
    ["all", date === today ? "Today" : "All events"],
    ["upcoming", "Upcoming"],
    ["inProgress", "In progress"],
    ["attention", "Needs attention"],
  ] as const;
  const shown = cards.filter((card) => filter === "all" || card[filter]);

  function chooseDate(nextDate: string) {
    if (isValidEntertainmentDate(nextDate)) router.push(eventSelectionHref(nextDate));
  }

  function closeStaffingPicker() {
    setStaffingId(null);
    staffingTrigger.current?.focus();
  }

  return (
    <div className="op-ui op-home">
      <EventSelectionBridge event={selected?.event ?? null} />
      <div className="op-split">
        <div>
          <h1>{formatEventDate(date)}</h1>
          <div className="op-meta op-headtime">
            <span><Clock3 />{formatClock(clock)} ET</span>
            {day.length} {day.length === 1 ? "event" : "events"} {date === today ? "today" : "on this date"}
          </div>
        </div>
        <div className="op-line op-home-controls">
          <div aria-label="Event date navigation" className="op-line" role="group">
            <button className="op-icon" aria-label="Previous day" onClick={() => chooseDate(addCalendarDays(date, -1))} type="button"><ChevronLeft /></button>
            <input aria-label="Event date" type="date" value={date} onChange={(event) => chooseDate(event.target.value)} />
            <button className="op-icon" aria-label="Next day" onClick={() => chooseDate(addCalendarDays(date, 1))} type="button"><ChevronRight /></button>
            {date !== today ? <button className="op-link" type="button" onClick={() => chooseDate(today)}>Today</button> : null}
          </div>
          <label className="op-search"><Search />
            <input aria-label="Search events" onChange={(event) => { setSearch(event.target.value); setStaffingId(null); }} placeholder="Search events" type="search" value={search} />
          </label>
        </div>
      </div>
      <div className="op-filter" role="group" aria-label="Filter events for selected date">
        {filters.map(([key, label]) => <button type="button" key={key} aria-pressed={filter === key} onClick={() => { setFilter(key); setStaffingId(null); }}>
          {label}<span className={key === "attention" && filter !== key ? "op-num op-hot" : "op-num"}>{key === "all" ? cards.length : cards.filter((card) => card[key]).length}</span>
        </button>)}
      </div>
      {sourceWarning ? <p className="op-hint op-amber" role="status"><TriangleAlert />{sourceWarning}</p> : null}
      {shown.length ? <div className="op-events">{shown.map(({ item, key, isVip, staffing, tone, label, hint, completed, attention }) => {
        const { event } = item;
        const names = staffing?.names ?? [];
        const pickerId = `staffing-picker-${event.date}-${event.eventId}`;
        const pickerOpen = staffingId === key;
        function togglePicker(trigger: HTMLButtonElement) {
          if (pickerOpen) closeStaffingPicker();
          else { staffingTrigger.current = trigger; setStaffingId(key); }
        }
        const { checklistCompleted: done, checklistTotal: total } = item;
        return (
          <article id={`event-card-${event.date}-${event.eventId}`} className={`op-surface op-event${pickerOpen ? " op-picking" : ""}`} key={key}>
            <div className="op-event-head">
              <div className="op-split">
                <div className="op-compact">
                  <time className="op-small" dateTime={event.date}>{shortDate.format(new Date(`${event.date}T12:00:00Z`))}</time>
                  <span className="op-time">{event.time || "Time not confirmed"}</span>
                </div>
                <span className={`op-badge op-${tone}`}>{label}</span>
              </div>
              <h2>{event.eventName}</h2>
              <div className="op-meta">
                <span><MapPin />{event.area || "Area not confirmed"}</span>
                <span><Users />{event.guestCount ? `${event.guestCount} ${event.guestCount === 1 ? "guest" : "guests"}` : "Guests not confirmed"}</span>
              </div>
            </div>
            <div className="op-team">
              <span className="op-label">Assigned staff</span>
              {isVip ? "Shift Lead" : names.length
                ? <button className="op-person" type="button" aria-expanded={pickerOpen} aria-controls={pickerOpen ? pickerId : undefined} aria-label={`Edit assigned staff: ${event.eventName} — ${names.join(", ")}`} onClick={(e) => togglePicker(e.currentTarget)}>
                    <span className="op-avatar" aria-hidden="true">{names[0].trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase()}</span>
                    <span>{names.join(", ")}</span><Pencil />
                  </button>
                : staffing && staffing.status !== "assigned"
                  ? <button className="op-assign" type="button" aria-expanded={pickerOpen} aria-controls={pickerOpen ? pickerId : undefined} aria-label={`Assign Staff: ${event.eventName}`} onClick={(e) => togglePicker(e.currentTarget)}><UserPlus />Assign Staff</button>
                  : staffing ? "Assigned" : "Not confirmed"}
              {names.length > 0 && (staffing?.status === "unverified" || staffing?.status === "review") ? <small className="event-command-staffing-note">Saved assignment · schedule verification needed</small> : null}
            </div>
            {pickerOpen ? <EventStaffingPicker id={pickerId} eventId={event.eventId} date={event.date}
              onClose={closeStaffingPicker} onSaved={() => { setFilter("all"); router.refresh(); }} /> : null}
            <div className="op-progress">
              <div className="op-split"><span>Checklist</span><strong>{item.checklistStatus === "unavailable" ? "Unavailable" : `${done} of ${total} done`}</strong></div>
              {item.checklistStatus !== "unavailable" && total > 0 ? <div className="op-meter" role="progressbar" aria-label="Tasks completed" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done}>
                <i style={{ width: `${done * 100 / total}%` }} />
              </div> : null}
            </div>
            <div className={`op-hint op-${completed ? "green" : attention ? "amber" : tone === "blue" ? "blue" : "notice"}`}>
              {completed ? <CheckCheck /> : attention ? <TriangleAlert /> : <CircleArrowRight />}<span>{hint}</span>
            </div>
            <button className="op-main op-full" aria-label={`Open Event: ${event.eventName}`} onClick={() => openStaffEvent(event)} type="button">Open Event<ArrowRight /></button>
          </article>
        );
      })}</div> : <div className="op-empty op-surface" role="status">
        <Search /><h2>{day.length ? "No matching events" : "No events scheduled."}</h2>
        {term || filter !== "all" ? <button className="op-link" type="button" onClick={() => { setSearch(""); setFilter("all"); }}>Clear filters</button> : null}
      </div>}
      <section className="op-week" aria-label="Next seven days">
        <h2>{term ? "Matches this week" : "Next seven days"}</h2>
        <div>
          {Array.from({ length: 7 }, (_, offset) => {
            const value = addCalendarDays(today, offset);
            const count = unique.filter((item) => item.event.date === value && matches(item)).length;
            return <button className="op-outline" key={value} type="button" value={value} onClick={() => chooseDate(value)} aria-current={date === value ? "date" : undefined}>
              {offset ? shortDate.format(new Date(`${value}T12:00:00Z`)) : "Today"}
              <span className="op-num">{count}<span className="op-announce"> {count === 1 ? "event" : "events"}</span></span>
            </button>;
          })}
        </div>
      </section>
    </div>
  );
}
