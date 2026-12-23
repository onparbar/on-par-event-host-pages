import { describe, expect, it } from "vitest";
import type { ItineraryAsset } from "@/lib/event-plans/types";
import { applyItineraryEdit, buildItineraryEdit, itineraryMiniGolfSourceChanged, normalizeItineraryEdits } from "../edits";
import { itineraryDrinkLines, itineraryEntertainmentGroups } from "../presentation";

const plan: ItineraryAsset = { id: 123, name: "Training event", date: "2026-10-21", day: "Wednesday", time: "6:00 PM - 8:00 PM", guest_count: 20, rooms: ["VIP 1"], color: "#297025", food: ["Chicken Tender Platter: 1"], drink_options: [], entertainment: [{ name: "Mini Golf", quantity: "20", time: "", duration: "" }], verification_status: "Needs review", source_updated_at: "2026-10-21T13:00:00Z" };
const now = "2026-10-21T15:00:00Z";
const edit = { updatedAt: now, sourceUpdatedAt: plan.source_updated_at!, fields: { food: ["Chicken Tender Platter: 1", "Dessert Platter: 1"] } };
const fullFields = () => ({ name: plan.name, time: plan.time, guest_count: plan.guest_count, rooms: plan.rooms, food: plan.food, drinkLines: itineraryDrinkLines(plan), entertainment: plan.entertainment, special_instructions: [] });
const golfSignature = JSON.stringify([{ name: "Mini Golf", quantity: "20" }]);

