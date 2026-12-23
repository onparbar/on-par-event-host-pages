"use client";

import { useEffect, useRef, useState } from "react";
import { Delete, Plus, RefreshCw, Ticket, Utensils, X } from "lucide-react";
import {
  appetizerBarRefillAddOns,
  currency,
  entertainmentAddOns,
  entertainmentUnitPrice,
  foodUnitPrice,
  isWeekendRateEvent,
  standardFoodAddOns,
  tacoBarRefillAddOns,
  wingBarRefillAddOns,
  type EntertainmentState,
} from "@/lib/checklist-model";
import { eventFoodDeliveryState, type EventFoodDelivery } from "@/lib/gotab/delivery";
import { KITCHEN_EVENT_ADD_ON_FIELDS } from "@/lib/kitchen/addons";
import { AddOnPicture } from "./AddOnPicture";
import styles from "./AddOnQuickOrder.module.css";

export type QuickOrderInput = {
  category: "food" | "refills" | "entertainment";
  key: string;
  quantity: string;
  panSize: "" | "1/3" | "1/2";
  notes: string;
  selectedRateKey: string;
  manualPrice: string;
};

export type QuickOrderResult = "accepted" | "pending" | "error" | "uncertain";
const categories = {
  food: { label: "Food add-ons", icon: Utensils },
  refills: { label: "Bar refills", icon: RefreshCw },
  entertainment: { label: "Entertainment", icon: Ticket },
};

function menuOrder<T extends { key: string }>(items: readonly T[], keys: string[]) {
  const rank = (item: T) => keys.includes(item.key) ? keys.indexOf(item.key) : keys.length;
  return [...items].sort((a, b) => rank(a) - rank(b));
}

const foodMenu = menuOrder(standardFoodAddOns, ["chicken-tenders", "tater-kegs", "mozzarella-sticks", "wings", "fry-platters", "dessert-platter", "veggie-tray", "ranch"]);
const entertainmentMenu = menuOrder(entertainmentAddOns, ["bowling", "darts", "mini-golf", "shuffleboard", "pool-tables"]);
const refillGroups = [
  { label: "Appetizer Bar", match: /\b(?:appetizer|app)\s+bar\b/i, items: menuOrder(appetizerBarRefillAddOns, ["appetizer-refill-chicken-tenders"]) },
  { label: "Wing Bar", match: /\bwings?\s+bar\b/i, items: wingBarRefillAddOns },
  { label: "Taco Bar", match: /\btaco\s+bar\b/i, items: tacoBarRefillAddOns },
];
const pannedFoodKeys = new Set(["wings", "mozzarella-sticks", "tater-kegs", "fry-platters", "chicken-tenders"]);
const itemLabel = (item: { key: string; label: string }) => item.key === "taco-lettuce-wraps" ? "Lettuce Wraps" : item.label;
const requestTime = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "2-digit" });

export function quickOrderQuantityError(order: QuickOrderInput) {
  const quantity = Number(order.quantity);
  const entertainment = order.category === "entertainment" ? entertainmentAddOns.find((item) => item.key === order.key) : undefined;
  const hours = entertainment?.unitLabel === "hours";
  if (!order.quantity || !/^\d+(?:\.\d+)?$/.test(order.quantity) || !Number.isFinite(quantity) || quantity <= 0 || quantity > Number.MAX_SAFE_INTEGER) return "Enter a quantity greater than zero.";
  if (!hours && !Number.isSafeInteger(quantity)) return "Enter a whole-number quantity.";
  if (order.category === "entertainment") {
    if (!entertainment) return "Choose an entertainment add-on.";
    if (entertainment.kind === "manual-price" && (!/^\d+(?:\.\d{1,2})?$/.test(order.manualPrice) || Number(order.manualPrice) <= 0)) return "Enter the price per card.";
    if (entertainment.kind === "rate-select" && !entertainment.options?.some((option) => option.key === order.selectedRateKey)) return "Choose a rate.";
  } else {
    const catalog = order.category === "food" ? standardFoodAddOns : refillGroups.flatMap((group) => group.items);
    if (!catalog.some((item) => item.key === order.key)) return "Choose a food item.";
    const field = KITCHEN_EVENT_ADD_ON_FIELDS.find((item) => item.sourceKey === order.key);
    if (!field) return "Choose a food item.";
    if (quantity > field.maxSourceQuantity) return `Enter no more than ${field.maxSourceQuantity} for one order.`;
  }
  return "";
}

