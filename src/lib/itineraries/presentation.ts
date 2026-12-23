import type { EventPlan, ItineraryAsset } from "@/lib/event-plans/types";
import { normalizeEntertainmentDurationHours } from "@/lib/entertainment/duration";
import type { StaffContract } from "@/lib/operations/staff-contract";
import { isPrivateContractText } from "@/lib/operations/staff-contract-text";

const NO_DRINKS = /^(?:none|n\/a|food[ -]only|(?:no|without)\s+(?:prepaid\s+)?(?:drinks?|beverages?)\b)|\b(?:not included|not listed|excluded|minimum|unverified)\b/i;
const PACKAGE_DRINK = /^(?:soft drinks (?:included|free of charge)|(?:prepaid |preloaded )?drink (?:cards?|tickets?)|beverage package)\b/i;

function drinkSelections(lines: string[]) {
  const unique = new Map<string, string>();
  for (const value of lines) {
    const label = value.normalize("NFKC").trim()
      .replace(/^\$\d+(?:\.\d{2})?\s+(?=(?:prepaid |preloaded )?drink cards?\b)/i, "")
      .replace(/^soft drinks free of charge\.?$/i, "Soft drinks included");
    if (!label || label.length > 200 || NO_DRINKS.test(label) || isPrivateContractText(label) || /\b(?:terms|conditions|signature|liability)\b/i.test(label)) continue;
    const key = label.toLowerCase().replace(/\.$/, "");
    if (!unique.has(key)) unique.set(key, label);
  }
  return [...unique.values()];
}

/** Project only drink lines from the selected event's saved, staff-safe contract. */
export function itineraryContractDrinks(plan: EventPlan, contract?: Pick<StaffContract, "event" | "beverages" | "originalDocument"> | null) {
  const matches = (event: { eventId: string; date: string }) =>
    event.eventId === String(plan.id) && event.date === plan.date && (!plan.source_event_id || plan.source_event_id === event.eventId);
  const saved = contract && matches(contract.event) ? contract : null;
  const document = saved?.originalDocument;
  const sections = document && matches(document.event) ? document.sections : [];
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
      else inclusions.push(...item.description.filter(line => PACKAGE_DRINK.test(line)));
    }
  }
  const rows = beverages.length ? beverages : grouped;
  if (!rows.length) return drinkSelections([...(saved?.beverages ?? []), ...plan.drink_options, ...inclusions]);
  return rows.flatMap(({ quantity, description }) => {
    const lines = drinkSelections(description);
    if (quantity && lines.length) lines[0] = quantity + " × " + lines[0];
    return lines;
  });
}

export function itineraryDrinkLines(event: ItineraryAsset) {
  if (event.itinerary_edit?.fields.drinkLines) return event.itinerary_edit.fields.drinkLines;
  const lines = drinkSelections(event.drink_options);
  return lines.length ? lines : ["Free soda and juice for all guests"];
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
