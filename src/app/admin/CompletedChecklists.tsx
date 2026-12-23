"use client";

import { useState } from "react";
import { Check, ChevronDown, Circle, CircleAlert, CircleCheck, Clock3, CreditCard, Gamepad2, NotebookPen, RefreshCw, Users, Utensils } from "lucide-react";
import { PortalStatusBadge } from "@/app/_components/PortalShell";
import {
  CHECKLIST_CLOSEOUT_CONFIRMATION_KEY,
  appetizerBarRefillAddOns, checklistSections, entertainmentAddOns,
  standardFoodAddOns, tacoBarRefillAddOns, wingBarRefillAddOns,
  type ChecklistRecord, type FoodAddOnConfig,
} from "@/lib/checklist-model";
import { checklistTaskCompleted } from "@/lib/checklist-readiness";
import { formatEventDate } from "@/lib/event-format";
import { KITCHEN_EVENT_ADD_ON_FIELDS } from "@/lib/kitchen/addons";
import { AUTO_SUBMISSION_KEY, readAutomaticSubmission } from "@/lib/operations/checklist-auto-submission";
import styles from "./CompletedChecklists.module.css";

export type ChecklistEventSummary = {
  id: number;
  name: string;
  date: string;
  time: string;
  poc: string;
  guest_count?: number | null;
  rooms?: string[];
};

type CompletedProps = {
  records: ChecklistRecord[];
  events: ChecklistEventSummary[];
  onUnsubmit: (eventId: number) => void;
  unsubmitEventId: number | null;
  unsubmitError: string | null;
};

function formatOperationsTimestamp(value: string) {
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime())
    ? value
    : new Intl.DateTimeFormat("en-US", {
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
        timeZone: "America/New_York",
      }).format(parsed);
}

function completedTaskCount(record: ChecklistRecord) {
  const total = checklistSections.reduce((sum, section) => sum + section.items.length, 0);
  const completed = checklistSections.flatMap((section) => section.items).filter((item) => record.tasks?.[item.key] === true).length;
  return { completed, total };
}

export function completedChecklistEventName(
  record: Pick<ChecklistRecord, "eventId" | "eventName">,
  fallbackName?: string,
) {
  return record.eventName.trim() || fallbackName?.trim() || `Event ${record.eventId}`;
}

export function ChecklistCloseoutWarnings({
  record,
}: {
  record: Pick<ChecklistRecord, "status" | "tasks" | "taskEvidence">;
}) {
  const receipt = record.taskEvidence?.[CHECKLIST_CLOSEOUT_CONFIRMATION_KEY];
  const warnings = receipt?.contractWarnings;
  if (
    record.status !== "submitted"
    || record.tasks?.[CHECKLIST_CLOSEOUT_CONFIRMATION_KEY] !== true
    || !receipt
    || typeof receipt.employeeName !== "string"
    || !receipt.employeeName.trim()
    || typeof receipt.completedAt !== "string"
    || !Number.isFinite(Date.parse(receipt.completedAt))
    || typeof receipt.sourceFingerprint !== "string"
    || !receipt.sourceFingerprint.trim()
    || !Array.isArray(warnings)
    || !warnings.length
    || !warnings.every((warning) => typeof warning === "string" && warning.trim())
  ) {
    return null;
  }

  return (
    <section className="event-workspace-panel" aria-label="Retained contract warnings">
      <PortalStatusBadge tone="warning">Submitted with contract warnings — Needs Review</PortalStatusBadge>
      <p>
        Confirmed by {receipt.employeeName} · <time dateTime={receipt.completedAt}>{formatOperationsTimestamp(receipt.completedAt)} Eastern</time>
      </p>
      <p>Staff confirmation does not resolve these contract warnings.</p>
      <ul>{warnings.map((warning, index) => <li key={index}>{warning}</li>)}</ul>
    </section>
  );
}

