"use client";

import Image from "next/image";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { ArrowLeft, ChevronDown, CircleCheck, Clock3, CupSoda, Gamepad2, NotebookText, Printer, RefreshCw, TriangleAlert, Utensils } from "lucide-react";
import { useEventWorkspace } from "@/app/_components/EventWorkspace";
import { itinerarySchedule } from "@/lib/itineraries/schedule";
import "./itinerary.css";
import { EventSelectionBridge, useEventContext } from "@/app/_components/EventContext";
import { operationalEventFromPlan } from "@/lib/operations/event-context";
import { drinkCard } from "@/lib/operations/drink-cards";
import {
  PortalPageHeader,
  PortalShell,
} from "@/app/_components/PortalShell";
import { formatEventDate } from "@/lib/event-format";
import { ENTERTAINMENT_UPDATE_CHANNEL } from "@/lib/entertainment/live-updates";
import { changedItinerarySections, itineraryDrinkLines, itineraryEntertainmentGroups } from "@/lib/itineraries/presentation";
import type {
  EventPlan,
  EventPlanOperationalNote,
  ItineraryAsset,
} from "@/lib/event-plans/types";

export type ItineraryChoice = Pick<EventPlan, "id" | "source_event_id" | "date" | "name" | "time" | "guest_count" | "rooms">;

function compactTimeRange(value: string) {
  return value.replace(/\s*-\s*/g, " – ").replace(/\s+/g, " ");
}

function operationalNoteKey(value: string) {
  return value
    .normalize("NFKC")
    .replace(/[–—]/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[.!?]+$/, "")
    .toLocaleLowerCase("en-US");
}

function formatSourceNoteTimestamp(value: string) {
  const timestamp = new Date(value);
  if (Number.isNaN(timestamp.getTime())) {
    return value;
  }
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(timestamp);
}

function operationalNoteProvenance(note: EventPlanOperationalNote) {
  const details = [
    note.sourceId
      ? `Tripleseat note #${note.sourceId}`
      : "Tripleseat event note",
  ];
  if (
    note.sourceCreatedAt &&
    note.sourceCreatedAt !== note.sourceUpdatedAt
  ) {
    details.push(
      `Created ${formatSourceNoteTimestamp(note.sourceCreatedAt)}`,
    );
  }
  if (note.sourceUpdatedAt) {
    details.push(
      `Updated ${formatSourceNoteTimestamp(note.sourceUpdatedAt)}`,
    );
  } else if (note.sourceCreatedAt) {
    details.push(
      `Created ${formatSourceNoteTimestamp(note.sourceCreatedAt)}`,
    );
  }
  return details.join(" · ");
}

function EventTimeline({ event }: { event: ItineraryAsset }) {
  const { moments } = useMemo(() => itinerarySchedule(event), [event]);
  const workspace = useEventWorkspace();
  const [previewAt, setPreviewAt] = useState("");
  const selected = moments.find(item => item.at === previewAt);
  const now = selected ? Date.parse(selected.at) : workspace?.now.getTime() ?? 0;
  const current = moments.filter(item => Date.parse(item.at) <= now).length - 1;
  if (!moments.length) return null;
  return <section className="trip-timeline trip-card" aria-label="Event timeline">
    <div className="trip-row">
      <h3><Clock3 aria-hidden /> Event timeline</h3>
      <label>Preview time
        <select value={selected?.at ?? ""} onChange={e => setPreviewAt(e.target.value)}>
          <option value="">Live · Eastern</option>
          {moments.map(item => <option key={item.at} value={item.at}>{item.time}</option>)}
        </select>
      </label>
    </div>
    <ol>
      {moments.map(({ at, time, lines }, index) => {
        const status = index < current ? "Past" : index === current
          ? selected ? "Preview" : index === moments.length - 1 ? "Ended" : "Now"
          : index === current + 1 ? "Up next" : "";
        return <li key={at} data-stage={index === current ? "current" : index === current + 1 ? "next" : ""}>
          <button type="button" onClick={() => setPreviewAt(at === selected?.at ? "" : at)} aria-pressed={at === selected?.at}>
            <span><time dateTime={at}>{time}</time>{status && <small>{status}</small>}</span>
            {lines.map(({ label, detail }, i) => <span key={i}><strong>{label}</strong>{detail && <span>{detail}</span>}</span>)}
          </button>
        </li>;
      })}
    </ol>
  </section>;
}