describe("Admin itinerary display edits", () => {
  it("shows normalized hours alongside exact clock times, including old minute-based items", () => {
    const entertainment = [{ name: "Bowling", quantity: "3 lanes", time: "5:30 PM - 7:00 PM", duration: "90 minutes" }];
    expect(itineraryEntertainmentGroups({ entertainment })).toEqual([{ title: "Bowling", detail: "3 lanes · 5:30 PM – 7:00 PM · 1.5 hours" }]);
  });

  it("normalizes manual duration edits without creating a display-only override for equivalent units", () => {
    const entertainment = [{ name: "Bowling", quantity: "3 lanes", time: "5:30 PM - 7:00 PM", duration: "90 minutes" }];
    const base = { ...plan, entertainment };
    const fields = { ...fullFields(), entertainment: [{ ...entertainment[0], duration: "1.5 hours" }] };
    expect(buildItineraryEdit(base, fields, now)).toBeNull();
    const saved = normalizeItineraryEdits({ 123: { ...edit, fields: { entertainment } } });
    expect(saved["123"].fields.entertainment?.[0].duration).toBe("1.5 hours");
    expect(applyItineraryEdit(base, { ...edit, fields: { entertainment } }).entertainment[0].duration).toBe("1.5 hours");
  });

  it("keeps the source record unchanged and applies only the edited fields", () => {
    const original = structuredClone(plan);
    const current = applyItineraryEdit(plan, edit);
    expect(current.food).toContain("Dessert Platter: 1");
    expect(current.id).toBe(plan.id);
    expect(current.date).toBe(plan.date);
    expect(current.source_updated_at).toBe(plan.source_updated_at);
    expect(plan).toEqual(original);
  });

  it("does not create a display edit merely because source timing metadata exists", () => {
    const entertainment = [{ name: "Bowling", quantity: "3 lanes", time: "5:30 PM - 7:00 PM", duration: "1.5 hours", startTimeSource: "event-start-default" as const, contractedDurationMinutes: 90 }];
    const base = { ...plan, entertainment };
    const fields = { ...fullFields(), entertainment: entertainment.map(({ name, quantity, time, duration }) => ({ name, quantity, time, duration })) };
    expect(buildItineraryEdit(base, fields, now)).toBeNull();
  });

  it("keeps future source updates for fields that were not overridden", () => {
    const updated = applyItineraryEdit({ ...plan, guest_count: 30, rooms: ["VIP 2"] }, edit);
    expect(updated.guest_count).toBe(30);
    expect(updated.rooms).toEqual(["VIP 2"]);
    expect(updated.food).toEqual(edit.fields.food);
  });

  it("stores only differences and removes the edit when restored to the source", () => {
    expect(buildItineraryEdit(plan, fullFields(), now)).toBeNull();
    expect(buildItineraryEdit(plan, { ...fullFields(), food: edit.fields.food }, now)).toEqual(edit);
    expect(applyItineraryEdit(plan).itinerary_edit).toBeUndefined();
  });

  it("retains explicitly saved fields during unrelated saves even when the source caught up", () => {
    const previous = buildItineraryEdit(plan, { ...fullFields(), name: "Admin title", food: [], drinkLines: [] }, now)!;
    const source = { ...plan, name: "Admin title", food: [], source_updated_at: "2026-10-22T13:00:00Z" };
    const saved = buildItineraryEdit(source, { ...fullFields(), name: "Admin title", food: [], drinkLines: [], rooms: ["VIP 2"] }, now, previous)!;
    expect(saved.fields).toMatchObject({ name: "Admin title", food: [], drinkLines: [], rooms: ["VIP 2"] });
    const nextSource = { ...source, name: "Changed contract title", food: ["New source item"], guest_count: 40 };
    const current = applyItineraryEdit(nextSource, normalizeItineraryEdits({ 123: saved })["123"]);
    expect(current.name).toBe("Admin title");
    expect(current.food).toEqual([]);
    expect(itineraryDrinkLines(current)).toEqual([]);
    expect(current.guest_count).toBe(40);
    expect(applyItineraryEdit(nextSource).name).toBe("Changed contract title");
  });

  it("displays saved drink lines exactly without injecting source defaults", () => {
    const current = applyItineraryEdit(plan, { ...edit, fields: { drinkLines: ["Water station", "Drink cards: 20"] } });
    expect(itineraryDrinkLines(current)).toEqual(["Water station", "Drink cards: 20"]);
    expect(itineraryDrinkLines(applyItineraryEdit(plan, { ...edit, fields: { drinkLines: [] } }))).toEqual([]);
  });

  it("does not pin or recalculate contract drinks when the displayed guest count changes", () => {
    const fullCourse = { ...plan, food: ["The Full Course"], drink_options: ["20 prepaid drink cards"], entertainment: [] };
    const fields = { ...fullFields(), food: fullCourse.food, entertainment: [], guest_count: 30, drinkLines: ["20 prepaid drink cards"] };
    const edit = buildItineraryEdit(fullCourse, fields, now)!;
    expect(edit.fields).toEqual({ guest_count: 30 });
    expect(itineraryDrinkLines(applyItineraryEdit(fullCourse, edit))).toEqual(["20 prepaid drink cards"]);
    expect(itineraryDrinkLines(applyItineraryEdit({ ...fullCourse, drink_options: ["Water station"] }, edit))).toEqual(["Water station"]);
    const manual = buildItineraryEdit(fullCourse, { ...fields, drinkLines: ["Water station only"] }, now)!;
    expect(manual.fields.drinkLines).toEqual(["Water station only"]);
  });

  it("ignores legacy entertainment snapshot golf counts and never invents or times Mini Golf", () => {
    const current = applyItineraryEdit(plan, { ...edit, fields: { entertainment: [{ name: "Mini Golf", quantity: "999", time: "4 PM", duration: "2 hours" }, { name: "Bowling", quantity: "2 lanes", time: "6:00 PM - 7:00 PM", duration: "1 hour" }] } });
    expect(itineraryEntertainmentGroups(current)).toContainEqual({ title: "Mini Golf", detail: "20" });
    expect(current.entertainment.find((item) => item.name === "Mini Golf")).toEqual({ name: "Mini Golf", quantity: "20", time: "", duration: "" });
    expect(applyItineraryEdit({ ...plan, entertainment: [] }, { ...edit, fields: { entertainment: [{ name: "Mini Golf", quantity: "999", time: "", duration: "" }] } }).entertainment).toEqual([]);
    expect(() => buildItineraryEdit(plan, { ...fullFields(), entertainment: [] }, now)).toThrow("cannot be added, removed, or renamed");
  });

  it("saves an explicit Mini Golf quantity override that survives normalization and leaves the source unchanged", () => {
    const original = structuredClone(plan);
    const saved = buildItineraryEdit(plan, { ...fullFields(), entertainment: [{ ...plan.entertainment[0], quantity: "35 guests", time: "4 PM", duration: "2 hours" }] }, now)!;
    expect(saved).toEqual({ updatedAt: now, sourceUpdatedAt: plan.source_updated_at, fields: {}, miniGolfQuantityOverrides: [{ index: 0, name: "Mini Golf", quantity: "35 guests" }], miniGolfSourceSignature: golfSignature });
    const reloaded = normalizeItineraryEdits(JSON.parse(JSON.stringify({ 123: saved })))["123"];
    const current = applyItineraryEdit(plan, reloaded);
    expect(current.entertainment).toEqual([{ name: "Mini Golf", quantity: "35 guests", time: "", duration: "" }]);
    expect(itineraryEntertainmentGroups(current)).toEqual([{ title: "Mini Golf", detail: "35 guests" }]);
    expect(current).toMatchObject({ id: plan.id, date: plan.date, time: plan.time, source_updated_at: plan.source_updated_at });
    expect(plan).toEqual(original);
    expect(buildItineraryEdit(plan, fullFields(), now)).toBeNull();
    expect(applyItineraryEdit(plan).entertainment).toEqual(plan.entertainment);
  });

  it("keeps source golf quantities live when only other entertainment was edited, including legacy snapshots", () => {
    const bowling = { name: "Bowling", quantity: "2 lanes", time: "6 PM - 7 PM", duration: "1 hour" };
    const base = { ...plan, entertainment: [...plan.entertainment, bowling] };
    const saved = buildItineraryEdit(base, { ...fullFields(), entertainment: [plan.entertainment[0], { ...bowling, quantity: "3 lanes" }] }, now)!;
    expect(saved.fields.entertainment).toEqual([{ ...bowling, quantity: "3 lanes" }]);
    expect(saved.miniGolfQuantityOverrides).toBeUndefined();
    const updated = { ...base, entertainment: [{ ...plan.entertainment[0], quantity: "40" }, bowling] };
    expect(applyItineraryEdit(updated, saved).entertainment.find((item) => item.name === "Mini Golf")?.quantity).toBe("40");
    const legacy = { ...edit, fields: { entertainment: base.entertainment } };
    expect(applyItineraryEdit(updated, legacy).entertainment.find((item) => item.name === "Mini Golf")?.quantity).toBe("40");
  });

  it("overrides only the chosen existing golf row while keeping untouched quantities and entertainment order", () => {
    const bowling = { name: "Bowling", quantity: "2 lanes", time: "6 PM - 7 PM", duration: "1 hour" };
    const secondGolf = { name: "Mini Golf", quantity: "10", time: "", duration: "" };
    const base = { ...plan, entertainment: [plan.entertainment[0], bowling, secondGolf] };
    const saved = buildItineraryEdit(base, { ...fullFields(), entertainment: [{ ...plan.entertainment[0], quantity: "25" }, bowling, secondGolf] }, now)!;
    const current = applyItineraryEdit(base, saved);
    expect(current.entertainment).toEqual([{ ...plan.entertainment[0], quantity: "25" }, bowling, secondGolf]);
    expect(applyItineraryEdit({ ...plan, entertainment: [] }, saved).entertainment).toEqual([{ ...plan.entertainment[0], quantity: "25" }, secondGolf]);
    expect(applyItineraryEdit({ ...plan, entertainment: [{ ...plan.entertainment[0], name: "Mini Golf - 18 holes", quantity: "12" }] }, saved).entertainment).toEqual([{ ...plan.entertainment[0], quantity: "25" }, secondGolf]);
  });

  it("retains saved golf rows and counts after source removal, insertion, reorder, or quantity change without remapping", () => {
    const first = plan.entertainment[0];
    const second = { ...first, quantity: "10" };
    const base = { ...plan, entertainment: [first, second] };
    const saved = buildItineraryEdit(base, { ...fullFields(), entertainment: [{ ...first, quantity: "25" }, second] }, now)!;
    const reloaded = normalizeItineraryEdits(JSON.parse(JSON.stringify({ 123: saved })))["123"];
    expect(reloaded.miniGolfSourceSignature).toBe(JSON.stringify([{ name: "Mini Golf", quantity: "20" }, { name: "Mini Golf", quantity: "10" }]));
    for (const entertainment of [[second], [first], [second, first], [{ ...first, quantity: "30" }, second], [first, { ...second, quantity: "15" }], [{ ...first, quantity: "5" }, first, second]]) {
      const source = { ...base, entertainment };
      expect(applyItineraryEdit(source, reloaded).entertainment).toEqual([{ ...first, quantity: "25" }, second]);
      expect(itineraryMiniGolfSourceChanged(source, reloaded)).toBe(true);
      expect(applyItineraryEdit(source).entertainment).toEqual(entertainment);
    }
    expect(applyItineraryEdit({ ...base, source_updated_at: "2026-10-22T13:00:00Z" }, reloaded).entertainment[0].quantity).toBe("25");
    expect(applyItineraryEdit(base, { ...reloaded, miniGolfSourceSignature: undefined }).entertainment).toEqual(base.entertainment);
  });

  it("keeps the original golf source anchor through unrelated saves and explicit later quantity edits", () => {
    const saved = buildItineraryEdit(plan, { ...fullFields(), entertainment: [{ ...plan.entertainment[0], quantity: "35" }] }, now)!;
    const source = { ...plan, entertainment: [{ name: "Mini Golf - new row", quantity: "50", time: "", duration: "" }], source_updated_at: "2026-10-22T13:00:00Z" };
    const displayed = applyItineraryEdit(source, saved);
    const fields = { ...fullFields(), name: "Admin title", entertainment: displayed.entertainment };
    const resaved = buildItineraryEdit(source, fields, now, saved)!;
    expect(resaved.miniGolfSourceSignature).toBe(golfSignature);
    expect(resaved.miniGolfQuantityOverrides).toEqual(saved.miniGolfQuantityOverrides);
    expect(applyItineraryEdit(source, resaved).entertainment).toEqual([{ ...plan.entertainment[0], quantity: "35" }]);
    expect(itineraryMiniGolfSourceChanged(source, resaved)).toBe(true);
    const changed = buildItineraryEdit(source, { ...fields, entertainment: [{ ...displayed.entertainment[0], quantity: "45" }] }, now, resaved)!;
    expect(changed.miniGolfQuantityOverrides).toEqual([{ index: 0, name: "Mini Golf", quantity: "45" }]);
    const explicitOriginal = buildItineraryEdit(source, { ...fields, entertainment: plan.entertainment }, now, changed)!;
    expect(explicitOriginal.miniGolfQuantityOverrides).toEqual([{ index: 0, name: "Mini Golf", quantity: "20" }]);
    expect(applyItineraryEdit(source, explicitOriginal).entertainment).toEqual(plan.entertainment);
    expect(applyItineraryEdit(source).entertainment).toEqual(source.entertainment);
  });

  it.each(["invalid-json", "[]", JSON.stringify([{ name: "Bowling", quantity: "20" }]), JSON.stringify([{ name: "Mini Golf - different row", quantity: "20" }])])("does not invent or replace golf rows from invalid legacy anchors: %s", (miniGolfSourceSignature) => {
    const invalid = { ...edit, miniGolfQuantityOverrides: [{ index: 0, name: "Mini Golf", quantity: "35" }], miniGolfSourceSignature };
    expect(applyItineraryEdit(plan, invalid).entertainment).toEqual(plan.entertainment);
    expect(itineraryMiniGolfSourceChanged(plan, invalid)).toBe(false);
  });

  it("does not allow an itinerary edit to add, remove, or rename source golf activities", () => {
    const fields = fullFields();
    for (const entertainment of [[], [{ ...plan.entertainment[0], name: "Mini Golf - 18 holes" }], [...plan.entertainment, plan.entertainment[0]], [{ ...plan.entertainment[0], name: "Bowling" }]]) {
      expect(() => buildItineraryEdit(plan, { ...fields, entertainment }, now)).toThrow("cannot be added, removed, or renamed");
    }
    expect(() => buildItineraryEdit({ ...plan, entertainment: [] }, fields, now)).toThrow("cannot be added, removed, or renamed");
  });

  it("normalizes quantity-only overrides without retaining timing or unrelated properties", () => {
    const saved = normalizeItineraryEdits({ 123: { ...edit, miniGolfSourceSignature: golfSignature, miniGolfQuantityOverrides: [{ index: 0, name: " Mini Golf ", quantity: " 25 ", time: "4 PM", duration: "2 hours", id: 999 }] } })["123"];
    expect(saved.miniGolfQuantityOverrides).toEqual([{ index: 0, name: "Mini Golf", quantity: "25" }]);
    expect(applyItineraryEdit({ ...plan, entertainment: [{ ...plan.entertainment[0], time: "4 PM", duration: "2 hours" }] }, saved).entertainment[0]).toEqual({ name: "Mini Golf", quantity: "25", time: "", duration: "" });
  });

  it.each([
    null,
    [{ index: -1, name: "Mini Golf", quantity: "25" }],
    [{ index: 0.5, name: "Mini Golf", quantity: "25" }],
    [{ index: 50, name: "Mini Golf", quantity: "25" }],
    [{ index: 0, name: "Bowling", quantity: "25" }],
    [{ index: 0, name: "Mini Golf", quantity: "a".repeat(121) }],
    [{ index: 0, name: "Mini Golf", quantity: "25" }, { index: 0, name: "Mini Golf", quantity: "30" }],
    Array.from({ length: 51 }, (_, index) => ({ index, name: "Mini Golf", quantity: "25" })),
  ].map((miniGolfQuantityOverrides) => ({ miniGolfQuantityOverrides })))("rejects malformed or unbounded Mini Golf quantity overrides: %j", ({ miniGolfQuantityOverrides }) => {
    expect(() => normalizeItineraryEdits({ 123: { ...edit, miniGolfSourceSignature: golfSignature, miniGolfQuantityOverrides } })).toThrow();
  });

  it.each([undefined, null, "", "a".repeat(75001)])("rejects missing or unbounded source signatures for quantity overrides", (miniGolfSourceSignature) => {
    expect(() => normalizeItineraryEdits({ 123: { ...edit, miniGolfSourceSignature, miniGolfQuantityOverrides: [{ index: 0, name: "Mini Golf", quantity: "25" }] } })).toThrow();
  });

  it("does not accept identity fields from an Admin edit", () => {
    const value = normalizeItineraryEdits({ 123: { ...edit, fields: { ...edit.fields, id: 999, date: "2099-01-01", source_updated_at: "fake" } } });
    expect(value["123"].fields).toEqual(edit.fields);
  });

  it.each([
    { "-1": edit }, { "not-an-event": edit },
    { 123: { ...edit, fields: { guest_count: 1.5 } } },
    { 123: { ...edit, fields: { food: ["a".repeat(1001)] } } },
    { 123: { ...edit, updatedAt: "not-a-time" } },
    { 123: { ...edit, fields: { entertainment: [{ name: "", quantity: "1", time: "", duration: "" }] } } },
  ])("rejects malformed or unbounded display data", (value) => {
    expect(() => normalizeItineraryEdits(value)).toThrow();
  });
});
