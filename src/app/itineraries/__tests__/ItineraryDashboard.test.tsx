import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { ItineraryAsset } from "@/lib/event-plans/types";
import { operationalEventFromPlan } from "@/lib/operations/event-context";
import { applyItineraryEdit } from "@/lib/itineraries/edits";
import { itinerarySchedule } from "@/lib/itineraries/schedule";
import ItinerariesClient, { ItineraryDashboard } from "../ItinerariesClient";

const event: ItineraryAsset = { id: 123, name: "Training event", date: "2026-10-21", day: "Wednesday", time: "6:00 PM - 8:00 PM", guest_count: 20, rooms: ["VIP 1"], color: "#297025", food: ["Dessert Platter: 1"], drink_options: [], entertainment: [], verification_status: "Needs review" };
const anotherEvent: ItineraryAsset = { ...event, id: 124, name: "Another training event", date: "2026-10-22" };
const context = vi.hoisted(() => ({ requestedEventId: "123" as string | null, preferredEventId: "123", ready: true }));

vi.mock("next/navigation", () => ({ usePathname: () => "/itineraries", useSearchParams: () => new URLSearchParams(), useRouter: () => ({}) }));
vi.mock("@/app/_components/EventContext", () => ({
  useEventContext: () => ({ ...context, selectedEvent: context.ready ? operationalEventFromPlan(context.preferredEventId === "123" ? event : anotherEvent) : null, staffName: "Training staff", eventHref: (path: string) => path }),
  EventSelectionBridge: () => null,
}));
vi.mock("@/app/_components/EventWorkspace", () => ({
  useEventWorkspace: () => null,
  EventWorkspaceTimeline: () => createElement("section", { "aria-label": "Event operating itinerary" }, "Event operating timeline"),
  EventWorkspaceReminders: () => createElement("section", { "aria-label": "Event reminders" }),
}));

it("shows the contract greeting, count and drinks on screen and guest copy, retaining staff reminders", () => {
  const html = renderToStaticMarkup(createElement(ItinerariesClient, { items: [event, anotherEvent], selectedItinerary: { ...event, drink_options: ["Lemonade", "Iced tea"] }, contactFirstName: "Taylor" }));
  expect(html.match(/Welcome, Taylor!/g)).toHaveLength(2);
  expect(html.match(/Lemonade/g)).toHaveLength(2);
  expect(html.match(/Iced tea/g)).toHaveLength(2);
  expect(html.match(/<li>Soda included<\/li>/g)).toHaveLength(2);
  expect(html).not.toContain("Free soda");
  expect(html).toContain("20 guests");
  expect(html).toContain("Dessert Platter: 1");
  expect(html).toContain(anotherEvent.name);
  expect(html).toContain("Print preview");
  expect(html).toContain("Manager review needed");
  expect(html).not.toContain("Not for distribution");
  expect(html).toContain('aria-label="Event timeline"');
  expect(html).toContain('aria-label="Event reminders"');
  expect(html).not.toContain('aria-label="Event operating itinerary"');
});

it("shows the card count and face value in both the staff view and guest printout", () => {
  const selectedItinerary = { ...event, drink_options: ["12 × $25 Drink Cards", "Invoice $300"] };
  const html = renderToStaticMarkup(createElement(ItinerariesClient, { items: [event], selectedItinerary }));
  expect(html).toContain("12 prepaid drink cards · $25 each");
  expect(html).toContain('<li class="trip-drink-card">12 prepaid drink cards<strong>$25 each</strong></li>');
  expect(html).not.toMatch(/Invoice|\$300|Free soda/);
});

it("keeps food in Food and prints only the cards and soda in Drinks on both copies", () => {
  const food = ["100 × The Full Course | TACO BAR - Food + Beverage", "3 × Assorted Desserts", "3 × Wing Platter", "1 × Veggie Tray"];
  const drink_options = ["100 prepaid drink cards · $20 each", ...food, "Guaranteed seating accommodations for 2 hours.",
    "Soft drinks included", "Deep fried traditional wings served with celery and served with ranch", "Assorted fresh vegetables served with ranch dressing"];
  const selectedItinerary = { ...event, food, drink_options };
  const html = renderToStaticMarkup(createElement(ItinerariesClient, { items: [event], selectedItinerary }));
  expect(html).toContain("<ul><li>100 prepaid drink cards · $20 each</li><li>Soda included</li></ul>");
  expect(html).toContain('<h3>Drinks</h3><ul><li class="trip-drink-card">100 prepaid drink cards<strong>$20 each</strong></li><li>Soda included</li></ul>');
  for (const item of food) expect(html.split(item)).toHaveLength(3);
  expect(html).not.toMatch(/Guaranteed seating|Soft drinks included|served with/);
});