function guestCount(event: ItineraryAsset) {
  return event.guest_count > 0 ? event.guest_count + (event.guest_count === 1 ? " guest" : " guests") : "Guest count pending";
}

function greeting(firstName?: string | null) {
  return firstName?.trim() ? "Welcome, " + firstName.trim() + "!" : "Welcome!";
}

function printedActivityDetail(label: string, detail: string) {
  if (label === "Event begins") return "";
  if (!/\bbowling$/i.test(label)) return detail;
  // Saved lane assignments can restate the count. Keep it if the range disagrees.
  const range = /^(\d+) lanes · Bowling (Lanes (\d+)[–-](\d+))$/i.exec(detail);
  if (range && Number(range[1]) === Number(range[4]) - Number(range[3]) + 1) return range[2];
  return detail.replace(/^Bowling (?=Lanes?\b)/i, "");
}

function Lines({ lines }: { lines: string[] }) {
  return <ul>{lines.map((line, index) => <li key={index}>{line}</li>)}</ul>;
}

function PrintedDrinks({ lines }: { lines: string[] }) {
  return <ul>{lines.map((line, index) => {
    if (!drinkCard(line)) return <li key={index}>{line}</li>;
    const separator = line.lastIndexOf(" · $");
    return <li key={index} className="trip-drink-card">
      {separator < 0 ? line : <>{line.slice(0, separator)}<strong>{line.slice(separator + 3)}</strong></>}
    </li>;
  })}</ul>;
}

export function ItineraryDashboard({ event, contactFirstName }: {
  event: ItineraryAsset; contactFirstName?: string | null;
}) {
  const { moments, untimed } = itinerarySchedule(event);
  const instructions = event.itinerary_edit?.fields.special_instructions;
  const drinks = itineraryDrinkLines(event);
  const layoutWeight = moments.reduce((count, moment) => count + moment.lines.length, 0) +
    untimed.length + event.food.length + drinks.length + (instructions?.length ?? 0) +
    (untimed.length ? 2 : 0) + (instructions?.length ? 2 : 0) +
    (event.name.length > 16 ? 2 : 0) + (event.rooms.join(", ").length > 12 ? 1 : 0);
  return <article className="trip-paper" aria-label="Guest print preview"
    data-density={layoutWeight >= 15 ? "dense" : layoutWeight >= 10 ? "compact" : "regular"}>
    <header>
      <div className="trip-brand">
        <svg aria-hidden="true" viewBox="0 0 288 136" preserveAspectRatio="none" fill="none">
          {Array.from({ length: 11 }, (_, i) =>
            <path key={i} transform={`translate(${i * 7} 0)`} d="M131 -10 C214 -3 146 49 236 61 C280 67 241 131 304 145" />
          )}
        </svg>
        <Image unoptimized loading="eager" alt="On Par Entertainment" width={1581} height={809} src="/brand/on-par-logo-white-transparent.png" />
        <strong>{greeting(contactFirstName)}</strong>
        <h2>{event.name}</h2>
      </div>
      <div className="trip-summary">
        <time dateTime={event.date}>{formatEventDate(event.date)}</time>
        <div className="trip-facts">
          <span>{compactTimeRange(event.time).replace(/ (AM|PM) – (?=\d{1,2}:\d{2} \1$)/i, " – ")}</span>
          {event.rooms.length > 0 && <span>{event.rooms.join(", ")}</span>}
          <span>{guestCount(event)}</span>
        </div>
      </div>
    </header>
    <div className="trip-body">
      {moments.length > 0 && <section>
        <h3>Event schedule</h3>
        {moments.map(({ at, time, lines }) =>
          <div className="trip-when" key={at}>
            <time dateTime={at}>{time}</time>
            <div>{lines.map(({ label, detail }, i) => {
              const description = printedActivityDetail(label, detail);
              return <p key={i}>{label}{description && <span> · {description}</span>}</p>;
            })}</div>
          </div>
        )}
      </section>}
      {untimed.length > 0 && <section>
        <h3>Activities</h3>
        <ul>{untimed.map(({ label, detail }, i) =>
          <li key={i}>{label}{detail && <span> · {detail.replace("Time not listed on BEO", "Time not listed")}</span>}</li>
        )}</ul>
      </section>}
      {event.food.length > 0 && <section><h3>Food</h3><Lines lines={event.food} /></section>}
      {drinks.length > 0 && <section><h3>Drinks</h3><PrintedDrinks lines={drinks} /></section>}
      {instructions?.length ? <section className="itinerary-admin-instructions"><h3>Event Instructions</h3><Lines lines={instructions} /></section> : null}
    </div>
  </article>;
}