export function AutomaticChecklistSubmission({
  record,
}: {
  record: Pick<ChecklistRecord, "status" | "tasks" | "taskEvidence">;
}) {
  const receipt = record.status === "submitted" && record.tasks?.[AUTO_SUBMISSION_KEY] === true
    ? readAutomaticSubmission(record) : null;
  if (!receipt) return null;
  const needsAttention = receipt.missingBwa || receipt.missingPoc || receipt.missingTaskKeys.length > 0 || receipt.contractWarnings.length > 0;
  const taskLabels = new Map(checklistSections.flatMap((section) => section.items.map((item) => [item.key, item.label] as const)));

  return <section className="event-workspace-panel" aria-label="Automatic checklist submission">
    <PortalStatusBadge>Automatically submitted</PortalStatusBadge>
    {needsAttention ? <PortalStatusBadge tone="warning">Needs attention</PortalStatusBadge> : null}
    <p>{receipt.version === 2 ? "Filed by the system using the midnight Eastern closeout deadline." : "Filed by the system after the one-hour event closeout deadline."} This preserves saved progress; it does not mark unfinished work complete or confirm it was performed.</p>
    <p>Event ended <time dateTime={receipt.eventEndedAt}>{formatOperationsTimestamp(receipt.eventEndedAt)} Eastern</time>. Scheduled submission <time dateTime={receipt.scheduledFor}>{formatOperationsTimestamp(receipt.scheduledFor)} Eastern</time>.</p>
    <p>Automatically submitted <time dateTime={receipt.submittedAt}>{formatOperationsTimestamp(receipt.submittedAt)} Eastern</time>.</p>
    {receipt.missingBwa || receipt.missingPoc ? <ul>
      {receipt.missingBwa ? <li>BWA name was not entered.</li> : null}
      {receipt.missingPoc ? <li>POC name was not entered.</li> : null}
    </ul> : null}
    {receipt.missingTaskKeys.length ? <details><summary>Unfinished or unverified tasks at submission ({receipt.missingTaskKeys.length})</summary><ul>{receipt.missingTaskKeys.map((key) => <li key={key}>{taskLabels.get(key) ?? key}</li>)}</ul></details> : null}
    {receipt.contractWarnings.length ? <><strong>Retained contract warnings</strong><ul>{receipt.contractWarnings.map((warning, index) => <li key={index}>{warning}</li>)}</ul></> : null}
    <p>Use Un-submit checklist if saved information needs correction.</p>
  </section>;
}

export function submittedAddOnLines(record: ChecklistRecord) {
  function foodLines(items: FoodAddOnConfig[], bar?: string) {
    return items.flatMap(({ key, label }) => {
      const value = record.food?.[key];
      if (!value || !(Number(value.quantity) > 0)) return [];
      const unit = bar ? "refills" : KITCHEN_EVENT_ADD_ON_FIELDS.find(field => field.sourceKey === key)?.sourceUnitLabel;
      const details = [value.manualPrice && "$" + value.manualPrice, value.panSize && value.panSize + " pan", value.notes];
      return [{ key, label, category: bar ?? "Food", Icon: bar ? RefreshCw : Utensils,
        quantity: quantityLabel(value.quantity, unit), details: details.filter(Boolean).join(" · ") }];
    });
  }
  const entertainment = entertainmentAddOns.flatMap(({ key, label, unitLabel }) => {
    const value = record.entertainment?.[key];
    if (!value || !(Number(value.quantity) > 0)) return [];
    const drinks = key === "prepaid-drink-cards";
    const details = [value.manualPrice && "$" + value.manualPrice, value.selectedRateKey];
    return [{ key, label, category: drinks ? "Drinks" : "Entertainment", Icon: drinks ? CreditCard : Gamepad2,
      quantity: quantityLabel(value.quantity, unitLabel), details: details.filter(Boolean).join(" · ") }];
  });
  return {
    "Add-ons": [...foodLines(standardFoodAddOns), ...entertainment],
    Refills: [
      ...foodLines(tacoBarRefillAddOns, "Taco Bar"),
      ...foodLines(appetizerBarRefillAddOns, "Appetizer Bar"),
      ...foodLines(wingBarRefillAddOns, "Wing Bar"),
    ],
  };
}

function quantityLabel(value: string, plural?: string) {
  return plural ? value + " " + (Number(value) === 1 ? plural.replace(/s$/, "") : plural) : value;
}

