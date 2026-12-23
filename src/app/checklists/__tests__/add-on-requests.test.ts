import { describe, expect, it } from "vitest";
import type { EventFoodDelivery } from "@/lib/gotab/delivery";
import { addOnRequests } from "../addOnRequests";

const base: EventFoodDelivery = {
  eventId: "77", requestId: "tray", sourceType: "EVENT_HOST_ADDON", sourceKey: "addon:veggie-tray",
  quantity: 1, foodName: "Veggie Tray", panSize: "TRAY", status: "SENT", orderReference: null,
  updatedAt: "2027-01-05T23:15:00Z", acceptedAt: null, error: null,
};

describe("add-on tracker", () => {
  it("uses request identity and source, not the food name or the current tab", () => {
    const result = addOnRequests("77", [
      base, { ...base, requestId: "original", sourceType: "TRIPLESEAT_CONTRACT" },
      { ...base, requestId: "another party", eventId: "78" },
      { ...base, requestId: "more", sourceType: "REFILL" },
    ], [base], { "workspace:request:tray:fulfilled": { employeeName: "Pat", completedAt: base.updatedAt } });
    expect(result.original.map((row) => row.requestId)).toEqual(["original"]);
    expect(result.open.map((row) => row.requestId)).toEqual(["more"]);
    expect(result.closed).toEqual([base]);
    expect(result.deliveries).toHaveLength(3);
  });

  it("keeps included VIP food out of repeat-order warnings", () => {
    const vip = { ...base, eventId: "vip-77", sourceType: "VIP_ADDON" as const };
    const result = addOnRequests("vip-77", [vip, { ...vip, sourceKey: "booking", requestId: "included" }]);
    expect(result.open).toEqual([vip]);
    expect(result.original).toHaveLength(1);
  });

  it("shows an immediate response without presenting incomplete totals or reverting to an older status", () => {
    const initial = addOnRequests("77", null, [base]);
    expect(initial.deliveries).toBeNull();
    expect(initial.open).toEqual([base]);
    const older = { ...base, status: "SENDING", updatedAt: "2027-01-05T23:14:00Z" };
    expect(addOnRequests("77", [older], [base]).open).toEqual([base]);
    expect(addOnRequests("77", [{ ...base, status: "CANCELLED" }], [base]).open).toEqual([]);
  });

  it("keeps unverified requests in view but excludes failed and test tickets from open counts", () => {
    const rows = ["QUEUED", "HELD", "UNKNOWN", "FAILED", "DRY_RUN"].map((status) => ({ ...base, requestId: status, status }));
    const result = addOnRequests("77", rows);
    expect(result.open).toEqual(rows.slice(0, 3));
    expect(result.closed).toEqual(rows.slice(3));
  });
});
