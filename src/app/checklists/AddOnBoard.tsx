"use client";

import { useState, type ReactNode } from "react";
import { Check, CircleCheck, ClipboardCheck } from "lucide-react";
import { FoodRequestsDisclosure, useEventWorkspace, workspaceClock } from "@/app/_components/EventWorkspace";
import { currency, type EventChecklistState } from "@/lib/checklist-model";
import { eventFoodDeliveryState, type EventFoodDelivery } from "@/lib/gotab/delivery";
import { workspaceAssignedStaff, type WorkspacePayload } from "@/lib/operations/workspace";
import type { addOnRequests } from "./addOnRequests";
import AddOnCharges, { additionalCharges } from "./AddOnCharges";
import styles from "./AddOnBoard.module.css";

function requestLabel(row: EventFoodDelivery) {
  switch (row.sourceType) {
    case "REFILL":
      if (row.sourceKey.startsWith("addon:taco-")) return "Taco Bar refill";
      if (row.sourceKey.startsWith("addon:appetizer-refill-")) return "Appetizer Bar refill";
      if (row.sourceKey.startsWith("addon:wing-refill-")) return "Wing Bar refill";
      return "Bar refill";
    case "VIP_ADDON": return row.sourceKey.startsWith("addon:") ? "Food add-on" : "Original VIP food";
    case "TRIPLESEAT_CONTRACT": return "Original event food";
    case "EVENT_HOST_ADDON": return "Food add-on";
    case "CORRECTION": return "Correction";
    case "CANCELLATION": return "Cancellation";
    default: return "Check request type";
  }
}

export default function AddOnBoard({ eventName, food, payload, requests, error, checklist, children }: {
  eventName: string;
  food: readonly string[];
  payload: WorkspacePayload | null;
  requests: ReturnType<typeof addOnRequests>;
  error: string;
  checklist: EventChecklistState;
  children: ReactNode;
}) {
  const workspace = useEventWorkspace();
  const [expanded, setExpanded] = useState(false);
  const { original, open, closed, deliveries } = requests;
  const charges = additionalCharges(checklist, deliveries ?? []);
  const canFulfill = !error && deliveries !== null && workspace?.state === "saved" &&
    payload && workspaceAssignedStaff(payload) && !payload.cancelled && payload.record?.status !== "submitted";
  const remaining = Math.max(0, 4 - open.length);
  const recent = expanded ? closed : closed.slice(0, remaining);
  function request(row: EventFoodDelivery) {
    const fulfilled = payload?.record?.taskEvidence?.[`workspace:request:${row.requestId}:fulfilled`];
    const result = eventFoodDeliveryState(row);
    const charge = charges.food.find((item) => item.id === row.requestId);
    return <article className={styles.entry} key={row.requestId}>
      <div className={styles.row}>
        <span className={styles.kind} data-refill={row.sourceType === "REFILL"}>{requestLabel(row)}</span>
        <small>{row.requesterName || "Requester not recorded"}{row.requestedAt && " · " + workspaceClock(row.requestedAt)}</small>
      </div>
      <div className={styles.row}>
        <strong>{row.quantity} × {row.foodName}</strong>
        {charge && !error && <b>{currency(charge.price * charge.quantity)}</b>}
      </div>
      {row.notes && <p>{row.notes}</p>}
      <div className={styles.row}>
        <span className={styles.badge} data-tone={fulfilled ? "fulfilled" : result.tone}>
          {fulfilled ? <CircleCheck /> : result.accepted && <Check />}{fulfilled ? "Fulfilled" : result.label}
        </span>
        {!fulfilled && result.accepted && <button type="button" disabled={!canFulfill}
          onClick={() => void workspace?.act({ action: "FULFILL_REQUEST", requestId: row.requestId })}>
          Mark fulfilled
        </button>}
      </div>
      {fulfilled && <small>Fulfilled by {fulfilled.employeeName} · {workspaceClock(fulfilled.completedAt, true)}</small>}
      {row.error && <p role="alert">{row.error}</p>}
      <details>
        <summary>Ticket details</summary>
        {row.panSize && <small>{row.panSize}</small>}
        <small>{row.requestedAt ? workspaceClock(row.requestedAt, true) : "Request time not recorded"}</small>
        {row.orderReference && <small>Order: {row.orderReference}</small>}
      </details>
    </article>;
  }

  return <div className={styles.board}>
    <div className={styles.columns}>
      <div className={styles.catalog}>
        {children}
        <FoodRequestsDisclosure foodCount={food.length} foodLabels={food} deliveries={deliveries && original} error={error}>
          <p>Included food is not reordered here. VIP booked food awaits customer arrival confirmation.</p>
          {original.map(request)}
        </FoodRequestsDisclosure>
      </div>
      <section className={styles.tracker} aria-label="Request tracker">
        <div className={styles.row}>
          <h2>Request tracker</h2>
          {deliveries && !error && <span className={styles.badge}>{open.length} open</span>}
        </div>
        {error ? <p role="alert">{error}</p> : !deliveries && <p role="status">Loading saved requests…</p>}
        {open.map(request)}
        {charges.entertainment.map((item) => <article className={styles.entry} key={item.id}>
          <span className={styles.kind} data-entertainment>Entertainment</span>
          <strong>{item.label} · {item.quantity} {item.quantity === 1 ? item.unit.replace(/s$/, "") : item.unit}</strong>
          <div className={styles.row}>
            <span className={styles.badge} data-entertainment><ClipboardCheck />Saved to event</span>
            <b>{currency(item.price * item.quantity)}</b>
          </div>
          <small>Not a reservation</small>
        </article>)}
        {recent.map(request)}
        {deliveries && !error && !open.length && !closed.length && !charges.entertainment.length &&
          <p>No add-ons or refills yet.</p>}
        {closed.length > remaining && <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {expanded ? "Show less" : `Show ${closed.length - remaining} more`}
        </button>}
      </section>
    </div>
    <AddOnCharges eventName={eventName} charges={charges} historyLoaded={deliveries !== null} historyError={error} />
  </div>;
}
