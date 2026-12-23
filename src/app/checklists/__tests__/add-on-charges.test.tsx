import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { EventFoodDelivery } from "@/lib/gotab/delivery";
import AddOnCharges, { additionalCharges } from "../AddOnCharges";

const checklist = { food: {}, entertainment: {} };
const food: EventFoodDelivery = {
  requestId: "req-1", eventId: "event-1", sourceType: "EVENT_HOST_ADDON", sourceKey: "addon:veggie-tray",
  foodName: "Veggie Tray", quantity: 2, panSize: "TRAY", status: "SENT", orderReference: "ticket-1",
  acceptedAt: "2027-01-06T00:10:00Z", updatedAt: "2027-01-06T00:10:00Z", error: null,
};

describe("additional charge estimate", () => {
  it("counts one charge per accepted request, not per ticket or latest checklist value", () => {
    const state = { ...checklist, food: { "veggie-tray": { quantity: "1", manualPrice: "" } } };
    const result = additionalCharges(state, [food, { ...food, orderReference: "ticket-2" },
      { ...food, requestId: "req-2", quantity: 1, sourceType: "VIP_ADDON" }]);
    expect(result.food).toHaveLength(2);
    expect(result.food[0].time).toBe("7:10 PM");
    expect(result).toMatchObject({ foodCents: 22500, totalCents: 22500, incomplete: false });
  });
  it("excludes initial food, VIP packages, refills, failed sends and test orders", () => {
    const excluded: Partial<EventFoodDelivery>[] = [
      { sourceType: "TRIPLESEAT_CONTRACT" }, { sourceType: "VIP_ADDON", sourceKey: "platter-wings" },
      { sourceType: "REFILL" }, { sourceKey: "addon:wing-refill-wings" }, { sourceType: undefined },
      { status: "QUEUED" }, { status: "DRY_RUN" }, { status: "FAILED" }, { error: "Needs review" }, { quantity: 0.5 },
    ];
    expect(additionalCharges(checklist, excluded.map((row, i) => ({ ...food, ...row, requestId: String(i) }))))
      .toMatchObject({ food: [], totalCents: 0, incomplete: true });
  });
  it("uses the most recent delivery status, even when history arrives out of order", () => {
    const cancelled = { ...food, status: "CANCELLED", updatedAt: "2027-01-06T00:15:00Z" };
    expect(additionalCharges(checklist, [cancelled, food]).totalCents).toBe(0);
  });
  it("uses stored entertainment rates, fractional hours, manual card prices and fixed prices", () => {
    const result = additionalCharges({ food: {}, entertainment: {
      bowling: { quantity: "1.5", selectedRateKey: "fri-sat", manualPrice: "" },
      "prepaid-drink-cards": { quantity: "3", selectedRateKey: "", manualPrice: "15.10" },
      "mini-golf": { quantity: "2", selectedRateKey: "", manualPrice: "" },
    } }, [food]);
    expect(result).toMatchObject({ entertainmentCents: 12330, totalCents: 27330, incomplete: false });
  });
  it("flags missing rates and food without a confirmed request instead of guessing", () => {
    expect(additionalCharges({ ...checklist, entertainment: { bowling: { quantity: "1", selectedRateKey: "", manualPrice: "" } } }, []))
      .toMatchObject({ incomplete: true, entertainment: [] });
    expect(additionalCharges({ ...checklist, food: { wings: { quantity: "1", manualPrice: "" } } }, []))
      .toMatchObject({ incomplete: true, food: [] });
  });
  it("shows read-only details and withholds totals if history is unavailable", () => {
    const props = { eventName: "Example party", charges: additionalCharges(checklist, [food]), historyLoaded: true };
    const html = renderToStaticMarkup(createElement(AddOnCharges, props));
    expect(html).toContain("View charges");
    expect(html).toContain("2 × Veggie Tray");
    expect(html).toContain("$75.00 per tray");
    expect(html).toContain("No payments taken");
    expect(html).not.toContain("<form");
    const offline = renderToStaticMarkup(createElement(AddOnCharges, { ...props, historyError: "Offline" }));
    expect(offline).toContain("Total not verified");
    expect(offline).not.toContain("$150.00");
    expect(renderToStaticMarkup(createElement(AddOnCharges, { ...props, historyLoaded: false }))).toContain("Loading food history");
  });
});
