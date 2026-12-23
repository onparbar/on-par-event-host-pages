import type { TableMockup } from "@/app/set-up/table-mockup";
import type { EventServingPlan, ServingObject } from "./serving-plan";

export type SetupStation = {
  id: string;
  label: string;
  short: string;
  summary: string;
  detail: string;
  items: ServingObject[];
  targetIds: string[];
  food: boolean;
};

function objectIds(items: ServingObject[]): string[] {
  return items.flatMap((item) => [item.id, ...objectIds(item.children ?? [])]);
}

const shortLabels: Record<string, string> = {
  "taco-tortillas": "Warmers", "taco-stands": "Stands", "taco-lettuce-wraps": "Wraps",
  "taco-tier": "Tiers", "wing-celery": "Celery",
};

/** One checklist row per equipment group. Repeated image targets and overflow boards
 * are illustrations of the same requirements, not additional purchased quantities. */
export function setupStations(plan: EventServingPlan, mockup: TableMockup): SetupStation[] {
  if (plan.status === "no-food") return [];
  const rows: SetupStation[] = [];
  const perLine = plan.servingLines === 1 ? "" : " per line";
  function add(items: ServingObject[], short: string, label: string, summary: string, detail: string, food = true, id = items[0].id) {
    rows.push({ id, label, short, summary, detail, items, targetIds: objectIds(items), food });
  }
  function table(id: string, label: string, summary: string, description: string) {
    const item: ServingObject = { id, label, description, kind: "table", quantity: plan.servingLines, unit: "tables for entire event", contents: [] };
    add([item], "Table", label, plan.servingLines === null ? "Table count needs review" : summary, description, false);
  }

  const cart = plan.objects.find((item) => item.kind === "carts");
  if (cart) {
    const { children, ...carts } = cart;
    add([carts], "Carts", "Marble serving carts",
      cart.quantity === null ? "Cart count needs review" : `${cart.quantity} carts${perLine} · side by side`, cart.description, false);
    if (children?.length) {
      add(children, "Plates", "Plates, napkins & forks",
        plan.plates === null ? "Plate total needs review" : `${plan.plates} plates total · split across all carts`,
        "Split the event’s plates across all carts. Keep napkins and forks accessible from both sides.", false, "plates");
    }
  }
  table("buffet-table", "Buffet table & linens", `1 table${perLine} · black cloth and green runner`,
    "Cover each 8 × 3 ft buffet table with a black cloth. Center the green runner lengthwise.");

  const multiple = plan.objects.filter((item) => item.kind === "chafer").length > 1;
  let dish = 0;
  for (const item of plan.objects) {
    if (item.kind === "carts") continue;
    const children = item.children ?? [];
    const quantity = item.quantity === null ? "Quantity needs review" : `${item.quantity} ${item.unit}`;
    if (item.kind === "chafer") {
      dish++;
      const pans = children.filter((child) => child.kind === "pan");
      const tools = children.filter((child) => child.kind === "utensils");
      const panSize = pans[0]?.panSize;
      const panInfo = panSize ? ` · ${pans.length} × ${panSize} ${pans.length === 1 ? "pan" : "pans"}` : "";
      add([{ ...item, children: pans }], "Chafer", multiple ? item.label : "Chafing dish & pans",
        item.quantity === 1 ? `1 chafer${panInfo}${perLine}` : quantity, item.description);
      if (tools.length) {
        const tongsOnly = tools.every((tool) => tool.contents.length === 1 && tool.contents[0].endsWith("tongs"));
        const matching = tools.length === 2 && tools[0].contents.length > 0 && tools[0].contents.join() === tools[1].contents.join();
        const summary = matching ? `2 black plates · ${tools[0].contents.join(" + ")} on each side` : "See utensil placement";
        add(tools, tongsOnly ? "Tongs" : "Tools", multiple ? `Utensils for dish ${dish}` : tongsOnly ? "Utensil plates & tongs" : "Utensil plates & tools",
          summary + perLine, matching ? summary + perLine : tools.map((tool) => tool.description).join(" "), true, `${item.id}-utensils`);
      }
    } else if (item.kind === "sauces") {
      const spoons = children.length;
      const service = spoons ? `1 long black plate · ${spoons} serving spoon${spoons === 1 ? "" : "s"}${perLine}` : quantity;
      add([item], "Sauces", "Sauce station", service,
        `${item.contents.join(", ")}. Use one spoon per sauce type for service. ${item.quantity === null ? "Confirm total containers and spoons with the kitchen." : "Keep additional containers and spoons for refills."}`);
    } else if (item.kind === "cold-platter" && (item.id === "cold-platter-dessert" || item.id === "cold-platter-veggie")) {
      const dessert = item.id === "cold-platter-dessert";
      if (dessert && mockup.dessertSupport) {
        table("dessert-support-table", "Round black cocktail table", `1 cocktail table${perLine}`,
          "Place the cocktail table at the end of the buffet for the dessert riser. Confirm clearance before setup.");
      }
      const tongs = children.find((child) => child.kind === "utensils")?.quantity;
      const platters = item.quantity === null ? quantity : `${item.quantity} ${dessert ? "dessert" : "cold"} platter${item.quantity === 1 ? "" : "s"} total`;
      add([item], dessert ? "Dessert" : "Veggies", dessert ? "Dessert platter & tongs" : "Veggie tray & tongs",
        tongs == null ? platters : `${platters} · ${tongs} tongs${perLine}`, item.description);
    } else {
      const detail = item.kind === "tier" && children.length ? children.map((tier) => tier.description).join(" ") : item.description;
      add([item], shortLabels[item.id] ?? item.label, item.label, quantity, detail);
    }
  }
  return rows;
}