it("keeps each saved card quantity with its own value and never guesses a missing value", () => {
  const drinkLines = ["1 prepaid drink card · $12.50 each", "8 prepaid drink cards · $20 each", "2 prepaid drink cards", "Iced tea", "Soft drinks included", "1 × Veggie Tray"];
  const edited = { ...event, itinerary_edit: { updatedAt: "2026-10-21T15:00:00Z", sourceUpdatedAt: null, fields: { drinkLines } } };
  const html = renderToStaticMarkup(createElement(ItineraryDashboard, { event: edited }));
  expect(html).toContain("1 prepaid drink card<strong>$12.50 each</strong>");
  expect(html).toContain("8 prepaid drink cards<strong>$20 each</strong>");
  expect(html).toContain('<li class="trip-drink-card">2 prepaid drink cards</li>');
  expect(html).toContain("<li>Iced tea</li><li>Soda included</li>");
  expect(html).not.toMatch(/Soft drinks included|Veggie Tray/);
});

it("pairs one full-height 4 × 11 feedback card with the guest itinerary even before opening preview", () => {
  const html = renderToStaticMarkup(createElement(ItinerariesClient, { items: [event], selectedItinerary: event }));
  const copy = html.slice(html.indexOf('class="trip-copy"'));
  expect(copy).toContain('data-preview="false"');
  expect(copy).toMatch(/<article[^>]*aria-label="Guest print preview".*<\/article><img [^>]*class="trip-feedback"/s);
  expect(copy.match(/src="\/itinerary-assets\/on-par-feedback-card.png"/g)).toHaveLength(1);
  expect(copy).toContain('width="1200" height="3300"');
  expect(copy).toContain("1–5 rating, BWA, comments and a Google review QR code");
});

it("makes an incomplete VIP source visible with or without an open itinerary", () => {
  const sourceWarning = "VIP bookings could not be refreshed.";
  for (const selectedItinerary of [event, null]) {
    const html = renderToStaticMarkup(createElement(ItinerariesClient, { items: [event], selectedItinerary, sourceWarning }));
    expect(html).toContain(`role="status">${sourceWarning}</p>`);
    expect(html).toContain(event.name);
  }
});

it("shows a loading state for a remembered event until its own details load, with no wrong-event print control", () => {
  context.requestedEventId = null;
  context.preferredEventId = "124";
  try {
    const html = renderToStaticMarkup(createElement(ItinerariesClient, { items: [event, anotherEvent], selectedItinerary: event }));
    expect(html).toContain("Loading your selected itinerary…");
    expect(html).toContain(anotherEvent.name);
    expect(html).not.toContain("Guest print preview");
    expect(html).not.toContain("Print preview");
  } finally {
    context.requestedEventId = "123";
    context.preferredEventId = "123";
  }
});

it("renders the explicit loaded itinerary before browser session preferences resolve", () => {
  context.ready = false;
  try {
    const html = renderToStaticMarkup(createElement(ItinerariesClient, { items: [event, anotherEvent], selectedItinerary: event }));
    expect(html).toContain("Welcome!");
    expect(html).toContain("Print preview");
    expect(html).not.toContain("Loading your selected itinerary…");
  } finally {
    context.ready = true;
  }
});

