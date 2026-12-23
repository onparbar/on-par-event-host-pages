import { afterEach, describe, expect, it, vi } from "vitest";
import type { StoredEventPlan } from "@/lib/event-plans/storage";
import { loadStaffContract } from "../staff-contract";

vi.mock("server-only", () => ({}));

function stored(): StoredEventPlan {
  return {
    eventId: "77", eventDate: "2026-12-10", active: true,
    sourceUpdatedAt: "2026-12-08T15:00:00-05:00", syncedAt: "2026-12-08T20:05:00.000Z",
    plan: { id: 77, source_event_id: "77", name: "Synthetic Party", date: "2026-12-10", time: "6:00 PM - 8:00 PM", guest_count: 25,
      rooms: ["VIP 1"], food: ["Taco Bar"], drink_options: ["Soft drinks"], entertainment: [{ name: "Mini Golf", quantity: "25 guests", time: "6:30 PM", duration: "1 hour" }],
      special_instructions: ["PRIVATE client@example.com"], operational_notes: [{ text: "PRIVATE invoice 100" }], review_reasons: ["PRIVATE contact detail"],
      itinerary_edit: { contact: "PRIVATE client@example.com" }, pdf: "https://private.example/document.pdf", billing_total: 99 },
    sourceSnapshot: { eventId: "77", localDate: "2026-12-10", status: "DEFINITE", sourceSystem: "tripleseat",
      selections: [{ name: "Taco Bar", quantity: 25, isFood: true, price: 99, description: "PRIVATE client contact" }],
      documentItems: [{ name: "PRIVATE payment" }], operationalNotes: [{ text: "PRIVATE client@example.com" }],
      client: { name: "PRIVATE client", email: "PRIVATE client@example.com" }, billing: { total: 999 }, documents: [{ url: "https://private.example/contract.pdf" }] },
  };
}
function dependencies(row: StoredEventPlan | null = stored()) {
  return { storage: { findById: vi.fn(async () => row) } };
}
afterEach(() => vi.unstubAllGlobals());

