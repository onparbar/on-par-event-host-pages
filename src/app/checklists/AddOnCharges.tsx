"use client";

import { useRef } from "react";
import { ArrowRight, ReceiptText, X } from "lucide-react";
import {
  currency, entertainmentAddOns, entertainmentUnitPrice, foodUnitPrice, numeric,
  standardFoodAddOns, type EventChecklistState,
} from "@/lib/checklist-model";
import { eventFoodDeliveryState, type EventFoodDelivery } from "@/lib/gotab/delivery";
import { KITCHEN_EVENT_ADD_ON_FIELDS } from "@/lib/kitchen/addons";
import styles from "./AddOnCharges.module.css";

type Checklist = Pick<EventChecklistState, "food" | "entertainment">;
type Charge = { id: string; label: string; quantity: number; unit: string; price: number; time?: string };
const clock = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "2-digit" });
const cents = (line: Charge) => Math.round(line.quantity * Math.round(line.price * 100));
const subtotal = (lines: Charge[]) => lines.reduce((sum, line) => sum + cents(line), 0);

export function additionalCharges(checklist: Checklist, deliveries: readonly EventFoodDelivery[]) {
  // Food state only holds the latest quantity. A request can produce multiple
  // tickets, but each accepted request contributes its original quantity once.
  const requests = new Map<string, EventFoodDelivery>();
  for (const row of deliveries) {
    const previous = requests.get(row.requestId);
    if (!previous || row.updatedAt >= previous.updatedAt) requests.set(row.requestId, row);
  }
  const food: Charge[] = [];
  const entertainment: Charge[] = [];
  let incomplete = false;
  for (const row of requests.values()) {
    if (!row.sourceKey.startsWith("addon:") || row.status === "CANCELLED" || row.status === "DRY_RUN") continue;
    if (row.sourceType && row.sourceType !== "EVENT_HOST_ADDON" && row.sourceType !== "VIP_ADDON") continue;
    const item = standardFoodAddOns.find((option) => row.sourceKey === "addon:" + option.key);
    const field = KITCHEN_EVENT_ADD_ON_FIELDS.find((option) => option.sourceKey === item?.key);
    if (!item || !field || !row.requestId || !row.sourceType || row.error || !eventFoodDeliveryState(row).accepted ||
        !Number.isSafeInteger(row.quantity) || row.quantity <= 0) {
      incomplete = true;
      continue;
    }
    const price = foodUnitPrice(item, checklist.food[item.key] ?? { quantity: "", manualPrice: "" });
    const timestamp = Date.parse(row.requestedAt || row.acceptedAt || "");
    food.push({ id: row.requestId, label: item.label, quantity: row.quantity, price, unit: field.sourceUnitLabel,
      time: Number.isFinite(timestamp) ? clock.format(timestamp) : undefined });
  }
  if (standardFoodAddOns.some((item) => numeric(checklist.food[item.key]?.quantity) > 0 &&
    !deliveries.some((row) => row.sourceKey === "addon:" + item.key))) incomplete = true;

  // Entertainment quantities are cumulative and use the saved event rate.
  for (const item of entertainmentAddOns) {
    const state = checklist.entertainment[item.key];
    if (!state?.quantity || Number(state.quantity) === 0) continue;
    const quantity = numeric(state.quantity);
    const price = entertainmentUnitPrice(item, state);
    if (price <= 0 || quantity <= 0 || (item.unitLabel !== "hours" && !Number.isSafeInteger(quantity))) {
      incomplete = true;
      continue;
    }
    entertainment.push({ id: item.key, label: item.label, quantity, price, unit: item.unitLabel });
  }
  const foodCents = subtotal(food);
  const entertainmentCents = subtotal(entertainment);
  return { food, entertainment, foodCents, entertainmentCents, totalCents: foodCents + entertainmentCents, incomplete };
}

function ChargeLines({ title, lines }: { title: string; lines: Charge[] }) {
  return <section>
    <h3>{title}</h3>
    {lines.length === 0 && <small>No confirmed charges</small>}
    {lines.map((line) => <div className={styles.line} key={line.id}>
      <span>{line.quantity} × {line.label}
        <small>{line.time && line.time + " · "}{currency(line.price)} per {line.unit.replace(/s$/, "")}</small>
      </span>
      <strong>{currency(cents(line) / 100)}</strong>
    </div>)}
  </section>;
}

export default function AddOnCharges({ eventName, charges, historyLoaded, historyError }: {
  eventName: string;
  charges: ReturnType<typeof additionalCharges>;
  historyLoaded: boolean;
  historyError?: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const available = historyLoaded && !historyError;
  const notice = historyError ? "Food history unavailable. Total not verified." : !available ? "Loading food history…"
    : charges.incomplete ? "Unverified items excluded. Review requests." : "";
  const total = available ? currency(charges.totalCents / 100) : "—";
  const close = () => dialog.current?.close();
  return <section className={styles.footer} aria-label="Additional charges">
    <div className={styles.heading}>
      <span className={styles.icon}><ReceiptText size={20} aria-hidden /></span>
      <div><strong>Additional charges</strong><small>Refills excluded</small>
        {notice && <small className={styles.warning} role="status">{notice}</small>}
      </div>
    </div>
    <span className={styles.amount}>Food<strong>{available ? currency(charges.foodCents / 100) : "—"}</strong></span>
    <span className={styles.amount}>Entertainment<strong>{currency(charges.entertainmentCents / 100)}</strong></span>
    <strong className={styles.total} aria-live="polite">{total}</strong>
    <button type="button" className={styles.action} onClick={() => dialog.current?.showModal()} aria-haspopup="dialog">
      View charges <ArrowRight size={16} aria-hidden />
    </button>
    <dialog ref={dialog} className={styles.dialog} aria-label="Additional charges">
      <button type="button" className={styles.close} onClick={close} aria-label="Close charges"><X size={18} aria-hidden /></button>
      <small>{eventName}</small>
      <h2>Additional charges</h2>
      <small>Estimate only · No payments taken</small>
      {notice && <p className={styles.warning}>{notice}</p>}
      {available && <ChargeLines title="Food add-ons" lines={charges.food} />}
      <ChargeLines title="Entertainment" lines={charges.entertainment} />
      <div className={styles.line}>Original food &amp; refills<strong>{currency(0)}</strong></div>
      <div className={styles.line}><strong>Total added</strong><strong>{total}</strong></div>
      <button type="button" className={styles.action} onClick={close}>Done</button>
    </dialog>
  </section>;
}
