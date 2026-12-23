"use client";

import { useEffect, useState, type FormEvent } from "react";
import styles from "./AdminRecords.module.css";

export type ReminderSaved = (previous: number, current: number, previousRevision: string | null, newRevision: string) => void;

export default function WorkspaceSettings({ onSaved }: { onSaved: ReminderSaved }) {
  const [minutes, setMinutes] = useState("");
  const [savedMinutes, setSavedMinutes] = useState<number | null>(null);
  const [revision, setRevision] = useState<string | null>(null);
  const [status, setStatus] = useState("Loading reminder settings…");
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    let active = true;
    void fetch("/api/admin/workspace-settings", { cache: "no-store" }).then(async (response) => {
      const body = await response.json();
      if (!active) return;
      if (!response.ok) throw new Error(body.error || "Unable to load settings.");
      setMinutes(String(body.settings.reminderLeadMinutes)); setRevision(body.updatedAt);
      setSavedMinutes(body.settings.reminderLeadMinutes); setStatus("");
    }).catch((error) => { if (active) setStatus(error instanceof Error ? error.message : "Unable to load settings."); });
    return () => { active = false; };
  }, []);
  async function save(event: FormEvent) {
    event.preventDefault();
    if (savedMinutes === null || saving || Number(minutes) === savedMinutes) return;
    setSaving(true);
    try {
      const response = await fetch("/api/admin/workspace-settings", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ settings: { reminderLeadMinutes: Number(minutes) }, expectedUpdatedAt: revision }) });
      const body = await response.json();
      if (!response.ok) throw new Error(response.status === 409 ? "Settings changed on another screen. Reload Admin before saving again." : body.error || "Unable to save settings.");
      const current = body.settings.reminderLeadMinutes;
      setRevision(body.updatedAt); setSavedMinutes(current); setStatus("Reminder settings saved.");
      onSaved(savedMinutes, current, revision, body.updatedAt);
    } catch (error) { setStatus(error instanceof Error ? error.message : "Unable to save settings."); }
    finally { setSaving(false); }
  }
  return <section className={styles.panel} id="reminders">
    <div className={styles.heading}><h2>Staff reminders</h2></div>
    <form className={styles.row} onSubmit={(event) => void save(event)}>
      <label>Entertainment lead time (minutes)
        <input disabled={savedMinutes === null || saving} max={60} min={1}
          onChange={(event) => { setMinutes(event.target.value); setStatus(""); }}
          required step={1} type="number" value={minutes} />
      </label>
      <button disabled={savedMinutes === null || saving || Number(minutes) === savedMinutes} type="submit">
        {saving ? "Saving…" : "Save reminder settings"}
      </button>
    </form>
    {status && <p role="status">{status}</p>}
    <p>Staff also get a reminder at the scheduled start. Food reminders stay 15 minutes before the event. This does not change reservations, kitchen prep, or food release.</p>
  </section>;
}
