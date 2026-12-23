"use client";

import { useRef, useState } from "react";
import { AlertTriangle, ChevronRight, Info, Users } from "lucide-react";
import { useEventWorkspace } from "@/app/_components/EventWorkspace";
import type { EventPlan } from "@/lib/event-plans/types";
import { operationalEventFromPlan, operationalEventHref } from "@/lib/operations/event-context";
import { equipmentFingerprint } from "@/lib/operations/equipment-progress";
import type { EventServingPlan } from "@/lib/operations/serving-plan";
import { setupStations, type SetupStation } from "@/lib/operations/setup-stations";
import { isPrivateContractText } from "@/lib/operations/staff-contract-text";
import EventSetupDiagram from "./EventSetupDiagram";
import { buildTableMockup } from "./table-mockup";
import { useEquipmentProgress } from "./useEquipmentProgress";
import styles from "./Setup.module.css";

const sections = ["Equipment", "Food placement", "Special instructions"] as const;
type Section = typeof sections[number];
type BoardProps = { event: EventPlan; plan: EventServingPlan; reviewOnly: boolean };

export default function SetupBoard(props: BoardProps) {
  const mockup = buildTableMockup(props.plan);
  const stations = setupStations(props.plan, mockup);
  const fingerprint = equipmentFingerprint(props.event, props.plan, stations);
  return <ServingLine {...props} key={fingerprint} fingerprint={fingerprint} stations={stations} mockup={mockup} />;
}

