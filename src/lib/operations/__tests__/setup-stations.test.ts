import { describe, expect, it } from "vitest";
import { buildTableMockup } from "@/app/set-up/table-mockup";
import type { EventPlan } from "@/lib/event-plans/types";
import { buildEventServingPlan } from "../serving-plan";
import { setupStations } from "../setup-stations";

const event: EventPlan = {
  id: 42, name: "Redacted setup fixture", day: "Tuesday", date: "2027-01-05", time: "6:00 PM - 8:00 PM",
  guest_count: 40, rooms: ["VIP 1"], color: "#18332F", food: [], drink_options: [], entertainment: [],
  verification_status: "Verified", source_updated_at: "2026-12-22T14:00:00Z",
};
function setup(food: string[], guest_count = event.guest_count) {
  const plan = buildEventServingPlan({ ...event, food, guest_count });
  const mockup = buildTableMockup(plan);
  const before = structuredClone(plan);
  const rows = setupStations(plan, mockup);
  expect(plan).toEqual(before);
  expect(new Set(rows.map((row) => row.id)).size).toBe(rows.length);
  for (const { item } of mockup.targets) {
    expect(rows.filter((row) => row.targetIds.includes(item.id)), item.id).toHaveLength(1);
  }
  return { rows, plan, mockup };
}

describe("equipment stations", () => {
  it("matches the seven stations of a 40-person appetizer bar plus a veggie tray", () => {
    const { rows } = setup(["40 × The Full Course + Appetizer Bar", "1 × Veggie Tray"]);
    expect(rows.map((row) => row.short)).toEqual(["Carts", "Plates", "Table", "Chafer", "Tongs", "Sauces", "Veggies"]);
    expect(rows.filter((row) => row.food)).toEqual(rows.slice(3));
    expect(rows[1].summary).toContain("80 plates total");
    expect(rows[1].targetIds).toEqual(["plates", "napkins", "forks"]);
    expect(rows[3].items[0].children?.map((pan) => pan.panSize)).toEqual(["1/3", "1/3", "1/3"]);
    expect(rows[3].detail).toContain("Tater Kegs, Mozzarella Sticks, Chicken Tenders");
    expect(rows[4].summary).toContain("3 tongs on each side");
    expect(rows[5].summary).toContain("3 serving spoons");
    expect(rows[6].summary).toContain("2 tongs");
  });

  it("keeps the sauce plate distinct from total sauce quantities and maps the full reference", () => {
    const { rows, mockup } = setup(["55 × The Front Nine + Appetizer Bar", "2 × Wing Platter", "2 × Dessert Platter"], 55);
    expect(mockup.referenceImage).toBeTruthy();
    const station = rows.find((row) => row.id === "sauce-station")!;
    expect(station.summary).toContain("3 serving spoons");
    expect(station.items[0].quantity).toBe(7);
    expect(rows.filter((row) => row.short === "Chafer")).toHaveLength(2);
  });

  it.each([100, 101])("separates event-wide quantities from serving-line requirements for %i guests", (guests) => {
    const { rows, plan } = setup(["40 × The Full Course + Taco Bar", "2 × Veggie Tray"], guests);
    expect(plan.servingLines).toBe(guests === 100 ? 1 : 2);
    expect(rows[1].summary).toContain(`${guests * 2} plates total`);
    expect(rows[2].items[0].quantity).toBe(plan.servingLines);
    expect(rows.find((row) => row.id === "taco-stands")?.summary).toContain("80 taco stands for entire event");
    expect(rows.find((row) => row.id === "taco-chafer-utensils")?.summary).toContain("2 tongs + 1 spoon");
    expect(rows.find((row) => row.id === "taco-tier")?.targetIds).toContain("tier-bottom-tools");
    expect(rows.find((row) => row.id === "cold-platter-veggie")?.summary).toBe(
      "2 cold platters total · 4 tongs" + (guests === 101 ? " per line" : ""),
    );
  });

  it("separates cocktail table support from extra illustration panels", () => {
    const { rows } = setup(["35 × The Front Nine + Taco Bar", "1 × Chicken Tender Platter", "1 × Dessert Platter"], 35);
    expect(rows.filter((row) => row.id === "dessert-support-table")).toHaveLength(1);
    const large = setup(["40 × The Front Nine + Taco Bar", "10 × Wing Platter", "10 × Chicken Tender Platter", "1 × Tater Keg Platter", "1 × Fry Platter"]);
    expect(large.mockup.tableCount).toBeGreaterThan(1);
    expect(large.rows.filter((row) => row.id === "buffet-table").map((row) => row.items[0].quantity)).toEqual([1]);
    expect(large.rows.some((row) => row.id === "dessert-support-table")).toBe(false);
  });

  it("does not invent missing counts, assign unknown food, or build a line without food", () => {
    const { rows } = setup(["20 × The Full Course + Wing Bar"], 0);
    expect(rows[1].summary).toContain("needs review");
    expect(rows[2].items[0].quantity).toBeNull();
    const sauce = rows.find((row) => row.id === "sauce-station")!;
    expect(sauce.items[0].quantity).toBeNull();
    expect(sauce.detail).toContain("Confirm");
    expect(setup(["1 × Unmapped buffet"]).rows.filter((row) => row.food)).toEqual([]);
    expect(setup([]).rows).toEqual([]);
  });
});
