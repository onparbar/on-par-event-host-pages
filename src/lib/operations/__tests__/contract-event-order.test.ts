import { describe, expect, it } from "vitest";
import { parseContractDocument, validateStoredContractDocument } from "../contract-document";
import { EVENT_ORDER_MENU_COMPONENT, EVENT_ORDER_MENU_EXPECTED as expected, EVENT_ORDER_MENU_HTML as html, EVENT_ORDER_MENU_ROWS } from "./fixtures/event-order-menu";

describe("verified newer EVENT ORDER menu structure", () => {
  it("preserves group, primary and continuation rows in source order without calculating quantities", () => {
    const result = parseContractDocument(html, expected)!;
    expect(result.poc).toEqual({ name: "Pat Example", email: "poc@example.test", phone: "(937) 555-0100" });
    expect(result.sections).toEqual([{ title: "Menu selections", items: [
      { quantity: null, description: ["Food packages"] }, { quantity: "150", description: ["The Full Course | Taco Bar - Food + Beverage"] },
      { quantity: null, description: ["Lunch package."] }, { quantity: null, description: ["Soft drinks included."] },
      { quantity: null, description: ["Entertainment"] }, { quantity: "16", description: ["Duckpin Bowling per hour, per lane"] },
      { quantity: null, description: ["*6 people per lane"] }, { quantity: null, description: ["8 lanes for 2 hours"] },
      { quantity: null, description: ["Additional items"] }, { quantity: "4", description: ["Assorted Desserts"] }, { quantity: null, description: ["Eight assorted treats."] },
    ] }]);
    expect(result.needsReview).toBe(true);
    expect(result.drinkCards).toEqual([{ quantity: 150, valueCents: 1500 }]);
    expect(JSON.stringify(result)).not.toMatch(/CANARY|\$15|937-555-0199|sales@|https?:|mailto:|<table/);
    expect(validateStoredContractDocument(result, expected)).toEqual(result);
  });

  it("takes card values only from visible descriptions and revalidates the stored numeric fields", () => {
    const input = html.replace("Includes a $15 preloaded drink card for each guest.", '<span hidden>$50 drink cards</span>')
      .replace("BILLING_PRICE_CANARY $25.00", "$25 Drink Cards");
    const result = parseContractDocument(input, expected)!;
    expect(result.drinkCards).toEqual([]);
    const card = { quantity: 4, valueCents: 750, extra: "PRIVATE" };
    expect(validateStoredContractDocument({ ...result, drinkCards: [card] }, expected)?.drinkCards).toEqual([{ quantity: 4, valueCents: 750 }]);
    for (const invalid of [{ quantity: -1 }, { quantity: 1.1 }, { valueCents: "$50" }, { valueCents: 0 }]) {
      expect(validateStoredContractDocument({ ...result, drinkCards: [{ ...card, ...invalid }] }, expected)).toBeNull();
    }
  });

  it("does not enable class-only menu rows on an old contract or an unknown component/header", () => {
    expect(parseContractDocument(html.replace("EVENT ORDER", "EVENT CONTRACT"), expected)).toBeNull();
    expect(parseContractDocument(html.replace('data-doc-component-type="menu_selections"', 'data-doc-component-type="custom_menu"'), expected)).toBeNull();
    expect(parseContractDocument(html.replace("MENU SELECTIONS", "CUSTOM MENU"), expected)).toBeNull();
  });

  it("rejects multiple menu components, tables and contradictory identity", () => {
    expect(parseContractDocument(html.replace(EVENT_ORDER_MENU_COMPONENT, EVENT_ORDER_MENU_COMPONENT + EVENT_ORDER_MENU_COMPONENT), expected)).toBeNull();
    const extraTable = EVENT_ORDER_MENU_COMPONENT.replace('</div></div>', '<table class="line_item_table"><tbody></tbody></table></div></div>');
    expect(parseContractDocument(html.replace(EVENT_ORDER_MENU_COMPONENT, extraTable), expected)).toBeNull();
    expect(parseContractDocument(html.replace("events/12345/", "events/54321/"), expected)).toBeNull();
    expect(parseContractDocument(html.replace("Thursday, December 10, 2026", "Thursday, December 11, 2026"), expected)).toBeNull();
  });

  it("does not infer a quantity from continuation text or an invalid source quantity", () => {
    const source = html.replace('<td class="qty">16</td>', '<td class="qty">UNKNOWN_QUANTITY</td>');
    const result = parseContractDocument(source, expected)!;
    expect(result.sections[0].items.some((item) => item.description.includes("Duckpin Bowling per hour, per lane"))).toBe(false);
    expect(result.sections[0].items.find((item) => item.description.includes("8 lanes for 2 hours"))?.quantity).toBeNull();
    expect(result.needsReview).toBe(true);
  });

  it("does not read price-only, hidden, scripted or malformed menu cells", () => {
    const hostile = '<tr><td class="qty">1</td><td class="description"><span hidden>HIDDEN_CANARY</span><script>SCRIPT_CANARY</script>Reserved activity</td><td class="price">PRICE_CANARY</td></tr><tr><td class="price">ONLY_PRICE_CANARY</td><td class="grand_total">ONLY_TOTAL_CANARY</td></tr><tr><td class="qty">2</td><td>UNKNOWN_SHAPE_CANARY</td></tr>';
    const result = parseContractDocument(html.replace(EVENT_ORDER_MENU_ROWS, EVENT_ORDER_MENU_ROWS + hostile), expected)!;
    expect(result.sections[0].items.at(-1)).toEqual({ quantity: "1", description: ["Reserved activity"] });
    expect(JSON.stringify(result)).not.toContain("CANARY");
    expect(result.needsReview).toBe(true);
  });

  it("counts group and continuation rows against the item and line bounds", () => {
    const group = '<tr><td></td><td><strong>Group</strong></td><td></td><td></td></tr>';
    expect(parseContractDocument(html.replace(EVENT_ORDER_MENU_ROWS, group.repeat(201)), expected)).toBeNull();
    const continuation = '<tr><td class="qty"></td><td class="description">Continuation</td></tr>';
    expect(parseContractDocument(html.replace(EVENT_ORDER_MENU_ROWS, continuation.repeat(201)), expected)).toBeNull();
    const lines = '<tr><td class="qty">1</td><td class="description">' + "<p>Detail</p>".repeat(401) + "</td></tr>";
    expect(parseContractDocument(html.replace(EVENT_ORDER_MENU_ROWS, lines), expected)).toBeNull();
  });
});
