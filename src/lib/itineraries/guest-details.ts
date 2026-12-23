import "server-only";
import type { EventPlan } from "@/lib/event-plans/types";
import { loadStaffContract } from "@/lib/operations/staff-contract";
import { drinkCard } from "@/lib/operations/drink-cards";
import { itineraryContractDrinks } from "./presentation";

function firstName(name?: string | null) {
  if (!name) return null;
  const first = name.trim().replace(/^(?:mr|mrs|ms|miss|mx|dr)\.?\s+/i, "").split(/\s+/)[0];
  return /^\p{L}[\p{L}\p{M}'’-]{0,39}$/u.test(first) && !/^(?:tbd|tba|unknown|none|pending)$/i.test(first) ? first : null;
}

/** Read the selected party's saved contract only. Never send the contact record to the itinerary client. */
export async function loadItineraryGuestDetails(plan: EventPlan) {
  const eventId = String(plan.id);
  // A Bookings reservation's numeric alias is not a Tripleseat event ID.
  if (plan.source_event_id !== undefined && plan.source_event_id !== eventId) return { plan, contactFirstName: null };
  const contract = await loadStaffContract(eventId, plan.date, { itinerary: true }).catch(() => null);
  const document = contract?.originalDocument;
  const sameEvent = contract?.event.eventId === eventId && contract.event.date === plan.date &&
    document?.event.eventId === eventId && document.event.date === plan.date;
  const drink_options = itineraryContractDrinks(plan, contract);
  const incompleteCard = drink_options.some(line => {
    const card = drinkCard(line);
    return card && (!card.quantity || !card.valueCents);
  });
  return {
    plan: {
      ...plan,
      drink_options,
      ...(!contract || incompleteCard ? { needs_review: true } : {}),
    },
    contactFirstName: sameEvent ? firstName(document.poc?.name) : null,
  };
}