function AddOnSummary({ record }: { record: ChecklistRecord }) {
  const [view, setView] = useState("All");
  const groups = submittedAddOnLines(record);
  const counts = { All: groups["Add-ons"].length + groups.Refills.length, "Add-ons": groups["Add-ons"].length, Refills: groups.Refills.length };
  return (
    <section className={styles.panel} aria-label="Add-ons and refills">
      <div className={styles.row}>
        <h3>Add-On Summary</h3>
        <div className={styles.switcher} role="group" aria-label="Show entries">
          {Object.entries(counts).map(([kind, count]) => (
            <button key={kind} type="button" aria-pressed={view === kind} onClick={() => setView(kind)}>{kind} <span>{count}</span></button>
          ))}
        </div>
      </div>
      <div className={styles.sheet} aria-live="polite">
        {Object.entries(groups).map(([kind, lines]) => {
          if (view === "All" ? !lines.length : view !== kind) return null;
          return <div key={kind} className={kind === "Refills" ? styles.refills : undefined}>
            <div className={styles.caption}><strong>{kind}</strong><span>Quantity</span></div>
            {lines.map(({ key, label, Icon, details, category, quantity }) => (
              <div key={key} className={styles.item}>
                <Icon aria-hidden />
                <div><b>{label}</b>{details && <small>{details}</small>}</div>
                <span>{category}</span><strong>{quantity}</strong>
              </div>
            ))}
            {!lines.length && <p>No {kind.toLowerCase()} recorded.</p>}
          </div>;
        })}
        {view === "All" && !counts.All && <p>No add-ons or refills recorded.</p>}
      </div>
      <div className={styles.notes}>
        <h3><NotebookPen aria-hidden /> Add-On Sheet Notes</h3>
        <p>{record.extrasAdded?.trim() || "No extra notes entered."}</p>
      </div>
    </section>
  );
}

