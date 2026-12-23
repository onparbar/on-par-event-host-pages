import "server-only";
import { isValidEntertainmentDate } from "@/lib/entertainment/time";
import { getEventPlanStorage, type EventPlanStorage } from "@/lib/event-plans/storage";
import { getKitchenStorage, type KitchenStorage } from "@/lib/kitchen/storage";
import { validateOriginalContractSnapshot } from "./contract-source";
import type { StaffContractDocument } from "./contract-document";
import { drinkCard, type DrinkCard } from "./drink-cards";
import { contractEventNameForScreening, isPrivateContractText } from "./staff-contract-text";

export type StaffContract = {
  event: { eventId: string; name: string; date: string; time: string; guestCount: number | null; rooms: string[] };
  food: Array<{ name: string; quantity: number | null }>;
  foodPackages: string[];
  beverages: string[];
  drinkCards?: DrinkCard[];
  entertainment: Array<{ name: string; quantity: string | null; time: string | null; duration: string | null }>;
  sourceUpdatedAt: string | null;
  syncedAt: string | null;
  sourceLabel: "Saved Tripleseat details" | "Saved contract evidence";
  detailsOmitted: boolean;
  needsReview: boolean;
  originalDocument?: StaffContractDocument;
  originalCheckedAt?: string;
};

const SAFE_QUANTITY = /^\d+(?:\.\d+)?(?:\s+(?:guests?|people|persons?|players?|lanes?|tables?|rooms?|rounds?|holes?|sets?|hours?|minutes?|tokens?|coins?))?$/i;
const SAFE_TIME = /^(?:\d{1,2}(?::\d{2})?\s*[ap]\.?m\.?)(?:\s*[-–—]\s*\d{1,2}(?::\d{2})?\s*[ap]\.?m\.?)?$/i;
const SAFE_DURATION = /^\d+(?:\.\d+)?\s*(?:hours?|hrs?|minutes?|mins?)$/i;

function object(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function timestamp(value: unknown) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(value) || !isValidEntertainmentDate(value.slice(0, 10))) return null;
  const time = Date.parse(value);
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
}