export function isValidQuickOrder(order: QuickOrderInput) {
  if (!order || !["food", "refills", "entertainment"].includes(order.category) ||
    typeof order.key !== "string" || typeof order.quantity !== "string" ||
    typeof order.notes !== "string" || order.notes.length > 500 ||
    typeof order.selectedRateKey !== "string" || typeof order.manualPrice !== "string" ||
    !["", "1/2", "1/3"].includes(order.panSize)) return false;
  if (order.panSize && (order.category !== "food" || !pannedFoodKeys.has(order.key) || order.key === "fry-platters" && order.panSize === "1/3")) return false;
  return quickOrderQuantityError(order) === "";
}

export function quickOrderKeypadValue(value: string, key: string, decimal: boolean) {
  if (key === "clear") return "";
  if (key === "delete") return value.slice(0, -1);
  if (key === ".") return decimal && !value.includes(".") ? `${value || "0"}.` : value;
  if (!/^\d$/.test(key)) return value;
  return value === "0" ? key : `${value}${key}`;
}

export function addQuickOrderQuantity(current: string, added: string): string | null {
  const values = [current || "0", added];
  if (values.some((value) => !/^\d+(?:\.\d+)?$/.test(value) || !Number.isFinite(Number(value)))) return null;
  const parts = values.map((value) => value.split("."));
  const scale = Math.max(...parts.map(([, decimal = ""]) => decimal.length));
  const total = parts.reduce((sum, [whole, decimal = ""]) => sum + BigInt(`${whole}${decimal.padEnd(scale, "0")}`), BigInt(0));
  if (total > BigInt(`${Number.MAX_SAFE_INTEGER}${"0".repeat(scale)}`)) return null;
  const digits = total.toString().padStart(scale + 1, "0");
  if (!scale) return digits;
  const decimal = digits.slice(-scale).replace(/0+$/, "");
  return `${digits.slice(0, -scale)}${decimal ? `.${decimal}` : ""}`;
}

