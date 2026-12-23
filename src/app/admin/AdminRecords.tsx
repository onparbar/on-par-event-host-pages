"use client";

import { useEffect, useState } from "react";
import { ClipboardList, Map, PencilLine, Plug } from "lucide-react";
import type { AdminState } from "@/lib/admin-types";
import { isValidEntertainmentDate } from "@/lib/entertainment/time";
import type { FloorPlanDayPayload, FloorPlanRevisionSummary } from "@/lib/floor-plans/types";
import WorkspaceSettings, { type ReminderSaved } from "./WorkspaceSettings";
import styles from "./AdminRecords.module.css";

export function AdminSettings({ connections, onSaved }: {
  connections: Array<{ name: string; detail: string; status: string }>;
  onSaved: ReminderSaved;
}) {
  return <div className={styles.stack}>
    <WorkspaceSettings onSaved={onSaved} />
    <section className={styles.panel} id="connections">
      <div className={styles.heading}>
        <h2>System connections</h2>
        <small>Read only · No sync triggered</small>
      </div>
      {connections.length ? connections.map(({ name, detail, status }) => (
        <div className={styles.row} key={name}>
          <Plug aria-hidden="true" />
          <div><strong>{name}</strong><small>{detail}</small></div>
          <span className={styles.status}>{status}</span>
        </div>
      )) : <p className={styles.empty}>Connection details unavailable.</p>}
    </section>
  </div>;
}

const eastern = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit",
});

function EditedAt({ at }: { at: string }) {
  return <time dateTime={at}>{eastern.format(new Date(at))} ET</time>;
}

function FloorPlanHistory({ date }: { date: string }) {
  const [revisions, setRevisions] = useState<FloorPlanRevisionSummary[]>([]);
  const [message, setMessage] = useState("Loading floor plan revisions…");

  useEffect(() => {
    const controller = new AbortController();
    void fetch(`/api/floor-plans?date=${date}`, { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error();
        const day: FloorPlanDayPayload = await response.json();
        if (controller.signal.aborted) return;
        if (day.date !== date) throw new Error();
        const entries = day.revisionSummaries ?? day.revisions;
        setMessage(entries.length ? "" : "No revisions available for this date.");
        setRevisions(entries);
      })
      .catch(() => {
        if (!controller.signal.aborted) setMessage("Could not load revisions. Reload Admin to try again.");
      });
    return () => controller.abort();
  }, [date]);

  if (message) return <p className={styles.empty} role="status">{message}</p>;
  return revisions.map((revision) => (
    <div key={revision.id} className={styles.row}>
      <Map aria-hidden="true" />
      <div><strong>Version {revision.version}</strong><small>{revision.description}</small></div>
      <EditedAt at={revision.changedAt} />
    </div>
  ));
}

const fieldNames: Record<string, string> = {
  name: "Event name", time: "Time", guest_count: "Guest count", rooms: "Rooms",
  food: "Food", drinkLines: "Drinks", entertainment: "Entertainment", special_instructions: "Instructions",
};

export function AdminHistory({ today, edits, events, sessionChanges }: {
  today: string;
  edits: NonNullable<AdminState["itineraryEditsByEvent"]>;
  events: { id: number; name: string }[];
  sessionChanges: { label: string; detail: string; at: string; href?: string }[];
}) {
  const [date, setDate] = useState(today);
  const validDate = isValidEntertainmentDate(date);
  const itineraries = Object.entries(edits).sort(([, a], [, b]) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  const changes = [...sessionChanges].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  return <div className={styles.stack}>
    <section className={styles.panel}>
      <div className={styles.heading}><h2>Changes this session</h2><small>Most recent first</small></div>
      {changes.length ? changes.map((change, index) => (
        <div key={index} className={styles.row}>
          <PencilLine aria-hidden="true" />
          <div><strong>{change.label}</strong><small>{change.detail}</small></div>
          <EditedAt at={change.at} />
          {change.href && <a href={change.href}>Review</a>}
        </div>
      )) : <p className={styles.empty}>No changes saved in this session.</p>}
    </section>
    <section className={styles.panel}>
      <div className={styles.heading}>
        <h2>Floor plan revisions</h2>
        <label>Plan date<input type="date" value={date} onChange={(event) => setDate(event.target.value)} /></label>
        {validDate && <a href={`/admin/floor-plans?date=${date}`}>Open floor plan</a>}
      </div>
      {validDate ? <FloorPlanHistory key={date} date={date} /> : <p className={styles.empty}>Choose a plan date.</p>}
    </section>
    <section className={styles.panel}>
      <div className={styles.heading}><h2>Itinerary edits</h2><small>Latest saved changes per event</small></div>
      {itineraries.length ? itineraries.map(([id, edit]) => {
        const title = edit.fields.name || events.find((event) => String(event.id) === id)?.name || `Event #${id}`;
        const fields = Object.keys(edit.fields).map((key) => fieldNames[key]);
        if (edit.miniGolfQuantityOverrides?.length) fields.push("Mini Golf quantity");
        return <div className={styles.row} key={id}>
          <ClipboardList aria-hidden="true" />
          <div><strong>{title}</strong><small>{fields.join(" · ")}</small></div>
          <EditedAt at={edit.updatedAt} />
          <a href={`/admin/itineraries?eventId=${id}`}>Review or restore</a>
        </div>;
      }) : <p className={styles.empty}>No saved itinerary edits.</p>}
    </section>
  </div>;
}
