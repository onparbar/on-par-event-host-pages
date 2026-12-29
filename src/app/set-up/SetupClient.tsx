"use client";

import { useState } from "react";
import { CalendarDays, ChevronDown, Clock3, Map, MapPin, Printer, Users } from "lucide-react";
import { EventSelectionBridge, useEventContext } from "@/app/_components/EventContext";
import { PortalPageHeader, PortalShell } from "@/app/_components/PortalShell";
import { checklistEventForSelection } from "@/lib/checklist-model";
import type { EventPlan } from "@/lib/event-plans/types";
import { formatEventDate } from "@/lib/event-format";
import { operationalEventFromPlan, operationalEventHref } from "@/lib/operations/event-context";
import { buildEventServingPlan } from "@/lib/operations/serving-plan";
import { buildSetupLayout } from "@/lib/operations/setup-layout";
import SetupBoard from "./SetupBoard";
import styles from "./Setup.module.css";

function sourceTime(value: string | null) {
  return value && Number.isFinite(Date.parse(value))
    ? new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(value)) + " Eastern"
    : "Source update time unavailable";
}

export default function SetupClient({ events, date, sourceWarning = "", reviewOnly = false }: {
  events: EventPlan[]; date: string; sourceWarning?: string; reviewOnly?: boolean;
}) {
  const { ready, selectedEvent, requestedEventId, selectEvent, clearEvent } = useEventContext();
  const [activeEventId, setActiveEventId] = useState(events[0]?.id ?? 0);
  const event = checklistEventForSelection(events, requestedEventId, activeEventId);

  if (!ready) return <PortalShell sectionTitle="Set Up" sectionSubtitle="Table layouts & equipment" mainClassName="page"><p role="status">Loading the selected event…</p></PortalShell>;
  const eventControls = <div className={styles.eventRow} key={event?.id}>
    <SetupDateNavigation date={event?.date ?? date} />
    <label className={styles.eventSelect}><span>Event</span>
      <select disabled={!event} value={event ? event.source_event_id ?? String(event.id) : ""} onChange={(change) => {
        const selected = events.find((item) => (item.source_event_id ?? String(item.id)) === change.target.value);
        if (selected) { setActiveEventId(selected.id); selectEvent(operationalEventFromPlan(selected)); }
      }}>
        {event ? events.map((item) => <option key={item.source_event_id ?? item.id} value={item.source_event_id ?? String(item.id)}>{item.name} · {formatEventDate(item.date)} · {item.time}</option>)
          : <option value="">{requestedEventId ? "Event unavailable" : "No events available"}</option>}
      </select>
    </label>
  </div>;

  if (!event) return <PortalShell sectionTitle="Set Up" sectionSubtitle="Table layouts & equipment" mainClassName="page">
    <PortalPageHeader eyebrow="Event preparation" title="Event Set Up" description="Choose an event to view its setup requirements." />
    {eventControls}
    {sourceWarning ? <p className={styles.notice} role="alert">{sourceWarning}</p> : null}
    <section className={styles.card}><h2>{requestedEventId ? "The selected event is unavailable" : "No events available"}</h2><p>{requestedEventId ? "No different party has been substituted. Check the event date or choose another event." : "No active events were returned for this date. Refresh the source from the existing Kitchen or Floor Plans sync controls if needed."}</p>{requestedEventId ? <button type="button" onClick={clearEvent}>Choose another event</button> : null}</section>
  </PortalShell>;

  const layout = buildSetupLayout(event);
  const servingPlan = buildEventServingPlan(event);
  return <PortalShell sectionTitle="Set Up" sectionSubtitle="Table layouts & equipment" mainClassName={`page ${styles.page}`}>
    {requestedEventId ? <EventSelectionBridge event={operationalEventFromPlan(event)} /> : null}
    <header className={styles.heading}>
      <div className={selectedEvent?.eventId === (event.source_event_id ?? String(event.id)) && selectedEvent.date === event.date ? styles.repeated : undefined}>
        <h1>{event.name}</h1>
        <div className={styles.meta}>
          <span><CalendarDays />{formatEventDate(event.date)}</span>
          <span><Clock3 />{event.time}</span>
          <span><MapPin />{event.rooms.join(" · ") || "Area needs review"}</span>
          <span><Users />{event.guest_count > 0 ? `${event.guest_count} guests` : "Guest count needs review"}</span>
        </div>
      </div>
      <h2>Event set up</h2>
      <div className={styles.actions}>
        <a href={operationalEventHref("/floor-plans", operationalEventFromPlan(event))}><Map />Floor plan</a>
        <button className={styles.printButton} type="button" onClick={() => window.print()}><Printer />Print guide</button>
      </div>
    </header>
    {eventControls}
    {sourceWarning ? <p className={styles.notice} role="alert">{sourceWarning}</p> : null}
    {layout.mirrored ? <p className={styles.notice}>Two food tables are indicated by the current guest-count rule. Plan mirrored service, but do not double the purchased food quantities. Final table placement still needs confirmation.</p> : null}
    {servingPlan.status !== "no-food" ?
      <SetupBoard event={event} plan={servingPlan} reviewOnly={reviewOnly} key={`${event.source_event_id ?? event.id}:${event.date}`} /> :
      <section className={styles.card}><h2>No food is listed for this event</h2><p>No buffet layout has been applied. Review the contract if food should be included.</p></section>}
    <details className={styles.reference}>
      <summary>Purchased food &amp; prep quantities <ChevronDown /></summary>
    <section className={styles.card} aria-label="Purchased food and prep quantities"><div className={styles.sectionHeading}><div><span className={styles.eyebrow}>Contract reference</span><h2>Purchased food & prep quantities</h2></div><span>Listed once · quantities unchanged</span></div><ul className={styles.purchased}>{layout.purchasedFood.length ? layout.purchasedFood.map((item, index) => <li key={`${index}:${item}`}>{item}</li>) : <li>No food listed.</li>}</ul>
      {layout.servingChafingDishes !== null && <p>Hot platter pans are for initial service per line. Prepare the full quantity and hold extra food for refills.</p>}
      {layout.food.length ? <div className={styles.tableScroll}><table><thead><tr><th scope="col">Food</th><th scope="col">Prep quantity</th><th scope="col">Pans</th></tr></thead><tbody>{layout.food.map((item, index) => <tr key={`${index}:${item.name}`}><th scope="row">{item.name}</th><td>{item.quantity === null ? "Needs review" : `${item.quantity} ${item.unit}`}</td><td>{item.pans === null ? item.panSize ? "Needs review" : "—" : `${item.pans}${item.panSize ? ` × ${item.panSize}` : ""} ${item.pans === 1 ? "pan" : "pans"}`}</td></tr>)}</tbody></table></div> : null}
    </section>
    </details>
    <details className={styles.source}><summary>Source & rule reference</summary><p>Event source: {servingPlan.source.eventId}</p><p>{sourceTime(servingPlan.source.updatedAt)}</p><p>Serving rule version: {servingPlan.ruleVersion}</p><p>Prep rule version: {layout.source.ruleVersion}</p>{servingPlan.source.eventRuleVersion ? <p>Event rule version: {servingPlan.source.eventRuleVersion}</p> : null}<p>Calculated from the existing contract selections. Serving pans show what goes out on the table; all purchased food and kitchen prep quantities remain unchanged. Keep the extra prepared pans for refills.</p></details>
  </PortalShell>;
}

function SetupDateNavigation({ date }: { date: string }) {
  return <form key={date} action="/set-up" method="get" className={styles.dateNavigation} aria-label="Browse setup by date">
    <label><span>Event date</span><input type="date" required name="date" defaultValue={date} /></label>
    <button type="submit">View day</button>
  </form>;
}
