import { describe, expect, it } from "vitest";
import type { ItineraryAsset } from "@/lib/event-plans/types";
import { parseContractDocument } from "@/lib/operations/contract-document";
import { EVENT_ORDER_MENU_EXPECTED, EVENT_ORDER_MENU_HTML } from "@/lib/operations/__tests__/fixtures/event-order-menu";
import { itineraryContractDrinks, itineraryDrinkLines } from "../presentation";

const plan: ItineraryAsset = {
  id: 12345, name: "Example Party", date: "2026-12-10", day: "Thursday", time: "2:00 PM - 5:00 PM",
  guest_count: 150, rooms: ["VIP 1"], color: "#18332F", food: ["150 × The Full Course + Taco Bar"],
  drink_options: [], entertainment: [], verification_status: "Verified",
};
const document = parseContractDocument(EVENT_ORDER_MENU_HTML, EVENT_ORDER_MENU_EXPECTED)!;
const contract = { event: { ...document.event, guestCount: 150, time: plan.time, rooms: plan.rooms }, beverages: [], originalDocument: document };
const fallback = ["Free soda and juice for all guests"];

describe("automatic itinerary drinks", () => {
  it.each([[], ["", " "], ["None"], ["No drink package listed on extracted BEO"], ["No drink cards"], ["Drink cards not included"]].map(drink_options => ({ drink_options })))("uses just the default without a contracted drink: $drink_options", ({ drink_options }) => {
    expect(itineraryDrinkLines({ ...plan, drink_options })).toEqual(fallback);
  });

  it("keeps contracted selections, not the default, without inventing a card or value from a package", () => {
    const drink_options = [" Food + Beverage package ", "Lemonade", "lemonade", "Iced tea"];
    expect(itineraryDrinkLines({ ...plan, drink_options })).toEqual(["Food + Beverage package", "Lemonade", "Iced tea"]);
    expect(itineraryDrinkLines({ ...plan, drink_options: ["Soft drinks included"] })).toEqual(["Soft drinks included"]);
  });

  it("uses only explicit beverage rows in the exact contract ahead of older plan drinks", () => {
    const originalDocument = { ...document, sections: [{ title: "Beverages" as const, items: [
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
    expect(itineraryDrinkLines({ ...plan, drink_options })).toEqual(["Food + Beverage package", "Soft drinks included."]);
  });

  it("uses the newer menu's drink group only, including its actual quantities, instead of older plan drinks", () => {
    const originalDocument = { ...document, sections: [{ title: "Menu selections" as const, items: [
      { quantity: null, description: ["Beverages"] },
      { quantity: "20", description: ["Lemonade"] },
      { quantity: "15", description: ["Iced tea"] },
      { quantity: null, description: ["Entertainment"] },
      { quantity: "4", description: ["Bowling lanes"] },
    ] }] };
    const event = { ...plan, drink_options: ["Old wine selection"] };
    expect(itineraryContractDrinks(event, { ...contract, originalDocument })).toEqual(["20 × Lemonade", "15 × Iced tea"]);
  });

  it("excludes billing and contact fields, preserving an explicitly listed drink card without the price", () => {
    const drink_options = ["$20 Drink Cards", "Deposit 100", "Credit card ending 1234", "contact@example.test", "Tax 1.75", "Terms and conditions"];
    expect(itineraryContractDrinks({ ...plan, drink_options })).toEqual(["Drink Cards"]);
  });
});
