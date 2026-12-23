import { beforeEach, describe, expect, it, vi } from "vitest";
import { createElement, type ComponentProps, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import AddOnQuickOrder, { type QuickOrderInput, type QuickOrderResult } from "../AddOnQuickOrder";
import type { EventFoodDelivery } from "@/lib/gotab/delivery";

const hooks = vi.hoisted(() => ({ index: 0, order: null as QuickOrderInput | null, result: null as QuickOrderResult | "sending" | null, effects: [] as Array<() => void>, setters: [] as ReturnType<typeof vi.fn>[], category: null as QuickOrderInput["category"] | null, confirmed: "" }));
vi.mock("react", async (original) => ({ ...await original<typeof import("react")>(),
  useEffect: (effect: () => void) => { hooks.effects.push(effect); },
  useRef: (current: unknown) => ({ current }),
  useState: (initial: unknown) => {
    const index = hooks.index++;
    const setter = vi.fn();
    hooks.setters[index] = setter;
    const state = [hooks.order, hooks.result, initial, hooks.category, initial, hooks.confirmed];
    return [index < state.length ? state[index] : initial, setter];
  },
}));

function render(errorMessage = "", props: Partial<ComponentProps<typeof AddOnQuickOrder>> = {}) {
  hooks.index = 0;
  const onSubmit = vi.fn(async () => "accepted" as const);
  const html = renderToStaticMarkup(createElement(AddOnQuickOrder, { eventName: "Redacted party", eventDate: "2026-11-03", disabled: false, isItemLocked: () => false, onSubmit, errorMessage, ...props }));
  expect(onSubmit).not.toHaveBeenCalled();
  return html;
}
beforeEach(() => {
  hooks.order = { category: "food", key: "wings", quantity: "1", panSize: "", notes: "", selectedRateKey: "sun-thu", manualPrice: "" };
  hooks.category = null;
  hooks.confirmed = "";
  hooks.result = null;
  hooks.effects = [];
  hooks.setters = [];
});

function findElement(node: unknown, type: string, key?: string): ReactElement<{ onClick: () => void; onSubmit: (event: { preventDefault: () => void }) => void }> | null {
  if (!node || typeof node !== "object") return null;
  if (Array.isArray(node)) { for (const child of node) { const found = findElement(child, type, key); if (found) return found; } return null; }
  const element = node as ReactElement<{ children?: unknown; onClick: () => void; onSubmit: (event: { preventDefault: () => void }) => void }>;
  if (element.type === type && (!key || element.key === key)) return element;
  return findElement(element.props?.children, type, key);
}

const open: EventFoodDelivery = { requestId: "req-1", eventId: "event-1", sourceKey: "addon:wings", foodName: "Wings", quantity: 2, panSize: "", status: "SENT", orderReference: null, acceptedAt: "2027-01-05T23:01:00Z", updatedAt: "2027-01-05T23:01:00Z", error: null };

describe("quick-order modal feedback", () => {
  it.each(["error", "uncertain"] as const)("keeps the actual %s reason visible inside the modal", (result) => {
    hooks.result = result;
    const html = render("A newer saved version exists. Reload before ordering.");
    expect(html).toContain('role="alert">A newer saved version exists. Reload before ordering.</p>');
    expect(html).toContain('aria-labelledby="quick-order-title"');
    if (result === "uncertain") {
      expect(html).toContain("Do not submit again until the saved order has been checked.");
      expect(html).not.toContain("Submit to Kitchen");
    }
  });
  it.each(["accepted", "pending", "uncertain"] as const)("offers Done, not another Submit, after %s", (result) => {
    hooks.result = result;
    const html = render();
    expect(html).toContain(">Done</button>");
    expect(html).not.toContain('type="submit"');
    if (result === "pending") expect(html).toContain("Do not submit this order again.");
  });
  it("distinguishes an entertainment record save from kitchen or reservation confirmation", () => {
    hooks.order = { ...hooks.order!, category: "entertainment", key: "mini-golf", quantity: "20" };
    hooks.result = "accepted";
    const html = render();
    expect(html).toContain("Add-on saved");
    expect(html).toContain("No kitchen order or entertainment reservation was sent.");
    expect(html).not.toContain("GoTab accepted");
  });
  it("does not offer a third-pan choice for fries", () => {
    hooks.order = { ...hooks.order!, key: "fry-platters" };
    const html = render();
    expect(html).toContain('<option value="1/2">1/2 pan</option>');
    expect(html).not.toContain('<option value="1/3">1/3 pan</option>');
  });
  it("keeps partial-hour entry and its exact quantity visible", () => {
    hooks.order = { ...hooks.order!, category: "entertainment", key: "bowling", quantity: "1.25" };
    const html = render();
    expect(html).toContain('inputMode="decimal"');
    expect(html).toContain('value="1.25"');
    expect(html).toContain('aria-label="Decimal point"');
  });
  it("replaces the initial one on first keypad press instead of appending another digit", () => {
    hooks.index = 0;
    const tree = AddOnQuickOrder({ eventName: "Redacted party", eventDate: "2027-01-05", disabled: false, isItemLocked: () => false, onSubmit: async () => "accepted" });
    findElement(tree, "button", "9")!.props.onClick();
    expect(hooks.setters[0].mock.calls[0][0](hooks.order)).toEqual({ ...hooks.order, quantity: "9" });
  });
  it("keeps the bar selector available when no bar is verified", () => {
    hooks.category = "refills";
    hooks.order = null;
    const html = render("", { contractFood: ["Wings platter"] });
    expect(html).toContain("Confirm bar with contract");
    expect(html.match(/<option /g)).toHaveLength(3);
    expect(html).not.toContain("Included bar");
  });
  it("opens additional entertainment quantities at the saved rate without changing prior totals", () => {
    hooks.index = 0; hooks.order = null;
    hooks.category = "entertainment";
    const tree = AddOnQuickOrder({ eventName: "Redacted party", eventDate: "2026-11-03", disabled: false, isItemLocked: () => false, onSubmit: async () => "accepted", existingEntertainment: {
      bowling: { quantity: "2", selectedRateKey: "fri-sat", manualPrice: "" },
      "prepaid-drink-cards": { quantity: "10", selectedRateKey: "", manualPrice: "20.00" },
    } });
    findElement(tree, "button", "bowling")!.props.onClick();
    expect(hooks.setters[0]).toHaveBeenLastCalledWith(expect.objectContaining({ key: "bowling", quantity: "1", selectedRateKey: "fri-sat" }));
    findElement(tree, "button", "prepaid-drink-cards")!.props.onClick();
    expect(hooks.setters[0]).toHaveBeenLastCalledWith(expect.objectContaining({ key: "prepaid-drink-cards", quantity: "1", manualPrice: "20.00" }));
  });
  it("shows date-sensitive entertainment prices and saved rates without unlocking a pending order", () => {
    hooks.category = "entertainment";
    hooks.order = null;
    const html = render("", { eventDate: "2027-01-09", isItemLocked: (key) => key === "bowling", existingEntertainment: { darts: { quantity: "2", selectedRateKey: "sun-thu", manualPrice: "" } } });
    expect(html).toContain("Bowling</b><small>$40 / hour");
    expect(html).toContain("Darts</b><small>$30 / hour");
    expect(html).toContain("Mini Golf</b><small>$9 / guest");
    expect(html).toContain("Prepaid Drink Cards</b><small>Set card value");
    expect(html.split("</button>").find((button) => button.includes("<b>Bowling</b>"))).toContain('disabled=""');
    expect(html.split("</button>").find((button) => button.includes("<b>Mini Golf</b>"))).not.toContain('disabled=""');
  });
  it("requires confirming an accepted open request, including on keyboard submit, and invalidates approval on new repeats", () => {
    const html = render("", { openRequests: [open] });
    expect(html).toContain("This is a separate request");
    expect(html).toContain("2 × Wings · GoTab accepted · 6:01 PM");
    expect(html).toMatch(/type="submit"[^>]*disabled/);
    function trySubmit() {
      hooks.index = 0;
      const onSubmit = vi.fn(async () => "accepted" as const);
      const tree = AddOnQuickOrder({ eventName: "Redacted party", eventDate: "2027-01-05", disabled: false, isItemLocked: () => false, openRequests: [open], onSubmit });
      findElement(tree, "form")!.props.onSubmit({ preventDefault: vi.fn() });
      return onSubmit;
    }
    expect(trySubmit()).not.toHaveBeenCalled();
    hooks.confirmed = "req-1";
    expect(trySubmit()).toHaveBeenCalledWith(hooks.order);
    expect(render("", { openRequests: [open, { ...open, requestId: "req-2" }] })).toMatch(/type="submit"[^>]*disabled/);
  });
  it.each(["QUEUED", "SENDING", "HELD", "UNKNOWN"])("won’t repeat an unverified %s request", (status) => {
    const html = render("", { openRequests: [{ ...open, status }] });
    expect(html).not.toContain("This is a separate request");
    expect(html).toMatch(/type="submit"[^>]*disabled/);
  });
  it("doesn’t confuse a paid platter with its bar refill", () => {
    const html = render("", { openRequests: [{ ...open, sourceKey: "addon:wing-refill-wings" }] });
    expect(html).not.toContain("This is a separate request");
    expect(html).not.toMatch(/type="submit"[^>]*disabled/);
    expect(html).toContain("Send 1 × Wings to kitchen");
    expect(html.match(/aria-label="Set quantity to /g)).toHaveLength(5);
  });
  it("keeps the existing entertainment rate and card price read-only", () => {
    hooks.order = { ...hooks.order!, category: "entertainment", key: "bowling", selectedRateKey: "fri-sat" };
    let html = render("", { existingEntertainment: { bowling: { quantity: "2", selectedRateKey: "fri-sat", manualPrice: "" } } });
    expect(html).toContain('Rate</span><select disabled=""');
    expect(html).toContain("Uses the existing event rate.");
    hooks.order = { ...hooks.order!, key: "prepaid-drink-cards", manualPrice: "20.00" };
    html = render("", { existingEntertainment: { "prepaid-drink-cards": { quantity: "10", selectedRateKey: "", manualPrice: "20.00" } } });
    expect(html).toContain('step="0.01" disabled=""');
    expect(html).toContain("Uses the existing price per card.");
  });
  it.each(["accepted", "error", "uncertain"] as const)("updates an open pending dialog only from the polled %s result", (settled) => {
    hooks.result = "pending";
    const getItemResult = vi.fn(() => settled);
    render("", { getItemResult });
    hooks.effects.forEach((effect) => effect());
    expect(getItemResult).toHaveBeenCalledExactlyOnceWith("wings");
    expect(hooks.setters[1]).toHaveBeenCalledExactlyOnceWith(settled);
  });
  it.each([null, "pending"] as const)("does not infer acceptance from an unlocked item or unsettled poll: %s", (pending) => {
    hooks.result = "pending";
    render("", { getItemResult: () => pending, isItemLocked: () => false });
    hooks.effects.forEach((effect) => effect());
    expect(hooks.setters[1]).not.toHaveBeenCalled();
  });
});