export default function ItinerariesClient({
  items,
  selectedItinerary,
  contactFirstName,
  sourceWarning = "",
}: {
  items: ItineraryChoice[];
  selectedItinerary: ItineraryAsset | null;
  contactFirstName?: string | null;
  sourceWarning?: string;
}) {
  const router = useRouter();
  const { preferredEventId, requestedEventId, selectedEvent, ready: eventContextReady, selectEvent } = useEventContext();
  const [navigating, startNavigation] = useTransition();
  const [refreshState, setRefreshState] = useState<
    "idle" | "refreshing" | "error"
  >("idle");
  const [isOnline, setIsOnline] = useState(true);
  const [preview, setPreview] = useState(false);
  const [changedSections, setChangedSections] = useState<Record<number, string[]>>({});
  const previousRevisions = useRef(new Map<number, NonNullable<ItineraryAsset["revision"]>>());
  const choice = preferredEventId
    ? items.find((item) => (item.source_event_id === preferredEventId || String(item.id) === preferredEventId) && (!selectedEvent || item.date === selectedEvent.date))
    : eventContextReady && selectedItinerary ? items.find((item) => item.id === selectedItinerary.id && item.date === selectedItinerary.date) : undefined;
  const choiceLoaded = Boolean(choice && selectedItinerary && choice.id === selectedItinerary.id && choice.date === selectedItinerary.date && choice.source_event_id === selectedItinerary.source_event_id);
  const activeEvent = choiceLoaded && !navigating ? selectedItinerary : null;
  const rememberedChoice = preferredEventId && !requestedEventId && !choiceLoaded ? choice : undefined;
  const itineraryDate = selectedItinerary?.date;

  useEffect(() => {
    if (!eventContextReady || !rememberedChoice) return;
    startNavigation(() => selectEvent(operationalEventFromPlan(rememberedChoice)));
  }, [eventContextReady, rememberedChoice, selectEvent]);

  function openItinerary(item: ItineraryChoice) {
    setPreview(false);
    startNavigation(() => selectEvent(operationalEventFromPlan(item)));
  }

  useEffect(() => {
    if (!selectedItinerary?.revision) return;
    const { id, revision } = selectedItinerary;
    const previous = previousRevisions.current.get(id);
    if (previous) {
      const sections = changedItinerarySections(previous, revision);
      if (sections.length) setChangedSections((current) => ({ ...current, [id]: sections }));
    }
    previousRevisions.current.set(id, revision);
  }, [selectedItinerary]);

  useEffect(() => {
    let lastRefreshAt = 0;
    const refresh = () => {
      setIsOnline(navigator.onLine);
      if (navigating || !navigator.onLine || document.visibilityState !== "visible" || Date.now() - lastRefreshAt < 1_000) return;
      lastRefreshAt = Date.now();
      router.refresh();
    };
    const offline = () => setIsOnline(false);
    const channel = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel(ENTERTAINMENT_UPDATE_CHANNEL);
    channel?.addEventListener("message", (message: MessageEvent<{ date?: string }>) => {
      if (!itineraryDate || !message.data?.date || message.data.date === itineraryDate) refresh();
    });
    setIsOnline(navigator.onLine);
    const timer = window.setInterval(refresh, 60_000);
    window.addEventListener("focus", refresh);
    window.addEventListener("online", refresh);
    window.addEventListener("offline", offline);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      channel?.close();
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("online", refresh);
      window.removeEventListener("offline", offline);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [router, itineraryDate, navigating]);

  async function refreshEventPlans() {
    setRefreshState("refreshing");
    try {
      const response = await fetch("/api/event-plans/sync", {
        method: "POST",
      });
      if (!response.ok) {
        throw new Error("Unable to refresh event plans.");
      }
      window.location.reload();
    } catch {
      setRefreshState("error");
    }
  }

  if (!activeEvent) return (
    <PortalShell mainClassName="page itinerary-page" sectionSubtitle="Event details" sectionTitle="Itineraries">
      <PortalPageHeader description="Choose an available event to review its current itinerary." eyebrow="Event Host workspace" title="Itineraries" />
      {sourceWarning ? <p className="itinerary-source-alert" role="status">{sourceWarning}</p> : null}
      <p role="status">{!eventContextReady || navigating || rememberedChoice ? "Loading your selected itinerary…" : preferredEventId ? "The selected event is not available in this itinerary window. Choose another event below; no different party has been selected automatically." : "No itineraries are available for the selected day."}</p>
      {items.map((event) => <button className="event-switcher" key={event.id} onClick={() => openItinerary(event)} type="button">{event.name} · {formatEventDate(event.date)}</button>)}
    </PortalShell>
  );

  const operationalNotes = activeEvent.operational_notes ?? [];
  const operationalNoteTexts = new Set(
    operationalNotes.map((note) => operationalNoteKey(note.text)),
  );
  const uniqueSpecialInstructions = (
    activeEvent.special_instructions ?? []
  ).filter(
    (instruction) =>
      !operationalNoteTexts.has(operationalNoteKey(instruction)),
  );
  const reviewReasons = activeEvent.review_reasons ?? [];
  const needsReview =
    activeEvent.needs_review === true || reviewReasons.length > 0;
  const ready = Boolean(isOnline && activeEvent.revision?.ready);
  const drinks = itineraryDrinkLines(activeEvent);
  const activities = itineraryEntertainmentGroups(activeEvent);
  const revision = activeEvent.revision;
  const printLabel = ready ? "Print itinerary" : "Print review copy";

  return (
    <PortalShell mainClassName="page itinerary-page trip" sectionSubtitle="Event details" sectionTitle="Itineraries">
      <EventSelectionBridge event={operationalEventFromPlan(activeEvent)} />
      <div className="trip-screen">
        {sourceWarning && <p className="itinerary-source-alert" role="status">{sourceWarning}</p>}
        {!isOnline && <p className="itinerary-source-alert" role="alert">Offline — this is the last loaded copy. Reconnect and refresh before printing.</p>}
        {changedSections[activeEvent.id]?.length ? <p className="itinerary-source-alert" role="status">Updated since this page was opened: {changedSections[activeEvent.id].join(", ")}. Review the new revision before printing.</p> : null}
        <div className="trip-row trip-actions">
          {preview ? <button type="button" onClick={() => setPreview(false)}><ArrowLeft />Back to itinerary</button> :
            <label>Itinerary
              <select value={activeEvent.id} aria-label="Choose itinerary" onChange={e => {
                const item = items.find(event => event.id === Number(e.target.value));
                if (item) openItinerary(item);
              }}>
                {items.map(item => <option key={item.id} value={item.id}>{item.name} · {formatEventDate(item.date)} · {item.time}</option>)}
              </select>
            </label>}
          <div>
            {!preview && <button type="button" disabled={refreshState === "refreshing" || !isOnline} onClick={() => void refreshEventPlans()}>
              <RefreshCw />{refreshState === "refreshing" ? "Refreshing…" : "Refresh Tripleseat"}
            </button>}
            <button className="trip-primary" type="button" onClick={() => preview ? window.print() : setPreview(true)}>
              <Printer />{preview ? printLabel + " · Letter 8½″ × 11″" : "Print preview"}
            </button>
          </div>
        </div>
        {refreshState === "error" && <p role="alert" className="itinerary-source-alert">Refresh failed. Check the connection and try again.</p>}
        {!preview && <>
          <details className="trip-status" data-ready={ready}>
            <summary>
              {ready ? <CircleCheck /> : <TriangleAlert />}
              <strong>{ready ? "Ready to print" : "Manager review needed"}</strong>
              {!ready && revision?.floorPlanStatus !== "Approved" && <span>Floor plan not verified.</span>}
              <span>View details <ChevronDown /></span>
            </summary>
            <div className="itinerary-revision-stamp" data-ready={ready}>
              <strong>{revision?.label ?? "Revision not verified"}</strong>
              {revision && <span>Snapshot {formatSourceNoteTimestamp(revision.generatedAt)} · Floor plan {revision.floorPlanVersion ? "v" + revision.floorPlanVersion : "not verified"} · {revision.floorPlanStatus ?? "Not verified"}</span>}
              <span>Tripleseat sync: {revision?.lastSourceSyncAt ? formatSourceNoteTimestamp(revision.lastSourceSyncAt) : "Not verified"}</span>
              <span>Entertainment sync: {revision?.lastEntertainmentSyncAt ? formatSourceNoteTimestamp(revision.lastEntertainmentSyncAt) : "Not verified"}</span>
              <span>{activeEvent.verification_status}</span>
              {needsReview && <Lines lines={reviewReasons.length ? reviewReasons : ["Event details need review."]} />}
              {activeEvent.pdf && <a href={activeEvent.pdf} target="_blank" rel="noreferrer">
                {revision?.savedPdfStatus === "matching" ? "Open matching saved PDF" : revision?.savedPdfStatus === "outdated" ? "Open outdated saved PDF" : "Open saved PDF (unverified)"}
              </a>}
            </div>
          </details>
          {activeEvent.itinerary_edit && <small>Admin-edited itinerary · {formatSourceNoteTimestamp(activeEvent.itinerary_edit.updatedAt)}. Display edits do not change reservations, contracts or kitchen orders.</small>}
          <div className="trip-row trip-welcome">
            <strong>{greeting(contactFirstName)}</strong>
            <span>{formatEventDate(activeEvent.date)} · {activeEvent.time} · {guestCount(activeEvent)}{activeEvent.rooms.length ? " · " + activeEvent.rooms.join(", ") : ""}</span>
          </div>
          <EventTimeline key={activeEvent.id} event={activeEvent} />
          <div className="trip-grid">
            <details open className="trip-card">
              <summary><Utensils />Food<ChevronDown /></summary>
              {activeEvent.food.length ? <Lines lines={activeEvent.food} /> : <p>No food selections listed.</p>}
            </details>
            <details open className="trip-card">
              <summary><Gamepad2 />Entertainment<ChevronDown /></summary>
              <ul>{activities.map(({ title, detail }, i) => <li key={i}><b>{title}</b>{detail && <span>{detail}</span>}</li>)}</ul>
            </details>
            <details open className="trip-card">
              <summary><CupSoda />Drinks<ChevronDown /></summary>
              {drinks.length ? <Lines lines={drinks} /> : <p>Removed in Admin.</p>}
            </details>
            <details open className="trip-card">
              <summary><NotebookText />Special instructions<ChevronDown /></summary>
              {uniqueSpecialInstructions.length > 0 && <Lines lines={uniqueSpecialInstructions} />}
              {operationalNotes.map((note, index) => <p key={index}>{note.text}<small>{operationalNoteProvenance(note)}</small></p>)}
              {!uniqueSpecialInstructions.length && !operationalNotes.length && <p>No additional instructions listed.</p>}
            </details>
          </div>
        </>}
      </div>
      <div className="trip-copy" data-preview={preview}>
        <ItineraryDashboard event={activeEvent} contactFirstName={contactFirstName} />
        <Image className="trip-feedback" unoptimized loading="eager" width={1200} height={3300}
          src="/itinerary-assets/on-par-feedback-card.png" alt="On Par feedback card with a 1–5 rating, BWA, comments and a Google review QR code" />
      </div>
    </PortalShell>
  );
}
