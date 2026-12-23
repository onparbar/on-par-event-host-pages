import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { EventFoodDelivery } from "@/lib/gotab/delivery";
import { KitchenTickets } from "../KitchenTickets";

const item: EventFoodDelivery = {
  requestId: "order-1", eventId: "party", sourceKey: "addon:wings",
  sourceType: "REFILL", foodName: "Wings", quantity: 2, panSize: "HALF_PAN",
  status: "SENT", acceptedAt: "2027-01-05T22:35:00Z", updatedAt: "",
  orderReference: "saved-order", error: null,
};

function render(items?: EventFoodDelivery[], error?: string) {
  return renderToStaticMarkup(<KitchenTickets eventId="party" items={items} error={error} />);
}

describe("event KDS tickets", () => {
  it("uses saved routing, not menu names, and never includes another event", () => {
    const html = render([
      { ...item, requestId: "original", sourceType: "TRIPLESEAT_CONTRACT", foodName: "Wing Refill" },
      { ...item, requestId: "extra", sourceType: "EVENT_HOST_ADDON", status: "FAILED", acceptedAt: null },
      item,
      { ...item, eventId: "other", foodName: "Another party" },
    ]);
    expect(html).toMatch(/Event Food.*Wing Refill.*Event Add-Ons.*Delivery failed.*Event Refills.*2 × Wings · ½ pan.*GoTab accepted.*Jan 5, 5:35 PM/);
    expect(html).toContain("saved-order");
    expect(html).not.toMatch(/Another party|<button|<form/);
  });

  it("distinguishes VIP preorders from staff extras and flags missing sources", () => {
    const html = render([
      { ...item, sourceType: "VIP_ADDON", sourceKey: "platter-wings", foodName: "Original" },
      { ...item, sourceType: "VIP_ADDON", requestId: "extra", foodName: "Extra" },
      { ...item, sourceType: undefined, requestId: "legacy", foodName: "Legacy", status: "UNKNOWN" },
    ]);
    expect(html).toMatch(/Event Food.*Original.*Event Add-Ons.*Extra.*Event Refills.*No saved tickets.*Needs review.*Legacy.*Delivery not verified/);
  });

  it("does not present missing or failed history as zero orders", () => {
    expect(render([]).match(/No saved tickets/g)).toHaveLength(3);
    expect(render()).toContain("Ticket history unavailable");
    expect(render([], "Unable to load")).toContain("Unable to load");
    expect(render([], "Unable to load")).not.toContain("No saved tickets");
  });

  it("does not present the last update as a future release time", () => {
    expect(render([{ ...item, status: "SCHEDULED", updatedAt: "2027-01-04T20:00:00Z" }]))
      .toContain("Updated Jan 4, 3:00 PM");
  });
});