/** Exact stored source only: opening this view never syncs a provider or saves. */
export async function loadStaffContract(eventId: string, date: string, options: { storage?: Pick<EventPlanStorage, "findById">; kitchen?: Pick<KitchenStorage, "getContractSnapshot">; itinerary?: boolean } = {}): Promise<StaffContract | null> {
  if (!/^[1-9]\d{0,15}$/.test(eventId) || !Number.isSafeInteger(Number(eventId)) || !isValidEntertainmentDate(date)) return null;
  const row = await (options.storage ?? getEventPlanStorage()).findById(eventId);
  if (!row?.active || row.eventId !== eventId || row.eventDate !== date) return null;
  const plan = object(row.plan), source = object(row.sourceSnapshot);
  if (!plan || !source || plan.id !== Number(eventId) || plan.date !== date ||
      (plan.source_event_id !== undefined && plan.source_event_id !== eventId) ||
      source.eventId !== eventId || source.localDate !== date ||
      typeof source.status !== "string" || !/^(?:definite|tentative|closed)$/i.test(source.status.trim()) ||
      (source.sourceSystem !== undefined && source.sourceSystem !== "tripleseat" && source.sourceSystem !== "contract-evidence")) return null;

  let detailsOmitted = false;
  const text = (value: unknown, limit = 200, field?: "eventName") => {
    if (typeof value !== "string" || !value.trim()) return null;
    const normalized = value.normalize("NFKC").trim();
    if (normalized.length > limit || isPrivateContractText(field === "eventName" ? contractEventNameForScreening(normalized) : normalized)) { detailsOmitted = true; return null; }
    return normalized.replace(/\s+/g, " ");
  };
  const list = (value: unknown) => Array.isArray(value) ? [...new Set(value.flatMap((item) => { const safe = text(item); return safe ? [safe] : []; }))] : [];
  const patterned = (value: unknown, pattern: RegExp) => {
    const safe = text(value, 100);
    if (!safe) return null;
    if (!pattern.test(safe)) { detailsOmitted = true; return null; }
    return safe;
  };
  const eventName = text(plan.name, 200, "eventName") ?? `Event ${eventId}`;
  const rooms = list(plan.rooms);
  const time = patterned(plan.time, SAFE_TIME) ?? "Time not confirmed";
  const guestCount = typeof plan.guest_count === "number" && Number.isSafeInteger(plan.guest_count) && plan.guest_count >= 0 ? plan.guest_count : null;
  const food = Array.isArray(source.selections) ? source.selections.flatMap((item) => {
    const selection = object(item);
    if (!selection || (selection.isFood !== true && !(typeof selection.sourceCategory === "string" && /^(?:food|appetizers?|desserts?|platters?|taco bar|wing bar)$/i.test(selection.sourceCategory.trim())))) return [];
    const name = text(selection.name);
    if (!name) return [];
    const quantity = typeof selection.quantity === "number" && Number.isFinite(selection.quantity) && selection.quantity >= 0 ? selection.quantity : null;
    return [{ name, quantity }];
  }) : [];
  const foodPackages = list(plan.food);
  const beverages = list(plan.drink_options);
  const entertainment = Array.isArray(plan.entertainment) ? plan.entertainment.flatMap((item) => {
    const activity = object(item);
    const name = activity ? text(activity.name) : null;
    return activity && name ? [{ name, quantity: patterned(activity.quantity, SAFE_QUANTITY), time: patterned(activity.time, SAFE_TIME), duration: patterned(activity.duration, SAFE_DURATION) }] : [];
  }) : [];
  const kitchen = options.kitchen ?? (!options.storage ? getKitchenStorage() : undefined);
  const savedKitchen = await kitchen?.getContractSnapshot?.(eventId, date).catch(() => null);
  const planOriginal = validateOriginalContractSnapshot(source.staffContractDocument, { eventId, date });
  let kitchenOriginal = validateOriginalContractSnapshot(savedKitchen, { eventId, date });
  // A newer source import with no document invalidates an older Kitchen copy.
  if (!planOriginal && kitchenOriginal && Date.parse(kitchenOriginal.checkedAt) < Date.parse(row.syncedAt)) kitchenOriginal = null;
  const original = [planOriginal, kitchenOriginal].filter((value) => value !== null)
    .sort((left, right) => Date.parse(right.checkedAt) - Date.parse(left.checkedAt))[0];
  // Previously saved contract views omitted all currency. Read only the matching
  // event's structured items, not notes or price fields, to recover those cards.
  function cardsFrom(items: unknown) {
    if (!Array.isArray(items)) return [];
    return items.flatMap(item => {
      const row = object(item);
      if (!row || typeof row.name !== "string") return [];
      const named = drinkCard(row.name, row.quantity, guestCount);
      const described = typeof row.description === "string" ? drinkCard(row.description, row.quantity, guestCount) : null;
      const card = named?.valueCents ? named : described ?? named;
      return card ? [card] : [];
    });
  }
  const originalDocument = original?.content ? { ...original.content } : undefined;
  if (originalDocument && !options.itinerary) delete originalDocument.drinkCards;
  let drinkCards: DrinkCard[] = [];
  if (options.itinerary && !originalDocument?.drinkCards) {
    const items = cardsFrom(source.documentItems);
    drinkCards = items.length ? items : cardsFrom(source.selections);
  }
  return {
    event: { eventId, name: eventName, date, time, guestCount, rooms },
    food, foodPackages, beverages, entertainment,
    sourceUpdatedAt: timestamp(row.sourceUpdatedAt), syncedAt: timestamp(row.syncedAt),
    sourceLabel: source.sourceSystem === "contract-evidence" ? "Saved contract evidence" : "Saved Tripleseat details",
    detailsOmitted, needsReview: detailsOmitted || plan.needs_review === true || guestCount === null || !rooms.length || time === "Time not confirmed",
    ...(drinkCards.length ? { drinkCards } : {}),
    ...(originalDocument ? { originalDocument, originalCheckedAt: original.checkedAt } : {}),
  };
}