function TaskGroups({ record }: { record: ChecklistRecord }) {
  const [open, setOpen] = useState(["end-of-event"]);
  const allOpen = open.length === checklistSections.length;
  return (
    <section className={styles.panel} aria-label="Checklist details">
      <div className={styles.row}>
        <h3>Checklist details</h3>
        <button type="button" className={styles.expand} onClick={() => setOpen(allOpen ? [] : checklistSections.map(s => s.key))}>
          {allOpen ? "Collapse all" : "Expand all"}
        </button>
      </div>
      <div className={styles.sheet}>
        {checklistSections.map(({ key, title, items }) => {
          const expanded = open.includes(key);
          const checked = items.filter(item => record.tasks[item.key] === true).length;
          const verified = items.every(item => checklistTaskCompleted(record, item.key));
          const Icon = verified ? CircleCheck : CircleAlert;
          return (
            <div key={key} className={styles.group}>
              <button type="button" aria-expanded={expanded} aria-controls={key} onClick={() => setOpen(expanded ? open.filter(item => item !== key) : [...open, key])}>
                <Icon aria-hidden className={verified ? styles.good : styles.review} />
                <span>{title}</span><span>{checked} / {items.length}</span><ChevronDown aria-hidden />
              </button>
              <ul id={key} hidden={!expanded}>
                {items.map(item => {
                  const confirmed = checklistTaskCompleted(record, item.key);
                  const evidence = record.taskEvidence?.[item.key];
                  const Status = confirmed ? Check : Circle;
                  return (
                    <li key={item.key} className={confirmed ? undefined : styles.review}>
                      <Status aria-hidden />
                      <span>{item.label}{confirmed && <small>{evidence?.employeeName}</small>}</span>
                      {confirmed && evidence
                        ? <time dateTime={evidence.completedAt}>{formatOperationsTimestamp(evidence.completedAt)} ET</time>
                        : <strong>{record.tasks[item.key] === true ? "Unverified" : "Unchecked"}</strong>}
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
      </div>
    </section>
  );
}

export default function CompletedChecklists({ records, events, unsubmitEventId, unsubmitError, onUnsubmit }: CompletedProps) {
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const byId = new Map(events.map(event => [event.id, event]));
  const submissions = records.map(record => {
    const summary = byId.get(record.eventId);
    const event = record.eventDate && summary?.date !== record.eventDate ? undefined : summary;
    const date = record.eventDate || event?.date;
    const name = completedChecklistEventName(record, event?.name);
    const { completed, total } = completedTaskCount(record);
    const automatic = record.tasks[AUTO_SUBMISSION_KEY] === true ? readAutomaticSubmission(record) : null;
    const needsReview = completed < total || record.tasks[CHECKLIST_CLOSEOUT_CONFIRMATION_KEY] === true ||
      automatic?.missingBwa || automatic?.missingPoc || automatic?.missingTaskKeys.length || automatic?.contractWarnings.length ||
      checklistSections.some(s => s.items.some(item => !checklistTaskCompleted(record, item.key)));
    const dateLabel = date ? formatEventDate(date) : "Unknown date";
    return { record, event, name, dateLabel, completed, total, automatic, needsReview };
  });
  const selected = submissions.find(item => item.record.eventId === selectedId) ?? submissions[0];
  if (!selected) return (
    <p className={styles.empty}>Checklists and add-on sheets appear here when submitted by staff or filed automatically at midnight Eastern after the event.</p>
  );
  const { record, event, name, dateLabel, completed, total, automatic, needsReview } = selected;
  const submitted = automatic?.submittedAt ?? record.submittedAt;
  const poc = record.poc.trim() || (!automatic && event?.poc);
  const Badge = needsReview ? CircleAlert : CircleCheck;
  return (
    <div className={styles.layout}>
      <section aria-label="Submitted checklists" className={styles.browse}>
        <h2>Submitted events</h2>
        <div className={styles.records}>
          {submissions.map(item => {
            const Icon = item.needsReview ? CircleAlert : CircleCheck;
            return <button key={item.record.eventId} type="button" aria-pressed={item === selected} onClick={() => { setSelectedId(item.record.eventId); window.scrollTo(0, 0); }}>
              <b>{item.name}</b><small>{item.dateLabel}{item.event?.time && " · " + item.event.time}</small>
              <span className={item.needsReview ? styles.review : styles.good}><Icon aria-hidden />{item.completed}/{item.total}</span>
            </button>;
          })}
        </div>
        <label className={styles.mobile}>Submitted event
          <select value={record.eventId} onChange={e => setSelectedId(Number(e.target.value))}>
            {submissions.map(item => <option key={item.record.eventId} value={item.record.eventId}>{item.name} · {item.dateLabel} · {item.completed}/{item.total}</option>)}
          </select>
        </label>
      </section>
      <article key={record.eventId} className={styles.detail}>
        <div className={styles.panel} aria-live="polite">
          <div className={styles.row}>
            <h2>{name}</h2>
            <span className={needsReview ? styles.flag : styles.done}><Badge aria-hidden />{completed} of {total} checked{needsReview ? " · Needs review" : ""}</span>
          </div>
          <p>{[dateLabel, event?.time, event?.guest_count ? event.guest_count + " guests" : "", event?.rooms?.join(", ")].filter(Boolean).join(" · ")}</p>
          <div className={styles.log}><Users aria-hidden /><b>Assigned staff (BWA)</b> {record.bwa || "Not entered"}</div>
          <div className={styles.log}><Clock3 aria-hidden /><b>{automatic ? "Auto-submitted" : "Submitted"}</b> {submitted ? formatOperationsTimestamp(submitted) + " ET" : "Unknown"}</div>
          <p>POC: {poc || "Not entered"} · Remaining drink card balance: {record.remainingDrinkCardBalance || "Not entered"}</p>
        </div>
        <AutomaticChecklistSubmission record={record} />
        <ChecklistCloseoutWarnings record={record} />
        <AddOnSummary record={record} />
        <TaskGroups record={record} />
        <div className={styles.panel}>
          {unsubmitError && <p className="portal-form-error" role="alert">{unsubmitError}</p>}
          <button className="button-link" type="button" disabled={unsubmitEventId !== null}
            onClick={() => { if (window.confirm("Reopen the checklist for " + name + " on " + dateLabel + " for corrections?")) onUnsubmit(record.eventId); }}>
            {unsubmitEventId === record.eventId ? "Un-submitting…" : "Un-submit checklist"}
          </button>
        </div>
      </article>
    </div>
  );
}
