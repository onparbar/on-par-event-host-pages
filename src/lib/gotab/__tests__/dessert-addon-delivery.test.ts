import { beforeAll, describe, expect, it, vi } from "vitest";
import { generateKitchenChecklist } from "@/lib/kitchen/rules";
import { translateEventHostFoodAddOns } from "@/lib/kitchen/addons";
import { projectKitchenChecklist } from "../project-kitchen";
import { normalizeEventFoodItem, type EventFoodProductMapping, type GoTabKdsPreview, type NormalizedEventFoodItem } from "../event-food";

vi.mock("server-only", () => ({}));

let synchronize: typeof import("../sync-event-food").synchronizeKitchenLiveAddOnsToEventFood;
let processDispatches: typeof import("../worker").processGoTabDispatches;
beforeAll(async () => {
  ({ synchronizeKitchenLiveAddOnsToEventFood: synchronize } = await import("../sync-event-food"));
  ({ processGoTabDispatches: processDispatches } = await import("../worker"));
});

const submittedAt = "2026-12-04T17:00:00.000Z";
const event = {
  eventId: 99999041, eventName: "Synthetic dessert add-on test", localDate: "2026-12-04",
  guestCount: 20, status: "DEFINITE", room: "Synthetic room", startTime: "6:00 PM", selections: [],
};
const mapping: EventFoodProductMapping = {
  id: "synthetic-dessert-mapping", canonicalProductKey: "addon:dessert-platter",
  displayName: "Dessert Platter", aliases: [], panSize: "TRAY", preparationStation: "COLD_PREP",
  gotabProductUuid: "synthetic-dessert-product", verifiedAt: submittedAt,
};
const env = {
  GOTAB_API_ACCESS_ID: "synthetic-id", GOTAB_API_ACCESS_SECRET: "synthetic-secret",
  GOTAB_LOCATION_UUID: "synthetic-location", GOTAB_EVENT_SPOT_UUID: "synthetic-spot",
  GOTAB_EVENT_FOOD_SPOT_UUID: "synthetic-food-spot", GOTAB_EVENT_REFILL_SPOT_UUID: "synthetic-refill-spot",
  GOTAB_EVENT_CUSTOMER_PHONE: "+12025550141", GOTAB_WEBHOOK_SECRET: "synthetic-webhook",
  EVENT_KDS_ENABLED: "true", EVENT_KDS_DRY_RUN: "false", EVENT_KDS_DEFAULT_PREP_LEAD_MINUTES: "60", EVENT_HOST_REVIEW_ONLY: "false",
};

function dessertChecklist(quantity: number, panSize?: "1/3" | "1/2") {
  const live = translateEventHostFoodAddOns({ "dessert-platter": { quantity, ...(panSize ? { panSize } : {}) } }, submittedAt);
  return { ...generateKitchenChecklist(event, undefined, live), sections: [] };
}

function memoryQueue() {
  const entries = new Map<string, { request: NormalizedEventFoodItem; preview: GoTabKdsPreview; status: string }>();
  const storage = {
    listMappings: vi.fn().mockResolvedValue([{
      id: mapping.id, canonical_product_key: mapping.canonicalProductKey, display_name: mapping.displayName,
      aliases: mapping.aliases, pan_size: mapping.panSize, preparation_station: mapping.preparationStation,
      gotab_product_uuid: mapping.gotabProductUuid, mapping_status: "VERIFIED", verified_at: mapping.verifiedAt,
    }]),
    listContractFoodRequests: vi.fn().mockResolvedValue([]),
    saveProjectionExceptions: vi.fn().mockResolvedValue(undefined),
    enqueueRequest: vi.fn().mockImplementation(async (request: NormalizedEventFoodItem, preview: GoTabKdsPreview) => {
      const duplicate = entries.has(request.idempotencyKey);
      if (!duplicate) entries.set(request.idempotencyKey, { request, preview, status: "QUEUED" });
      return { request_id: request.id, duplicate };
    }),
    claimDueDispatches: vi.fn().mockImplementation(async (_worker: string, _limit: number, requestIds: string[]) => {
      return [...entries.values()].filter((entry) => entry.status === "QUEUED" && requestIds.includes(entry.request.id)).map((entry) => {
        entry.status = "SENDING";
        return { id: `${entry.request.id}-dispatch`, request_id: entry.request.id,
          idempotency_key: entry.request.idempotencyKey, action: "DISPATCH", status: "SENDING",
          attempt_count: 1, sanitized_payload: entry.preview };
      });
    }),
    getDispatchRequestContext: vi.fn().mockResolvedValue({ event_id: String(event.eventId), source_type: "EVENT_HOST_ADDON", source_record_id: "addon:dessert-platter" }),
    getKitchenFoodRunner: vi.fn().mockResolvedValue(null),
    finishDispatch: vi.fn().mockImplementation(async (id: string, result: { status: string }) => {
      const entry = [...entries.values()].find((value) => `${value.request.id}-dispatch` === id);
      if (entry) entry.status = result.status;
    }),
  };
  return { entries, storage };
}

