"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { EventSelectionBridge, useEventContext } from "@/app/_components/EventContext";
import { PortalPageHeader, PortalShell } from "@/app/_components/PortalShell";
import { formatFullDate } from "@/lib/entertainment/time";
import { operationalEventHref } from "@/lib/operations/event-context";
import { eventSelectionHref } from "@/lib/operations/staff-workspace";
import type { StaffContract } from "@/lib/operations/staff-contract";
import styles from "./Contract.module.css";
import OriginalContract from "./OriginalContract";

function sourceTime(value: string | null) {
  return value ? `${new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", dateStyle: "medium", timeStyle: "short" }).format(new Date(value))} Eastern` : "Not available";
}

export default function ContractClient({ contract, selectionProvided }: { contract: StaffContract | null; selectionProvided: boolean }) {
  const router = useRouter();
  const { ready, selectedEvent, requestedDate } = useEventContext();
  useEffect(() => {
    if (ready && !selectionProvided && selectedEvent) router.replace(operationalEventHref("/contract", selectedEvent));
  }, [ready, selectionProvided, selectedEvent, router]);

  const event = contract?.event;
  const originalEvent = contract?.originalDocument?.event;
  return <PortalShell sectionTitle="Contract" sectionSubtitle="Staff-safe event reference" mainClassName={`page ${styles.page}`}>
    {event ? <EventSelectionBridge event={{ eventId: event.eventId, eventName: event.name, date: event.date, area: event.rooms.join(" · "), guestCount: event.guestCount ?? undefined, time: event.time ?? undefined }} /> : null}
    <PortalPageHeader eyebrow="My event workspace" title="Contract" description="Read-only Tripleseat contract references. Party POC details are included in original-contract staff copies; billing, payments, terms and signatures are excluded." />
    {!contract ? <section className={styles.card}>
      <h2>{selectionProvided ? "Contract details unavailable for this event" : "Open an event first"}</h2>
      <p>{selectionProvided ? "No different party or date has been substituted. Choose the matching event, or ask a manager to check its saved Tripleseat details." : "Choose an event from the home screen, then open its Contract tab."}</p>
      <a className="button-link" href={eventSelectionHref(requestedDate ?? "")}>Choose an event</a>
    </section> : <>
      <section className={styles.card} aria-label="Contract event details">
        <h2>{originalEvent?.name ?? contract.event.name}</h2>
        <dl className={styles.facts}>
          <div><dt>Event date</dt><dd>{formatFullDate(contract.event.date)}</dd></div>
          <div><dt>Event time</dt><dd>{originalEvent ? originalEvent.time || "Not listed in contract" : contract.event.time || "Not confirmed"}</dd></div>
          <div><dt>Guests</dt><dd>{originalEvent ? originalEvent.guestCount ?? "Not listed in contract" : contract.event.guestCount ?? "Not confirmed"}</dd></div>
          <div><dt>Reserved area</dt><dd>{(originalEvent?.areas ?? contract.event.rooms).join(" · ") || "Not listed"}</dd></div>
        </dl>
      </section>
      {contract.originalDocument ? <>
        <OriginalContract document={contract.originalDocument} />
        <p className={styles.source}>Original document checked: {sourceTime(contract.originalCheckedAt ?? null)}<br />Tripleseat event {contract.event.eventId}</p>
      </> : <p className={styles.notice}>The original contract staff copy is not available yet for this event. The saved operational summary below is not a substitute for reviewing the current contract with a manager.</p>}
      {!contract.originalDocument ? <>
      {contract.needsReview ? <p className={styles.notice}>Confirm incomplete or unverified details with a manager before preparing this event.</p> : null}
      <div className={styles.grid}>
        <section className={styles.card} aria-label="Contract food selections">
          <h2>Food</h2>
          {contract.foodPackages.length ? <><h3>Saved food packages</h3><ul>{contract.foodPackages.map((name, index) => <li key={`${index}:${name}`}>{name}</li>)}</ul><p>Package names from the operational summary; not additional purchased quantities.</p></> : null}
          <h3>Source selections</h3>
          <p>Source selection quantities—not kitchen prep calculations.</p>
          {contract.food.length ? <table><thead><tr><th scope="col">Selection</th><th scope="col">Quantity listed</th></tr></thead><tbody>{contract.food.map((item, index) => <tr key={`${index}:${item.name}`}><th scope="row">{item.name}</th><td>{item.quantity ?? "Not confirmed"}</td></tr>)}</tbody></table> : <p>{contract.foodPackages.length ? "Separate source item quantities are not available for these packages. Confirm quantities with a manager." : "No food selections are listed in this staff view. Confirm with a manager if food is expected."}</p>}
        </section>
        <section className={styles.card} aria-label="Contract drink selections"><h2>Drinks</h2>{contract.beverages.length ? <ul>{contract.beverages.map((item, index) => <li key={`${index}:${item}`}>{item}</li>)}</ul> : <p>No drink selections are listed in this staff view.</p>}</section>
      </div>
      <section className={styles.card} aria-label="Contract entertainment selections">
        <h2>Entertainment</h2>
        {contract.entertainment.length ? <div className={styles.tableScroll}><table><thead><tr><th scope="col">Activity</th><th scope="col">Quantity</th><th scope="col">Time</th><th scope="col">Duration</th></tr></thead><tbody>{contract.entertainment.map((item, index) => <tr key={`${index}:${item.name}`}><th scope="row">{item.name}</th><td>{item.quantity || "Not confirmed"}</td><td>{item.time || "Not confirmed"}</td><td>{item.duration || "Not confirmed"}</td></tr>)}</tbody></table></div> : <p>No entertainment selections are listed in this staff view.</p>}
      </section>
      </> : null}
      {!contract.originalDocument ? <section className={styles.source} aria-label="Contract source reference">
        <h2>Source reference</h2>
        <p>{contract.sourceLabel} · Event {contract.event.eventId}</p>
        <p>Source updated: {sourceTime(contract.sourceUpdatedAt)}<br />Saved to Event Host: {sourceTime(contract.syncedAt)}</p>
        <p>This is a staff-safe operational summary, not the original signed contract. Free-form notes and private document links are not shown.</p>
        {contract.detailsOmitted ? <p>Some source details are omitted from this view. Ask a manager if an operational detail is missing.</p> : null}
      </section> : null}
    </>}
  </PortalShell>;
}
