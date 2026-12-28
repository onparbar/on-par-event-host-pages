import type { EventPlan, ItineraryAsset } from "@/lib/event-plans/types";
import { normalizeEntertainmentDurationHours } from "@/lib/entertainment/duration";
import type { StaffContract } from "@/lib/operations/staff-contract";
import { drinkCard, drinkCardLabel, type DrinkCard } from "@/lib/operations/drink-cards";
import { isPrivateContractText } from "@/lib/operations/staff-contract-text";

const NO_DRINKS = /^(?:none|n\/a|food[ -]only|(?:no|without)\s+(?:prepaid\s+)?(?:drinks?|beverages?)\b)|\b(?:not included|not listed|excluded|minimum|unverified)\b/i;
const PACKAGE_DRINK = /^(?:soft drinks (?:included|free of charge)|(?:prepaid |preloaded )?drink (?:cards?|tickets?)|beverage package)\b/i;
const DRINK_SERVICE = /\b(?:(?:drink|beverage) (?:cards?|tickets?|tokens?|vouchers?|packages?)|(?:open|hosted|cash) bar|bar (?:tab|package)|self[- ]pour)\b/i;
const BEVERAGE = /\b(?:water|lemonade|tea|coffee|juice|punch|beers?|wines?|champagne|seltzers?|cocktails?|mocktails?|spirits?|cider|mimosas?|margaritas?|sangria)\b/i;
const SODA_INCLUSION = /^(?:[\d,.]+ × )?(?:(?:soda|soft drinks?)(?: included| free of charge)?|free soda and juice for all guests)\.?$/i;

function drinkSelections(lines: string[], cards: DrinkCard[] = []) {
  const unique = new Map<string, string>();
  const listed: DrinkCard[] = [];
  for (const value of lines) {
    const label = value.normalize("NFKC").trim()
      .replace(/^soft drinks free of charge\.?$/i, "Soft drinks included");
    const card = drinkCard(label);
    if (card) { listed.push(card); continue; }
    if (!label || label.length > 200 || NO_DRINKS.test(label.replace(/^[\d,.]+ × /, "")) || isPrivateContractText(label) || /\b(?:terms|conditions|signature|liability)\b/i.test(label)) continue;
    const key = label.toLowerCase().replace(/\.$/, "");
    if (!unique.has(key)) unique.set(key, label);
  }
  // A saved package and its short drink label often describe the same cards.
  // Fill a missing detail only for a single, compatible pair of records.
  let selected = cards.length ? cards : listed;
  if (cards.length === 1 && listed.length === 1) {
    const [source] = cards, [label] = listed;
    if ((!source.quantity || !label.quantity || source.quantity === label.quantity) &&
        (!source.valueCents || !label.valueCents || source.valueCents === label.valueCents)) {
      selected = [{ quantity: source.quantity ?? label.quantity, valueCents: source.valueCents ?? label.valueCents }];
    }
  }
  return [...new Set(selected.map(drinkCardLabel)), ...unique.values()];
}