describe("printable itinerary card", () => {
  it.each([
    ["5 lanes · Bowling Lanes 1–5", "Lanes 1–5"],
    ["2 lanes · Bowling Lanes 5–6", "Lanes 5–6"],
    ["3 lanes · Bowling Lanes 5–6", "3 lanes · Bowling Lanes 5–6"],
    ["2 lanes · Bowling Lanes 1, 4", "2 lanes · Bowling Lanes 1, 4"],
  ])("keeps the exact assigned lanes for %s", (quantity, printed) => {
    const entertainment = [{ name: "Duckpin Bowling", quantity, time: "6:00 PM - 7:00 PM", duration: "1 hour" }];
    const html = renderToStaticMarkup(createElement(ItineraryDashboard, { event: { ...event, entertainment } }));
    expect(html).toContain(`Duckpin Bowling<span> · ${printed}</span>`);
  });

  it("uses only the exact default without a beverage selection and leaves staff notes out", () => {
    const html = renderToStaticMarkup(createElement(ItineraryDashboard, { event: { ...event, special_instructions: ["Internal note"] } }));
    expect(html).toContain("<h3>Drinks</h3><ul><li>Soda included</li></ul>");
    expect(html).toContain("Welcome!");
    expect(html).toContain("20 guests");
    expect(html).not.toContain("Internal note");
  });

  it("groups simultaneous starts, skips redundant room entries, and orders midnight correctly", () => {
    const evening = { ...event, time: "10:00 PM - 1:00 AM", entertainment: [
      { name: "VIP 1", quantity: "1 room", time: "10:00 PM - 1:00 AM", duration: "3 hours" },
      { name: "Duckpin Bowling", quantity: "Bowling Lanes 1–5", time: "10:00 PM - 12:00 AM", duration: "2 hours" },
      { name: "Mini Golf", quantity: "20 guests", time: "10:00 PM - 11:00 PM", duration: "" },
      { name: "Darts", quantity: "2 lanes", time: "Time not listed on BEO", duration: "1 hour" },
    ] };
    const { moments, untimed } = itinerarySchedule(evening);
    expect(moments.map(item => item.time)).toEqual(["10:00 PM", "12:00 AM", "1:00 AM"]);
    expect(moments[0].lines.map(item => item.label)).toEqual(["Event begins", "Duckpin Bowling"]);
    expect(untimed.map(item => item.label)).toEqual(["Mini Golf", "Darts"]);
    const html = renderToStaticMarkup(createElement(ItineraryDashboard, { event: evening }));
    expect(html.match(/>10:00 PM<\/time>/g)).toHaveLength(1);
    expect(html).toContain("Duckpin Bowling");
    expect(html).toContain("Lanes 1–5");
    expect(html).not.toContain("Bowling Lanes 1–5");
    expect(html).toContain("10:00 PM – 1:00 AM");
    expect(html).toContain("Darts");
    expect(html).toContain("Time not listed");
    expect(html).not.toContain("BEO");
  });

  it("prints the saved Mini Golf quantity override without timing or changing the source", () => {
    const source = { ...event, entertainment: [{ name: "Mini Golf", quantity: "20 contract guests", time: "4 PM", duration: "2 hours" }] };
    const current = applyItineraryEdit(source, { updatedAt: "2026-10-21T15:00:00Z", sourceUpdatedAt: null, fields: {}, miniGolfQuantityOverrides: [{ index: 0, name: "Mini Golf", quantity: "35 itinerary guests" }], miniGolfSourceSignature: JSON.stringify([{ name: "Mini Golf", quantity: "20 contract guests" }]) });
    const html = renderToStaticMarkup(createElement(ItineraryDashboard, { event: current }));
    expect(html).toContain("Mini Golf");
    expect(html).toContain("35 itinerary guests");
    expect(html).not.toContain("20 contract guests");
    expect(html).not.toContain("4 PM");
    expect(html).not.toContain("2 hours");
    expect(source.entertainment[0].quantity).toBe("20 contract guests");
    const reset = renderToStaticMarkup(createElement(ItineraryDashboard, { event: source }));
    expect(reset).toContain("20 contract guests");
    expect(reset).not.toContain("35 itinerary guests");
  });

  it("places saved Admin instructions in the printable card, retaining source-only notes separately", () => {
    const html = renderToStaticMarkup(createElement(ItineraryDashboard, { event: { ...event, special_instructions: ["Source-only instruction"], itinerary_edit: { updatedAt: "2026-10-21T15:00:00Z", sourceUpdatedAt: null, fields: { special_instructions: ["Food ready at 5:45 PM", "Meet guests in VIP 1"] } } } }));
    expect(html).toContain("itinerary-admin-instructions");
    expect(html).toContain("Event Instructions");
    expect(html).toContain("Food ready at 5:45 PM");
    expect(html).toContain("Meet guests in VIP 1");
    expect(html).not.toContain("Source-only instruction");
    expect(html).not.toContain("REVIEW COPY — NOT READY FOR STAFF");
  });

  it("does not add an empty instructions section to existing itineraries", () => {
    expect(renderToStaticMarkup(createElement(ItineraryDashboard, { event }))).not.toContain("itinerary-admin-instructions");
  });

  it("leaves the revision stamp in staff details and off both versions of the guest card", () => {
    const revision: NonNullable<ItineraryAsset["revision"]> = { fingerprint: "training-fingerprint", label: "IT-TRAINING", generatedAt: "2026-10-21T15:00:00Z", sourceUpdatedAt: null, lastSourceSyncAt: null, lastEntertainmentSyncAt: null, floorPlanVersion: 4, floorPlanStatus: "Draft", ready: false, reasons: ["Source needs review"], sections: { event: "event", food: "food", entertainment: "entertainment", seating: "seating", notes: "notes" }, savedPdfStatus: "none" };
    for (const ready of [false, true]) {
      const selectedItinerary = { ...event, revision: { ...revision, ready } };
      const html = renderToStaticMarkup(createElement(ItineraryDashboard, { event: selectedItinerary }));
      expect(html).not.toMatch(/<footer|IT-TRAINING|Review copy|Not for distribution|Manager review needed|Source needs review/);
      expect(html).toContain("/brand/on-par-logo-white-transparent.png");
      const staff = renderToStaticMarkup(createElement(ItinerariesClient, { items: [event], selectedItinerary }));
      expect(staff.match(/IT-TRAINING/g)).toHaveLength(1);
    }
    expect(revision.ready).toBe(false);
    expect(revision.reasons).toEqual(["Source needs review"]);
  });
});