describe("dessert platter add-on delivery", () => {
  it.each([1, 2, 10])("projects %s purchased dessert platters to the exact verified tray product", (quantity) => {
    const checklist = dessertChecklist(quantity);
    const before = structuredClone(checklist);
    const result = projectKitchenChecklist(checklist, [mapping], {
      sourceVersion: 17, sourceType: "EVENT_HOST_ADDON", submittedAt, requesterName: "Synthetic runner",
    });
    expect(result.exceptions).toEqual([]);
    expect(result.requests).toHaveLength(1);
    expect(result.requests[0]).toMatchObject({
      eventId: String(event.eventId), sourceRecordId: "addon:dessert-platter", sourceType: "EVENT_HOST_ADDON",
      canonicalProductKey: mapping.canonicalProductKey, gotabProductUuid: mapping.gotabProductUuid,
      quantity, panSize: "TRAY", selectedPanSize: null, preparationStation: "COLD_PREP",
      approvalStatus: "APPROVED", dispatchStatus: "QUEUED_FOR_KITCHEN", requesterName: "Synthetic runner",
      foodServiceAt: submittedAt, prepDueAt: submittedAt,
    });
    expect(checklist).toEqual(before);
    expect(checklist.liveFoodAddOns[0].unit).toBe("platters");
  });

  it("keeps missing, wrong-pan and alias-only dessert products unmapped", () => {
    for (const mappings of [[], [{ ...mapping, panSize: "NOT_APPLICABLE" as const }],
      [{ ...mapping, canonicalProductKey: "another-dessert", aliases: ["Dessert Platter"] }]]) {
      const result = projectKitchenChecklist(dessertChecklist(2), mappings, { sourceVersion: 17, sourceType: "EVENT_HOST_ADDON", submittedAt });
      expect(result.requests).toEqual([]);
      expect(result.exceptions).toEqual([expect.objectContaining({ itemKey: "addon:dessert-platter", reason: "A verified GoTab product mapping is required." })]);
    }
  });

  it.each(["MAPPED", "DISABLED", "NEEDS_MAPPING"])("does not enqueue a dessert product with unverified stored status %s", async (status) => {
    const { storage } = memoryQueue();
    const [storedMapping] = await storage.listMappings();
    storage.listMappings.mockResolvedValue([{ ...storedMapping, mapping_status: status }]);
    const result = await synchronize(dessertChecklist(2), {
      sourceVersion: 17, changedSourceKeys: ["dessert-platter"], sourceType: "EVENT_HOST_ADDON",
      storage: storage as never, env,
    });
    expect(result).toMatchObject({ requestCount: 0, exceptionCount: 1, requestIds: [] });
    expect(storage.enqueueRequest).not.toHaveBeenCalled();
    expect(storage.saveProjectionExceptions).toHaveBeenCalledWith(expect.objectContaining({
      exceptions: [expect.objectContaining({ itemKey: "addon:dessert-platter", reason: "A verified GoTab product mapping is required." })],
    }));
  });

  it.each(["1/2", "1/3"] as const)("does not silently turn an explicit %s dessert pan into a tray", (panSize) => {
    const result = projectKitchenChecklist(dessertChecklist(2, panSize), [mapping], { sourceVersion: 17, sourceType: "EVENT_HOST_ADDON", submittedAt });
    expect(result.requests).toEqual([]);
    expect(result.exceptions).toHaveLength(1);
    const row = dessertChecklist(2, panSize).liveFoodAddOns[0];
    expect(() => normalizeEventFoodItem({ key: row.itemKey, ...row }, {
      id: "synthetic-bad-pan", eventId: String(event.eventId), tripleseatEventId: String(event.eventId), tripleseatBookingId: null,
      sourceType: "EVENT_HOST_ADDON", sourceRecordId: row.itemKey, sourceVersion: 17, originalSourceName: row.foodName,
      eventName: event.eventName, eventArea: event.room, foodServiceAt: submittedAt, prepDueAt: submittedAt,
      requesterName: "Synthetic runner", requestNotes: null, dietaryNotes: null, allergyNotes: null,
    }, mapping)).toThrow("does not match the mapped pan-size behavior");
  });

  it.each(["addon:wings", "addon:chicken-tenders", "dessert-platter", "addon:another-dessert"])("does not infer tray packaging for another platter key: %s", (key) => {
    const item = { key, foodName: "Another platter", description: "Synthetic only", quantity: 2,
      unit: "platters", numberOfPans: null, panSize: null };
    const result = normalizeEventFoodItem(item, {
      id: `synthetic-${key}`, eventId: String(event.eventId), tripleseatEventId: String(event.eventId), tripleseatBookingId: null,
      sourceType: "EVENT_HOST_ADDON", sourceRecordId: key, sourceVersion: 17, originalSourceName: item.foodName,
      eventName: event.eventName, eventArea: event.room, foodServiceAt: submittedAt, prepDueAt: submittedAt,
      requesterName: null, requestNotes: null, dietaryNotes: null, allergyNotes: null,
    }, { ...mapping, canonicalProductKey: key, panSize: "NOT_APPLICABLE" });
    expect(result.panSize).toBe("NOT_APPLICABLE");
    expect(result.quantity).toBe(2);
  });

  it("enqueues an immediate tray, dispatches through the fake KDS client, and keeps repeat version identity stable", async () => {
    const { entries, storage } = memoryQueue();
    const options = { sourceVersion: 17, changedSourceKeys: ["dessert-platter"], sourceType: "EVENT_HOST_ADDON" as const,
      requesterName: "Synthetic runner", storage: storage as never, env };
    const first = await synchronize(dessertChecklist(2), options);
    expect(first).toMatchObject({ requestCount: 1, exceptionCount: 0, duplicateCount: 0 });
    expect(storage.enqueueRequest).toHaveBeenCalledWith(expect.objectContaining({ quantity: 2, panSize: "TRAY" }),
      expect.objectContaining({ product: "Dessert Platter", quantity: 2, panSize: "TRAY", preparationStation: "COLD_PREP" }), "EVENT_HOST_ADDON_SAVE", { immediate: true });
    const createEventFoodTab = vi.fn().mockResolvedValue({ tabUuid: "synthetic-tab", orderUuid: "synthetic-order", itemUuid: "synthetic-item" });
    const processed = await processDispatches({ storage: storage as never, client: { createEventFoodTab }, env, requestIds: first.requestIds });
    expect(processed).toMatchObject({ claimed: 1, sent: 1, failed: 0, held: 0 });
    expect(createEventFoodTab).toHaveBeenCalledWith(expect.objectContaining({ quantity: 2, productUuid: mapping.gotabProductUuid }));
    expect(storage.finishDispatch).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ status: "SENT" }));
    const originalKey = [...entries.keys()][0];
    const repeat = await synchronize(dessertChecklist(2), options);
    expect(repeat).toMatchObject({ requestCount: 1, exceptionCount: 0, duplicateCount: 1, requestIds: first.requestIds });
    expect([...entries.keys()]).toEqual([originalKey]);
    const repeatedWorker = await processDispatches({ storage: storage as never, client: { createEventFoodTab }, env, requestIds: repeat.requestIds });
    expect(repeatedWorker.claimed).toBe(0);
    expect(createEventFoodTab).toHaveBeenCalledOnce();
  });
});