/** Project only drink lines from the selected event's saved, staff-safe contract. */
export function itineraryContractDrinks(plan: EventPlan, contract?: Pick<StaffContract, "event" | "beverages" | "originalDocument" | "drinkCards"> | null) {
  const matches = (event: { eventId: string; date: string }) =>
    event.eventId === String(plan.id) && event.date === plan.date && (!plan.source_event_id || plan.source_event_id === event.eventId);
  const saved = contract && matches(contract.event) ? contract : null;
  const document = saved?.originalDocument && matches(saved.originalDocument.event) ? saved.originalDocument : null;
  const sections = document?.sections ?? [];
  // Older contracts use a Beverages section; newer event orders group the
  // individual drink rows under a heading in one shared menu table.
  const beverages = sections.find(section => section.title === "Beverages")?.items ?? [];
  const grouped: typeof beverages = [];
  const inclusions: string[] = [];
  for (const section of sections) {
    if (section.title !== "Menu selections" && section.title !== "Food") continue;
    let beverageGroup = false;
    for (const item of section.items) {
      if (section.title === "Menu selections" && item.quantity === null) {
        beverageGroup = /^(?:drinks?|beverages?):?$/i.test(item.description[0]);
      }
      if (beverageGroup && item.quantity !== null) grouped.push(item);
      else for (const line of item.description) {
        const card = drinkCard(line, item.quantity);
        if (card) inclusions.push(drinkCardLabel(card));
        else if (PACKAGE_DRINK.test(line)) inclusions.push(line);
      }
    }
  }
  const rows = beverages.length ? beverages : grouped;
  // An empty current document list supersedes old plan cards. Legacy snapshots
  // have no card field at all and can use the saved structured selection.
  const cards = document?.drinkCards ?? saved?.drinkCards;
  if (!rows.length) {
    const fallback = [...(saved?.beverages ?? []), ...plan.drink_options];
    return drinkSelections([...fallback.filter(line => !document?.drinkCards || !drinkCard(line)), ...inclusions], cards);
  }
  const lines = rows.flatMap(({ quantity, description }) => description.map((line, index) =>
    quantity && index === 0 ? quantity + " × " + line : line));
  return drinkSelections([...lines, ...inclusions.filter(line => drinkCard(line))], cards);
}

// Beverage groups can also contain the full food package and its descriptions.
function isDrinkItem(line: string) {
  if (SODA_INCLUSION.test(line) || /\b(?:food|platter|tray|seating)\b/i.test(line)) return false;
  return DRINK_SERVICE.test(line) || BEVERAGE.test(line);
}

export function guestDrinkLines(event: ItineraryAsset) {
  const edited = event.itinerary_edit?.fields.drinkLines;
  if (edited?.length === 0) return [];
  const lines = edited ?? drinkSelections(event.drink_options);
  return [...lines.filter(isDrinkItem), "Soda included"];
}

// Keep saved text editable verbatim and don't pin the standard soda line to contract selections.
export function itineraryDrinkLines(event: ItineraryAsset) {
  const edited = event.itinerary_edit?.fields.drinkLines;
  if (edited) return edited;
  const drinks = drinkSelections(event.drink_options).filter(isDrinkItem);
  return drinks.length ? drinks : ["Soda included"];
}

export function itineraryEntertainmentGroups(event: Pick<EventPlan, "entertainment">) {
  if (!event.entertainment.length) {
    return [{ title: "No reserved entertainment", detail: "No entertainment reservation is listed for this event." }];
  }
  return event.entertainment.map((item) => {
    const details = [item.quantity];
    if (!/mini\s+golf/i.test(item.name)) {
      if (item.time && !/time not listed|untimed/i.test(item.time)) {
        details.push(item.time.replace(/\s*-\s*/g, " – ").replace(/\s+/g, " "));
      } else if (/untimed/i.test(item.time)) {
        details.push("Untimed");
      } else if (/time not listed/i.test(item.time)) {
        details.push("Time not listed on BEO");
      }
      if (item.duration) details.push(normalizeEntertainmentDurationHours(item.duration));
    }
    return { title: item.name, detail: details.filter(Boolean).join(" · ") };
  });
}

export function changedItinerarySections(previous: NonNullable<ItineraryAsset["revision"]>, current: NonNullable<ItineraryAsset["revision"]>) {
  const labels = { event: "Event details", food: "Food / drinks", entertainment: "Entertainment", seating: "Seating / approval", notes: "Instructions / review items" };
  const changed = (Object.keys(labels) as Array<keyof typeof labels>)
    .filter((key) => previous.sections[key] !== current.sections[key])
    .map((key) => labels[key]);
  if (!changed.length && previous.fingerprint !== current.fingerprint) changed.push("Source revision / calculation rules");
  return changed;
}