function ServingLine({ event, plan, stations, fingerprint, mockup, reviewOnly }: BoardProps & {
  stations: SetupStation[]; fingerprint: string; mockup: ReturnType<typeof buildTableMockup>;
}) {
  const [tab, setTab] = useState<Section>("Equipment");
  const [selectedId, select] = useState(stations[0]?.id);
  const [expanded, setExpanded] = useState(false);
  const reference = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const eventId = event.source_event_id ?? String(event.id);
  const { saved, status, disabled, toggle, reload } = useEquipmentProgress(eventId, event.date, fingerprint, reviewOnly);
  const shared = useEventWorkspace()?.payload;
  const names = shared && shared.event.date === event.date && (shared.event.source_event_id ?? String(shared.event.id)) === eventId
    ? shared.assignedStaffNames : null;
  const notes = [...new Set([...(event.special_instructions ?? []), ...(event.operational_notes ?? []).map(note => note.text)]
    .map(line => line.trim()).filter(Boolean))];
  const instructions = notes.filter(line => !isPrivateContractText(line.normalize("NFKC")));
  const warnings = [...new Set(plan.review)];
  if (instructions.length < notes.length) warnings.push("Ask a manager to review the other contract notes before setup.");
  const warning = warnings[0] || (plan.unplacedFood.length ? "Confirm placement for unassigned food." : "");
  const checked = status === "error" ? [] : saved?.checked ?? [];
  const saving = status === "saving";
  const error = status === "error" || status === "changed";
  const showFood = stations.some(row => row.food);
  const sauceReview = warnings.find(reason => /\b(ranch|sauce|sauces)\b/i.test(reason));
  const link = (path: string) => operationalEventHref(path, operationalEventFromPlan(event));

  function locate(id: string) {
    select(id);
    if (reference.current && panel.current && panel.current.offsetTop > reference.current.offsetTop + 40) {
      reference.current.scrollIntoView({ block: "nearest" });
    }
  }

  return <>
    {warning && <button type="button" className={styles.warning} onClick={() => {
      setExpanded(false);
      setTab("Special instructions");
      if (sauceReview && stations.some(row => row.id === "sauce-station")) select("sauce-station");
      requestAnimationFrame(() => panel.current?.scrollIntoView({ block: "nearest" }));
    }}>
      <AlertTriangle aria-hidden /><span><b>Needs review</b> {warning}</span>
      <strong>View details</strong><ChevronRight aria-hidden />
    </button>}
    <div className={styles.mainGrid} data-expanded={expanded}>
      <div ref={reference} className={styles.diagram}>
        <EventSetupDiagram plan={plan} mockup={mockup} stations={stations} selectedId={selectedId}
          onSelect={id => {
            select(id);
            if (tab === "Food placement" && !stations.find(row => row.id === id)?.food) setTab("Equipment");
          }} expanded={expanded} onExpand={() => setExpanded(!expanded)} />
      </div>
      <div className={styles.panel} ref={panel}>
        <div className={styles.tabs} role="group" aria-label="Setup sections">
          {sections.map(section => <button key={section} type="button" aria-pressed={tab === section} onClick={() => {
            setTab(section);
            if (section === "Food placement" && !stations.find(item => item.id === selectedId)?.food) {
              select(stations.find(item => item.food)?.id ?? selectedId);
            }
          }}>{section}</button>)}
        </div>
        <div className={styles.equipment} hidden={tab !== "Equipment"}>
          <div className={styles.progress}>
            <h2>Equipment checklist</h2>
            <strong aria-live="polite">{saved && !error ? `${checked.length} of ${stations.length} ready` : "Not verified"}</strong>
            <progress aria-label="Equipment ready" max={stations.length} value={checked.length} />
          </div>
          <div className={styles.equipmentRows}>
            {stations.map((row, i) => <div className={styles.row} key={row.id} data-selected={selectedId === row.id}>
              <button type="button" aria-pressed={selectedId === row.id} onClick={() => locate(row.id)}>
                <span className={styles.number}>{i + 1}</span>
                <span><b>{row.label}</b><small>{row.summary}</small></span>
              </button>
              <label><input type="checkbox" aria-label={`Mark ${row.label} ready`} disabled={disabled}
                checked={checked.includes(row.id)} onChange={e => { select(row.id); void toggle(row.id, e.target.checked); }} /></label>
            </div>)}
          </div>
        </div>
        <div className={styles.placement} hidden={tab !== "Food placement"}>
          <h2>Food placement</h2>
          <p className={styles.empty}>{event.guest_count > 0 ? `Initial service for ${event.guest_count} guests` : "Guest count needs review"}</p>
          {plan.servingLines === 2 && <p>Repeat this layout on both lines. Split the food between them.</p>}
          {stations.map((row, i) => row.food && <button type="button" key={row.id} aria-pressed={selectedId === row.id} onClick={() => locate(row.id)}>
            <span className={styles.number}>{i + 1}</span>
            <FoodPlacement row={row} sauceReview={sauceReview} />
          </button>)}
          {!showFood && <p>Food placement needs review. Confirm the contract before setting the table.</p>}
          <p className={styles.aside}><Info aria-hidden /> Keep extra prepared pans in the kitchen for refills.</p>
        </div>
        <div className={styles.notes} hidden={tab !== "Special instructions"}>
          <h2>Special instructions</h2>
          {instructions.length ? instructions.map(note => <p key={note}>{note}</p>) : !notes.length && <p className={styles.empty}>No additional contract instructions listed.</p>}
          {plan.unplacedFood.length > 0 && <section className={styles.reviewCard} aria-label="Additional food placement">
            <h3>Food needing setup review</h3>
            <ul>{plan.unplacedFood.map((item, i) => <li key={i}>{item}</li>)}</ul>
          </section>}
          {warnings.length > 0 && <section className={styles.reviewCard} aria-label="Setup review items">
            <h3>Before the team sets up</h3>
            <ul>{warnings.map(reason => <li key={reason}>{reason}</li>)}</ul>
          </section>}
          <p>Food-service standard: use two marble serving carts per serving line, side by side, with plates, napkins and forks accessible from each side.</p>
        </div>
        <div className={styles.footer}>
          {names && <span><Users aria-hidden />{names.length ? names.join(", ") : "Staff unassigned"}</span>}
          <a href={link("/checklists")}>Event checklist <ChevronRight aria-hidden /></a>
          <span role={error || status === "conflict" ? "alert" : "status"}>
            {status === "changed" ? "Setup changed. Refresh the page before continuing." :
              error ? "Could not confirm equipment progress." :
              status === "conflict" ? "Another update was saved. Review the latest checks and try again." :
              reviewOnly ? "Read-only preview" : saved?.locked ? "Read only" :
              saving ? "Saving…" : saved?.updatedAt ? "Progress saved" : saved ? "No checks yet" : "Loading progress…"}
            {status === "error" && <button type="button" onClick={() => void reload()}>Retry</button>}
            {status === "changed" && <button type="button" onClick={() => window.location.reload()}>Refresh</button>}
          </span>
        </div>
      </div>
    </div>
  </>;
}

function FoodPlacement({ row, sauceReview }: { row: SetupStation; sauceReview?: string }) {
  const item = row.items[0];
  if (item.kind === "sauces" && sauceReview) {
    return <span><b>{row.label}</b><small>{row.detail}</small><small className={styles.caution}>Confirm with the kitchen: {sauceReview}</small></span>;
  }
  const pans = item.children?.filter(child => child.kind === "pan") ?? [];
  if (!pans.length) return <span><b>{row.label}</b><small>{row.detail}</small></span>;
  return <span><b>{item.label}</b><small>{row.summary}</small>
    <span className={styles.pans}>{pans.map(pan => <span key={pan.id}>{pan.contents.join(", ") || pan.label}</span>)}</span>
  </span>;
}
