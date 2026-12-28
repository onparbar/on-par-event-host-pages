import { describe, expect, it } from "vitest";
import type { ItineraryAsset } from "@/lib/event-plans/types";
import { parseContractDocument } from "@/lib/operations/contract-document";
import { EVENT_ORDER_MENU_EXPECTED, EVENT_ORDER_MENU_HTML } from "@/lib/operations/__tests__/fixtures/event-order-menu";
import { itineraryContractDrinks, guestDrinkLines } from "../presentation";

const plan: ItineraryAsset = {
  id: 12345, name: "Example Party", date: "2026-12-10", day: "Thursday", time: "2:00 PM - 5:00 PM",
  guest_count: 150, rooms: ["VIP 1"], color: "#18332F", food: ["150 × The Full Course + Taco Bar"],
  drink_options: [], entertainment: [], verification_status: "Verified",
};
const document = parseContractDocument(EVENT_ORDER_MENU_HTML, EVENT_ORDER_MENU_EXPECTED)!;
const contract = { event: { ...document.event, guestCount: 150, time: plan.time, rooms: plan.rooms }, beverages: [], originalDocument: document };
const fallback = ["Soda included"];

describe("automatic itinerary drinks", () => {
  it.each([[], ["", " "], ["None"], ["No drink package listed on extracted BEO"], ["No drink cards"], ["Drink cards not included"]].map(drink_options => ({ drink_options })))("uses just the default without a contracted drink: $drink_options", ({ drink_options }) => {
    expect(guestDrinkLines({ ...plan, drink_options })).toEqual(fallback);
  });

  it("lists only drinks and one soda inclusion, without inventing a card or value from a package", () => {
    const drink_options = [" Food + Beverage package ", "Lemonade", "lemonade", "Iced tea", "Soft drinks included.", "Soda included"];
    expect(guestDrinkLines({ ...plan, drink_options })).toEqual(["Lemonade", "Iced tea", "Soda included"]);
    expect(guestDrinkLines({ ...plan, drink_options: ["Soft drinks included"] })).toEqual(fallback);
  });

  it("keeps beverage service and quantities when food rows follow in the same contract group", () => {
    const originalDocument = { ...document, drinkCards: [{ quantity: 100, valueCents: 2000 }], sections: [{ title: "Beverages" as const, items: [
      { quantity: "100", description: ["The Full Course | TACO BAR - Food + Beverage", "Guaranteed seating accommodations for 2 hours.", "Soft drinks included"] },
      { quantity: "3", description: ["Assorted Desserts", "A shareable assortment of eight sweet treats"] },
      { quantity: "3", description: ["Wing Platter", "Deep fried traditional wings served with celery and served with ranch"] },
      { quantity: "1", description: ["Veggie Tray", "Assorted fresh vegetables served with ranch dressing"] },
      { quantity: "4", description: ["Drink tickets"] },
      { quantity: null, description: ["Big Show private self-pour taps", "Hosted Bar", "Water station"] },
    ] }] };
    const drink_options = itineraryContractDrinks(plan, { ...contract, originalDocument });
    expect(guestDrinkLines({ ...plan, drink_options })).toEqual([
      "100 prepaid drink cards · $20 each", "4 × Drink tickets", "Big Show private self-pour taps", "Hosted Bar", "Water station", "Soda included",
    ]);
  });

  it("uses only explicit beverage rows in the exact contract ahead of older plan drinks", () => {
    const originalDocument = { ...document, drinkCards: undefined, sections: [{ title: "Beverages" as const, items: [
      { quantity: "40", description: ["Drink tickets"] }, { quantity: null, description: ["Iced tea"] },
    ] }] };
    const event = { ...plan, drink_options: ["Older selection"] };
    const current = { ...contract, originalDocument };
    expect(itineraryContractDrinks(event, current)).toEqual(["40 × Drink tickets", "Iced tea"]);
    expect(itineraryContractDrinks({ ...event, date: "2026-12-11" }, current)).toEqual(["Older selection"]);
    expect(itineraryContractDrinks({ ...event, id: 88 }, current)).toEqual(["Older selection"]);
    expect(itineraryContractDrinks({ ...event, source_event_id: "vip-12345" }, current)).toEqual(["Older selection"]);
    expect(itineraryContractDrinks(event, null)).toEqual(["Older selection"]);
  });

  it("reads the separated beverage lines on a newer event order without leaking food, notes, prices or POC", () => {
    const drink_options = itineraryContractDrinks({ ...plan, drink_options: ["Food + Beverage package"] }, contract);
    expect(guestDrinkLines({ ...plan, drink_options })).toEqual(["150 prepaid drink cards · $15 each", "Soda included"]);
  });

  it("uses the newer menu's drink group only, including its actual quantities, instead of older plan drinks", () => {
    const originalDocument = { ...document, drinkCards: undefined, sections: [{ title: "Menu selections" as const, items: [
      { quantity: null, description: ["Beverages"] },
      { quantity: "20", description: ["Lemonade"] },
      { quantity: "15", description: ["Iced tea"] },
      { quantity: null, description: ["Entertainment"] },
      { quantity: "4", description: ["Bowling lanes"] },
    ] }] };
    const event = { ...plan, drink_options: ["Old wine selection"] };
    expect(itineraryContractDrinks(event, { ...contract, originalDocument })).toEqual(["20 × Lemonade", "15 × Iced tea"]);
  });

  it("keeps a known face value without inventing a quantity or leaking billing or contact fields", () => {
    const drink_options = ["$20 Drink Cards", "Deposit 100", "Credit card ending 1234", "contact@example.test", "Tax 1.75", "Terms and conditions"];
    expect(itineraryContractDrinks({ ...plan, drink_options })).toEqual(["Prepaid drink cards · $20 each"]);
  });

  it("keeps separate card denominations and actual quantities even when they differ from the guest count", () => {
    const drink_options = itineraryContractDrinks({ ...plan, drink_options: ["12 × $20.00 Drink Cards", "1 x Prepaid Drink Card - $12.50", "Invoice $400", "Deposit $25 Drink Cards"] });
    expect(guestDrinkLines({ ...plan, drink_options })).toEqual(["12 prepaid drink cards · $20 each", "1 prepaid drink card · $12.50 each", "Soda included"]);
  });

  it("keeps a package entitlement alongside separate beverage rows and ignores an older plan amount", () => {
    const originalDocument = { ...document, sections: [{ title: "Beverages" as const, items: [{ quantity: "4", description: ["Iced tea"] }] }] };
    expect(itineraryContractDrinks({ ...plan, drink_options: ["$20 Drink Cards"] }, { ...contract, originalDocument }))
      .toEqual(["150 prepaid drink cards · $15 each", "4 × Iced tea"]);
  });

  it("uses the package quantity, not attendance, and does not restore cards removed by a later contract", () => {
    const html = EVENT_ORDER_MENU_HTML.replace('class="qty">150', 'class="qty">92');
    const originalDocument = parseContractDocument(html, EVENT_ORDER_MENU_EXPECTED)!;
    const event = { ...plan, drink_options: ["$30 Drink Cards"] };
    expect(itineraryContractDrinks(event, { ...contract, originalDocument }))
      .toEqual(["92 prepaid drink cards · $15 each", "Soft drinks included."]);
    const updated = parseContractDocument(html.replace("Includes a $15 preloaded drink card for each guest.", "No drink cards"), EVENT_ORDER_MENU_EXPECTED)!;
    expect(itineraryContractDrinks(event, { ...contract, originalDocument: updated })).toEqual(["Soft drinks included."]);
  });

  it("keeps the Back Nine count and actual denomination after re-reading a split contract row", () => {
    const html = EVENT_ORDER_MENU_HTML.replace('class="qty">150', 'class="qty">26')
      .replace("The Full Course | Taco Bar - Food + Beverage", "The Back Nine - Beverage Only")
      .replace("Includes a $15 preloaded drink card for each guest.", "Preloaded $25 RFID Card for each guest Soft drinks included");
    const originalDocument = parseContractDocument(html, EVENT_ORDER_MENU_EXPECTED)!;
    const drink_options = itineraryContractDrinks(plan, { ...contract, originalDocument });
    expect(guestDrinkLines({ ...plan, drink_options })).toEqual(["26 prepaid drink cards · $25 each", "Soda included"]);
  });

  it("does not treat a negative beverage row as a card order", () => {
    const originalDocument = { ...document, drinkCards: [], sections: [{ title: "Beverages" as const, items: [{ quantity: "1", description: ["No drink cards"] }] }] };
    expect(itineraryContractDrinks(plan, { ...contract, originalDocument })).toEqual([]);
  });

  it("does not use card details from a different event or date", () => {
    expect(itineraryContractDrinks({ ...plan, id: 99 }, contract)).toEqual([]);
    expect(itineraryContractDrinks({ ...plan, date: "2026-12-11" }, contract)).toEqual([]);
  });
});