export default function AddOnQuickOrder({ eventName, eventDate, disabled, isItemLocked, onSubmit, errorMessage = "", existingEntertainment = {}, getItemResult, contractFood = [], openRequests = [] }: {
  eventName: string;
  eventDate: string;
  disabled: boolean;
  isItemLocked: (key: string) => boolean;
  onSubmit: (order: QuickOrderInput) => Promise<QuickOrderResult>;
  errorMessage?: string;
  existingEntertainment?: Record<string, EntertainmentState>;
  getItemResult?: (key: string) => QuickOrderResult | null;
  contractFood?: readonly string[];
  openRequests?: readonly EventFoodDelivery[];
}) {
  const [order, setOrder] = useState<QuickOrderInput | null>(null);
  const [result, setResult] = useState<QuickOrderResult | "sending" | null>(null);
  const [validationError, setValidationError] = useState("");
  const [chosenCategory, setCategory] = useState<QuickOrderInput["category"] | null>(null);
  const [chosenBar, setBar] = useState("");
  const [confirmedRequests, setConfirmedRequests] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const submitting = useRef(false);
  const freshQuantity = useRef(true);
  useEffect(() => {
    if (order && !dialog.current?.open) dialog.current?.showModal();
    if (!order && dialog.current?.open) dialog.current.close();
  }, [order]);
  useEffect(() => {
    if (result !== "pending" || !order || !getItemResult) return;
    const current = getItemResult(order.key);
    if (current && current !== "pending") setResult(current);
  }, [result, order?.key, getItemResult]);

  const included = refillGroups.filter((group) => contractFood.some((label) => group.match.test(label)));
  const category = chosenCategory ?? (included.length ? "refills" : "food");
  const bar = refillGroups.find((group) => group.label === chosenBar) ?? included[0] ?? refillGroups[0];
  const menu = category === "entertainment" ? entertainmentMenu : category === "food" ? foodMenu : bar.items;
  const barStatus = included.includes(bar) ? "Included bar" : included.length ? "Other bar · not on contract" : "Confirm bar with contract";
  const defaultRateKey = isWeekendRateEvent(eventDate) ? "fri-sat" : "sun-thu";
  const savedRate = (key: string) => Number(existingEntertainment[key]?.quantity) > 0 ? existingEntertainment[key] : null;
  const entertainment = order?.category === "entertainment" ? entertainmentAddOns.find((item) => item.key === order.key) : undefined;
  const existingEntertainmentRate = entertainment && savedRate(entertainment.key);
  const food = order?.category === "food" ? standardFoodAddOns.find((item) => item.key === order.key) : undefined;
  const refillGroup = order?.category === "refills" ? refillGroups.find((group) => group.items.some((item) => item.key === order.key)) : undefined;
  const refill = refillGroup?.items.find((item) => item.key === order?.key);
  const item = entertainment ?? food ?? refill;
  const decimal = entertainment?.unitLabel === "hours";
  const settled = result === "accepted" || result === "pending" || result === "uncertain";
  const locked = disabled || Boolean(order && isItemLocked(order.key)) || result === "sending" || settled;
  const field = order && order.category !== "entertainment" ? KITCHEN_EVENT_ADD_ON_FIELDS.find((entry) => entry.sourceKey === order.key) : undefined;
  const unit = refill ? "refills" : entertainment?.unitLabel ?? field?.sourceUnitLabel ?? "items";
  const unitPrice = order && food ? foodUnitPrice(food, order) : order && entertainment ? entertainmentUnitPrice(entertainment, order) : null;
  const quantityError = order ? quickOrderQuantityError(order) : "";
  const repeats = order && !entertainment ? openRequests.filter((request) => request.sourceKey === `addon:${order.key}` && !["FAILED", "CANCELLED"].includes(request.status)) : [];
  const unverified = repeats.find((request) => !eventFoodDeliveryState(request).accepted);
  const repeat = unverified ?? repeats[0];
  const repeatAt = repeat ? Date.parse(repeat.requestedAt || repeat.acceptedAt || repeat.updatedAt) : NaN;
  const repeatIds = repeats.map((request) => request.requestId).sort().join(",");
  const repeatBlocked = Boolean(unverified) || Boolean(repeat && confirmedRequests !== repeatIds);

  function choose(category: QuickOrderInput["category"], key: string) {
    if (!key || disabled || isItemLocked(key)) return;
    setValidationError("");
    setResult(null);
    setConfirmedRequests("");
    freshQuantity.current = true;
    const existing = category === "entertainment" ? savedRate(key) : null;
    setOrder({ category, key, quantity: "1", panSize: "", notes: "", selectedRateKey: existing?.selectedRateKey ?? defaultRateKey, manualPrice: existing?.manualPrice ?? "" });
  }
  function update(changes: Partial<QuickOrderInput>) {
    if (locked) return;
    setOrder((current) => current ? { ...current, ...changes } : current);
    setValidationError("");
    setResult(null);
  }
  function close() {
    if (submitting.current) return;
    setOrder(null);
    setResult(null);
  }
  async function submit() {
    if (!order || locked || repeatBlocked || submitting.current) return;
    const error = quickOrderQuantityError(order);
    if (error) { setValidationError(error); return; }
    submitting.current = true;
    setResult("sending");
    try {
      setResult(await onSubmit(order));
    } catch {
      // A lost response is not evidence that an order failed. Never offer a blind retry.
      setResult("uncertain");
    } finally { submitting.current = false; }
  }

  return <section className={styles.quickOrder} aria-label="Add-ons and refills">
    <nav className={styles.categories} aria-label="Order type">
      {(Object.keys(categories) as QuickOrderInput["category"][]).map((key) => {
        const { label, icon: Icon } = categories[key];
        return <button key={key} type="button" data-kind={key} aria-pressed={category === key} onClick={() => setCategory(key)}>
          <Icon size={18} aria-hidden="true" />{label}
        </button>;
      })}
    </nav>
    <section className={styles.catalog} aria-label="Order menu" data-kind={category}>
      <div className={styles.heading}>
        <h2>{categories[category].label}</h2>
        {category === "refills" ? <select aria-label="Choose a refill bar" value={bar.label} onChange={(event) => setBar(event.target.value)}>
          {refillGroups.map((group) => <option key={group.label} value={group.label}>{group.label}</option>)}
        </select> : null}
      </div>
      <p className={styles.subtitle}>{category === "refills" ? `${barStatus} · Kitchen + KDS · No added charge` :
        category === "food" ? "Paid items · Send to kitchen + KDS" : "Save to event only · No booking or kitchen ticket"}</p>
      <div className={styles.grid}>
        {menu.map((entry) => {
          const price = "unitLabel" in entry
            ? entertainmentUnitPrice(entry, savedRate(entry.key) ?? { quantity: "", selectedRateKey: defaultRateKey, manualPrice: "" })
            : entry.fixedPrice;
          const units = "unitLabel" in entry ? entry.unitLabel : KITCHEN_EVENT_ADD_ON_FIELDS.find((field) => field.sourceKey === entry.key)?.sourceUnitLabel;
          return <button type="button" key={entry.key} className={styles.product} disabled={disabled || isItemLocked(entry.key)} onClick={() => choose(category, entry.key)}>
            <span className={styles.plus} aria-hidden="true"><Plus size={16} /></span>
            <span className={styles.pic} aria-hidden="true"><AddOnPicture itemKey={entry.key} /></span>
            <b>{itemLabel(entry)}</b>
            {category !== "refills" ? <small>{price ? `${currency(price).replace(/\.00$/, "")} / ${units?.slice(0, -1) ?? "item"}` : entry.kind === "manual-price" ? "Set card value" : "Choose rate"}</small> : null}
          </button>;
        })}
      </div>
    </section>
    <dialog className={styles.dialog} ref={dialog} aria-labelledby="quick-order-title" aria-describedby="quick-order-event" onCancel={(event) => { if (submitting.current) event.preventDefault(); else close(); }} onClose={() => { if (!submitting.current) setOrder(null); }}>
      {order && item ? <form onSubmit={(event) => { event.preventDefault(); void submit(); }}>
        <header className={styles.header}>
          <div>
            <small>{refillGroup ? `${refillGroup.label} refill` : entertainment ? "Entertainment" : "Food add-on"}</small>
            <h2 id="quick-order-title">{itemLabel(item)}</h2>
            <span id="quick-order-event">{eventName}</span>
          </div>
          <button type="button" aria-label="Close quantity keypad" disabled={result === "sending"} onClick={close}><X size={18} /></button>
        </header>
        {settled ? <div className={styles.result} role="status">
          <strong>{result === "accepted" ? entertainment ? "Add-on saved" : "GoTab accepted" : result === "pending" ? "Saved · sending to GoTab" : "Check the saved order"}</strong>
          <p>{order.quantity} × {itemLabel(item)}</p>
          <p>{result === "accepted" ? entertainment ? "Saved to this event’s add-on record. No kitchen order or entertainment reservation was sent." : "The kitchen order was accepted by GoTab." : result === "pending" ? "Delivery updates automatically. Do not submit this order again." : "Acceptance could not be confirmed. Do not submit again until the saved order has been checked."}</p>
          {result === "uncertain" && errorMessage ? <p className={styles.error} role="alert">{errorMessage}</p> : null}
          <button className={styles.submit} type="button" onClick={close}>Done</button>
        </div> : <>
          {repeat && result !== "sending" ? <div className={styles.warning} role="status">
            <b>{repeat.quantity} × {itemLabel(item)} · {eventFoodDeliveryState(repeat).label}
              {Number.isFinite(repeatAt) ? ` · ${requestTime.format(repeatAt)}` : ""}
              {repeat.requesterName ? ` · ${repeat.requesterName}` : ""}
            </b>
            {unverified ? <p>Check the open request before sending another.</p> :
              <label><input type="checkbox" checked={!repeatBlocked} disabled={locked} onChange={(event) => setConfirmedRequests(event.target.checked ? repeatIds : "")} />This is a separate request</label>}
          </div> : null}
          <label className={styles.quantity}>
            <span>Quantity ({unit})</span>
            <input autoFocus aria-label="Quantity for this order" type="text" inputMode={decimal ? "decimal" : "numeric"} autoComplete="off" disabled={locked} value={order.quantity}
              onFocus={(event) => event.currentTarget.select()}
              onChange={(event) => {
                const value = event.target.value;
                if ((decimal ? /^\d*(?:\.\d*)?$/ : /^\d*$/).test(value)) {
                  freshQuantity.current = false;
                  update({ quantity: value });
                }
              }} placeholder="0" />
          </label>
          <div className={styles.presets}>
            {["1", "2", "3", "4", "5"].map((value) => <button type="button" key={value} disabled={locked} aria-label={`Set quantity to ${value}`} aria-pressed={order.quantity === value}
              onClick={() => { freshQuantity.current = true; update({ quantity: value }); }}>{value}</button>)}
          </div>
          <div className={styles.keypad} aria-label="Quantity keypad">
            {["1", "2", "3", "4", "5", "6", "7", "8", "9", decimal ? "." : "clear", "0", "delete"].map((key) => <button type="button" key={key} disabled={locked}
              aria-label={key === "delete" ? "Delete last digit" : key === "clear" ? "Clear quantity" : key === "." ? "Decimal point" : key}
              onClick={() => {
                const base = freshQuantity.current && key !== "delete" ? "" : order.quantity;
                freshQuantity.current = false;
                update({ quantity: quickOrderKeypadValue(base, key, decimal) });
              }}>{key === "delete" ? <Delete size={18} /> : key === "clear" ? "Clear" : key}</button>)}
          </div>
          {food && pannedFoodKeys.has(food.key) ? <label className={styles.field}><span>Pan size</span><select disabled={locked} value={order.panSize} onChange={(event) => update({ panSize: event.target.value as QuickOrderInput["panSize"] })}><option value="">Automatic</option><option value="1/2">1/2 pan</option>{food.key !== "fry-platters" ? <option value="1/3">1/3 pan</option> : null}</select></label> : null}
          {entertainment?.kind === "rate-select" ? <label className={styles.field}><span>Rate</span><select disabled={locked || Boolean(existingEntertainmentRate)} value={order.selectedRateKey} onChange={(event) => update({ selectedRateKey: event.target.value })}>{entertainment.options?.map((rate) => <option key={rate.key} value={rate.key}>{rate.label}</option>)}</select>{existingEntertainmentRate ? <small>Uses the existing event rate.</small> : null}</label> : null}
          {entertainment?.kind === "manual-price" ? <label className={styles.field}><span>Price per card</span><input inputMode="decimal" type="number" min="0" step="0.01" disabled={locked || Boolean(existingEntertainmentRate)} value={order.manualPrice} placeholder="0.00" onChange={(event) => update({ manualPrice: event.target.value })} />{existingEntertainmentRate ? <small>Uses the existing price per card.</small> : null}</label> : null}
          {entertainment ? <p className={styles.warning}>Event record only. {entertainment.kind === "manual-price" ? "No cards issued." : "Check availability and reserve separately."}</p> :
            <textarea className={styles.notes} rows={1} aria-label="Optional kitchen note" maxLength={500} disabled={locked} value={order.notes} onChange={(event) => update({ notes: event.target.value })} placeholder="Optional kitchen note" />}
          <p className={styles.price}>
            {unitPrice === null ? "Kitchen + KDS" : `${currency(unitPrice)} per ${unit.slice(0, -1)}`}
            <strong>{unitPrice === null ? "No added charge" : quantityError ? "—" : currency(unitPrice * Number(order.quantity))}</strong>
          </p>
          {validationError || order.quantity && quantityError || result === "error" ? <p className={styles.error} role="alert">{validationError || quantityError || errorMessage || "This order was not confirmed. Check its saved status before trying again."}</p> : null}
          <footer className={styles.actions}>
            <button type="button" disabled={result === "sending"} onClick={close}>Cancel</button>
            <button type="submit" className={styles.submit} disabled={locked || repeatBlocked || Boolean(quantityError)}>
              {result === "sending" ? "Submitting…" : quantityError ? "Enter valid details" : entertainment
                ? `Save ${order.quantity} ${Number(order.quantity) === 1 ? unit.slice(0, -1) : unit} to event`
                : `Send ${order.quantity} × ${itemLabel(item)}${refill ? " refill" : ""} to kitchen`}
            </button>
          </footer>
        </>}
      </form> : null}
    </dialog>
  </section>;
}