describe("read-only staff-safe contract projection", () => {
  it("keeps a Credit Union name in the event heading only and still rejects payment details", async () => {
    const row = stored();
    const name = "Example Credit Union 01/16/2027";
    row.plan.name = name;
    row.plan.food = [name, "Taco Bar"];
    const contract = await loadStaffContract("77", row.eventDate, dependencies(row));
    expect(contract?.event.name).toBe(name);
    expect(contract?.foodPackages).toEqual(["Taco Bar"]);
    row.plan.name = "Invoice 50 Example Credit Union";
    expect((await loadStaffContract("77", row.eventDate, dependencies(row)))?.event.name).toBe("Event 77");
  });

  it.each([
    "The Full Course - Food + $20 Drink Cards",
    "The Full Course | TACO BAR - Food + BeverageGuaranteed seating accommodations for 2 hours. Includes a $20 preloaded drink card for alcoholic beverages for each guest. Soft drinks included",
    "The Back Nine - Beverage Only. Preloaded $20 RFID card for each guest, soft drinks included.",
  ])("recovers the package count and face value for itineraries only: %s", async name => {
    const row = stored();
    row.sourceSnapshot.selections = [{ name, quantity: 18, price: 42.99 }];
    const deps = dependencies(row);
    const original = await loadStaffContract("77", row.eventDate, deps);
    expect(original).not.toHaveProperty("drinkCards");
    const guest = await loadStaffContract("77", row.eventDate, { ...deps, itinerary: true });
    expect(guest?.drinkCards).toEqual([{ quantity: 18, valueCents: 2000 }]);
    expect(JSON.stringify(guest)).not.toContain("42.99");
  });

  it.each([[26, 30], [100, 200]])("reads %i Back Nine RFID cards from the imported line, not the %i guests", async (quantity, guests) => {
    const row = stored();
    row.plan.guest_count = guests;
    const name = "The Back Nine - Beverage OnlyGuaranteed seating accommodations for 2 hours. Preloaded $20 RFID Card for each guest Soft drinks included";
    row.sourceSnapshot.documentItems = [{ name, quantity, description: name + " Beverage" }];
    const guest = await loadStaffContract("77", row.eventDate, { ...dependencies(row), itinerary: true });
    expect(guest?.drinkCards).toEqual([{ quantity, valueCents: 2000 }]);
  });

  it("uses saved document descriptions ahead of duplicate selections without reading prices, totals or notes", async () => {
    const row = stored();
    row.sourceSnapshot.documentItems = [
      { name: "The Full Course", description: "Includes a $25 preloaded drink card for each guest.", quantity: 16, price: 42.99, total: 687.84 },
      { name: "Lemonade", price: 17, quantity: 4 },
    ];
    row.sourceSnapshot.selections = [{ name: "$20 Drink Cards", quantity: 15 }];
    row.sourceSnapshot.operationalNotes = [{ text: "14 × $10 Drink Cards" }];
    const guest = await loadStaffContract("77", row.eventDate, { ...dependencies(row), itinerary: true });
    expect(guest?.drinkCards).toEqual([{ quantity: 16, valueCents: 2500 }]);
  });

  it("returns only allowed operational fields from the exact saved corporate source", async () => {
    const row = stored(), before = structuredClone(row), deps = dependencies(row);
    const fetch = vi.fn(() => { throw new Error("Unexpected provider or database call"); }); vi.stubGlobal("fetch", fetch);
    const result = await loadStaffContract("77", "2026-12-10", deps);
    expect(result).toEqual({
      event: { eventId: "77", name: "Synthetic Party", date: "2026-12-10", time: "6:00 PM - 8:00 PM", guestCount: 25, rooms: ["VIP 1"] },
      food: [{ name: "Taco Bar", quantity: 25 }], foodPackages: ["Taco Bar"], beverages: ["Soft drinks"], entertainment: [{ name: "Mini Golf", quantity: "25 guests", time: "6:30 PM", duration: "1 hour" }],
      sourceUpdatedAt: "2026-12-08T20:00:00.000Z", syncedAt: "2026-12-08T20:05:00.000Z", sourceLabel: "Saved Tripleseat details", detailsOmitted: false, needsReview: false,
    });
    expect(JSON.stringify(result)).not.toMatch(/PRIVATE|billing|invoice|contact|description|document|pdf|itinerary_edit|special_instructions|operational_notes|review_reasons/);
    expect(deps.storage.findById).toHaveBeenCalledExactlyOnceWith("77"); expect(fetch).not.toHaveBeenCalled(); expect(row).toEqual(before);
  });

  it.each(["vip-77", "077", "0", "-1", "77/other", "77?date=2026-12-11", "9007199254740992", ""])("rejects an unverified or non-canonical event ID %s without a storage read", async (id) => {
    const deps = dependencies(); expect(await loadStaffContract(id, "2026-12-10", deps)).toBeNull(); expect(deps.storage.findById).not.toHaveBeenCalled();
  });
  it.each(["", "2026-02-30", "2026-12-1", "2026-12-10?x=1"])("rejects invalid date %s before reading", async (date) => {
    const deps = dependencies(); expect(await loadStaffContract("77", date, deps)).toBeNull(); expect(deps.storage.findById).not.toHaveBeenCalled();
  });
  it.each([
    (row: StoredEventPlan) => { row.active = false; },
    (row: StoredEventPlan) => { row.eventId = "78"; },
    (row: StoredEventPlan) => { row.eventDate = "2026-12-11"; },
    (row: StoredEventPlan) => { row.plan.id = 78; },
    (row: StoredEventPlan) => { row.plan.source_event_id = "vip-77"; },
    (row: StoredEventPlan) => { row.plan.date = "2026-12-11"; },
    (row: StoredEventPlan) => { delete row.sourceSnapshot.eventId; },
    (row: StoredEventPlan) => { row.sourceSnapshot.eventId = "78"; },
    (row: StoredEventPlan) => { row.sourceSnapshot.localDate = "2026-12-11"; },
    (row: StoredEventPlan) => { row.sourceSnapshot.status = "CANCELLED"; },
    (row: StoredEventPlan) => { row.sourceSnapshot.status = "PROSPECT"; },
    (row: StoredEventPlan) => { row.sourceSnapshot.status = null; },
    (row: StoredEventPlan) => { row.sourceSnapshot.sourceSystem = "unknown"; },
  ])("rejects inactive, wrong-date or ambiguous source ownership without fallback", async (change) => {
    const row = stored(); change(row); const deps = dependencies(row);
    expect(await loadStaffContract("77", "2026-12-10", deps)).toBeNull(); expect(deps.storage.findById).toHaveBeenCalledOnce();
  });
  it("returns unavailable for missing records rather than another event", async () => { expect(await loadStaffContract("77", "2026-12-10", dependencies(null))).toBeNull(); });

  it.each(["$20 drink card", "20 USD card", "Card balance 20", "Invoice paid", "Deposit 25", "Price 10", "Total 99", "Charge amount 10", "Credit 25", "Amount due 99", "Paid 20", "Service charge 15", "Fee 10", "Discount 25", "Tip 10", "20%", "email client@example.com", "call (937) 555-0100", "https://example.com/private", "data:private", "<b>secret</b>", "&lt;b&gt;Secret&lt;/b&gt;", "&#36;20", "＄20", "Ｓｅｃｒｅｔ＠ｅｘａｍｐｌｅ．ｃｏｍ"])("omits contaminated text in every visible string field: %s", async (privateText) => {
    const row = stored(); row.plan.name = privateText; row.plan.time = privateText; row.plan.rooms = [privateText]; row.plan.food = [privateText]; row.plan.drink_options = [privateText];
    row.plan.entertainment = [{ name: privateText, quantity: privateText, time: privateText, duration: privateText }, { name: "Bowling", quantity: privateText, time: privateText, duration: privateText }];
    row.sourceSnapshot.selections = [{ name: privateText, quantity: 2, isFood: true }]; row.sourceUpdatedAt = privateText; row.syncedAt = privateText;
    const result = await loadStaffContract("77", "2026-12-10", dependencies(row));
    expect(result).toMatchObject({ event: { name: "Event 77", time: "Time not confirmed", rooms: [] }, food: [], beverages: [], entertainment: [{ name: "Bowling", quantity: null, time: null, duration: null }], sourceUpdatedAt: null, syncedAt: null, detailsOmitted: true, needsReview: true });
    expect(JSON.stringify(result)).not.toContain(privateText);
  });

  it("uses only known quantity/time/duration fields and never emits price fields or source categories", async () => {
    const row = stored(); row.plan.entertainment = [{ name: "Bowling", quantity: "3.5", time: "6:00 PM - 7:00 PM", duration: "1.5 hours", price: 99 }];
    row.sourceSnapshot.selections = [{ name: "Account service", quantity: 999, isFood: false, sourceCategory: "Payments" }, { name: "Mini Golf", quantity: 25, sourceCategory: "Entertainment" }];
    const result = await loadStaffContract("77", "2026-12-10", dependencies(row));
    expect(result?.food).toEqual([]); expect(result?.foodPackages).toEqual(["Taco Bar"]); expect(result?.entertainment).toEqual([{ name: "Bowling", quantity: "3.5", time: "6:00 PM - 7:00 PM", duration: "1.5 hours" }]);
    expect(JSON.stringify(result)).not.toMatch(/Account|Payments|sourceCategory|price/);
  });

  it("labels confirmed contract-evidence snapshots without claiming they are the live original", async () => {
    const row = stored(); row.sourceSnapshot.sourceSystem = "contract-evidence"; row.plan.needs_review = true;
    expect(await loadStaffContract("77", "2026-12-10", dependencies(row))).toMatchObject({ sourceLabel: "Saved contract evidence", needsReview: true });
  });

  it("keeps food packages visible when source selections contain only an add-on, without inventing package quantities", async () => {
    const row = stored(); row.plan.food = ["Taco Bar", "Assorted Desserts"];
    row.sourceSnapshot.selections = [{ name: "Assorted dessert platter", quantity: 4, isFood: true }];
    const result = await loadStaffContract("77", "2026-12-10", dependencies(row));
    expect(result?.foodPackages).toEqual(["Taco Bar", "Assorted Desserts"]);
    expect(result?.food).toEqual([{ name: "Assorted dessert platter", quantity: 4 }]);
    expect(result?.food).not.toContainEqual(expect.objectContaining({ name: "Taco Bar" }));
  });

  it.each(["Taco Bar 47.99 per guest", "Package 1,500.00 each", "Dinner 47.99", "Card ending 1234", "Last four 1234", "Visa 1234", "p\u200baid 100"])("omits price-like and payment-identifier text without currency symbols: %s", async (value) => {
    const row = stored(); row.plan.food = [value]; row.plan.drink_options = [value];
    row.sourceSnapshot.selections = [{ name: value, isFood: true, quantity: 25 }];
    const result = await loadStaffContract("77", "2026-12-10", dependencies(row));
    expect(result).toMatchObject({ food: [], beverages: [], detailsOmitted: true, needsReview: true });
    expect(JSON.stringify(result)).not.toContain(value);
  });

  it("does not normalize invalid calendar timestamps into misleading source update dates", async () => {
    const row = stored(); row.sourceUpdatedAt = "2026-02-30T12:00:00Z"; row.syncedAt = "not an ISO timestamp";
    expect(await loadStaffContract("77", "2026-12-10", dependencies(row))).toMatchObject({ sourceUpdatedAt: null, syncedAt: null });
  });
});
