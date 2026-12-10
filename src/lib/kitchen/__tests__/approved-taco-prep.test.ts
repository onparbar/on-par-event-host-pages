import { describe, expect, it } from "vitest";
import { approvedTacoPrepConfig } from "../approved-taco-prep";
import { KITCHEN_RULE_CONFIG } from "../config";
import { generateKitchenChecklist, getTacoBatchCount } from "../rules";
import { createMemoryKitchenStorage, SupabaseKitchenStorage } from "../storage";
import type { KitchenChecklist, KitchenSourceEvent } from "../types";

// Operational fields from the approved contract only: no contact, billing, or document data.
export const REDACTED_LEXIS_TACO_650: KitchenSourceEvent = {
  eventId: "61201200",
  bookingId: "57706879",
  eventName: "Redacted full-facility Taco Bar event",
  localDate: "2026-12-16",
  localDateVerified: true,
  startTime: "2026-12-16T15:00:00-05:00",
  endTime: "2026-12-16T19:00:00-05:00",
  guestCount: 650,
  status: "TENTATIVE",
  statusVerified: false,
  room: "Entire Facility",
  selections: [
    {
      name: "The Front Nine | TACO BAR- Food OnlyGuaranteed seating accommodations for 2 hours. Soft drinks included",
      quantity: 650,
      sourceId: "408111242",
      sourceCategory: "Food Packages",
      isFood: true,
    },
    {
      name: "Assorted DesertsA shareable assortment of eight sweet treats, featuring a delicious mix of rich, fruity, and classic dessert favorites.",
      quantity: 10,
      sourceId: "426307181",
      sourceCategory: "Food Platters",
      isFood: true,
    },
  ],
  foodNotes: [],
  specialNotes: ["Needs Review: Tripleseat booking contract data could not be verified. Review the source event."],
  sourceUpdatedAt: "2026-12-04T16:37:00-05:00",
  sourceState: "fresh",
};

function source(overrides: Partial<KitchenSourceEvent> = {}): KitchenSourceEvent {
  return { ...structuredClone(REDACTED_LEXIS_TACO_650), ...overrides };
}

function row(checklist: KitchenChecklist, key: string) {
  return checklist.sections.flatMap((section) => section.rows).find((item) => item.key === key);
}

describe("approved 650-guest Taco Bar prep", () => {
  it("adds only the exact approved 650-guest/27-batch case without extending the original table", () => {
    const original = structuredClone(KITCHEN_RULE_CONFIG);
    const config = approvedTacoPrepConfig(source());
    expect(config?.ruleVersion).toBe("ope-kitchen-2026-12-02.1-lexis-650-27");
    expect(config?.taco.bands).toEqual([
      ...KITCHEN_RULE_CONFIG.taco.bands,
      { minGuests: 650, maxGuests: 650, batches: 27 },
    ]);
    expect(getTacoBatchCount(650, config!)).toBe(27);
    expect(getTacoBatchCount(243, config!)).toBeNull();
    expect(getTacoBatchCount(649, config!)).toBeNull();
    expect(getTacoBatchCount(651, config!)).toBeNull();
    expect(getTacoBatchCount(650)).toBeNull();
    expect(KITCHEN_RULE_CONFIG).toEqual(original);
  });

  it("accepts the same source identity represented by numeric IDs, not by the event title", () => {
    expect(approvedTacoPrepConfig(source({ eventId: 61201200, bookingId: 57706879, eventName: "Renamed event" })))
      .not.toBeNull();
  });

  const rejectedSources: [string, Partial<KitchenSourceEvent>][] = [
    ["another event", { eventId: "61201201" }],
    ["another booking", { bookingId: "57706880" }],
    ["a missing booking", { bookingId: null }],
    ["another date", { localDate: "2026-12-17" }],
    ["an unverified date", { localDateVerified: false }],
    ["649 guests", { guestCount: 649 }],
    ["651 guests", { guestCount: 651 }],
    ["a missing headcount", { guestCount: null }],
    ["a VIP booking", { vipBooking: {} as NonNullable<KitchenSourceEvent["vipBooking"]> }],
    ["no food", { selections: [] }],
    ["an unmarked Taco selection", { selections: [{ name: "Taco Bar", quantity: 650, isFood: true }] }],
    ["a different package", { selections: [{ name: "The Full Course | TACO BAR", quantity: 650, isFood: true }] }],
    ["a Wing Bar", { selections: [{ name: "The Front Nine | WING BAR", quantity: 650, isFood: true }] }],
    ["a combined Taco and Wing Bar", { selections: [{ name: "The Front Nine | TACO BAR and WING BAR", quantity: 650, isFood: true }] }],
    ["a missing portion count", { selections: [{ ...REDACTED_LEXIS_TACO_650.selections[0], quantity: undefined }] }],
    ["a conflicting portion count", { selections: [{ ...REDACTED_LEXIS_TACO_650.selections[0], quantity: 649 }] }],
    ["a non-food selection", { selections: [{ ...REDACTED_LEXIS_TACO_650.selections[0], isFood: false }] }],
    ["duplicate Taco selections", { selections: [REDACTED_LEXIS_TACO_650.selections[0], REDACTED_LEXIS_TACO_650.selections[0]] }],
    ["an additional bar", { selections: [...REDACTED_LEXIS_TACO_650.selections, { name: "Wing Bar", quantity: 650, isFood: true }] }],
  ];

  it.each(rejectedSources)("does not apply the approval to %s", (_label, overrides) => {
    expect(approvedTacoPrepConfig(source(overrides))).toBeNull();
  });

  it("uses all original per-batch, pan, timing and serving rules and retains ten dessert platters", () => {
    const event = source();
    const original = structuredClone(event);
    const checklist = generateKitchenChecklist(event, approvedTacoPrepConfig(event)!);
    const expected = [
      ["taco-beef", 135, "pounds", 27, "1/3"],
      ["taco-chicken", 135, "pounds", 54, "1/3"],
      ["taco-black-beans", 27, "recipes", 54, "1/3"],
      ["taco-tortillas", 82, "packs", null, null],
      ["taco-lettuce-wraps", 650, "wraps", null, null],
      ["taco-cold-sides", 27, "complete sets", null, null],
      ["dessert-platter", 10, "pretzel plates", 10, null],
    ];
    for (const [key, quantity, unit, numberOfPans, panSize] of expected) {
      expect(row(checklist, String(key))).toMatchObject({ quantity, unit, numberOfPans, panSize });
    }
    expect(checklist.sections.flatMap((section) => section.rows)).toHaveLength(7);
    expect(checklist.chafingDishes).toEqual({ bars: 4, hotPlatters: 0, total: 4 });
    expect(checklist.timing).toEqual({
      startTime: "2026-12-16T15:00",
      foodReadyBy: "2026-12-16T14:45",
      earliestPrepTime: "2026-12-16T11:45",
    });
    expect(checklist.needsReview).toBe(true);
    expect(checklist.warnings).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "DEFINITE_STATUS_UNVERIFIED", requiresReview: true }),
      expect.objectContaining({ code: "SPECIAL_NOTE_REQUIRES_REVIEW", requiresReview: true }),
    ]));
    expect(checklist.warnings.some((warning) => warning.code === "GUEST_COUNT_OUT_OF_RANGE")).toBe(false);
    expect(checklist.event).toMatchObject({ eventId: event.eventId, bookingId: event.bookingId, sourceUpdatedAt: event.sourceUpdatedAt, status: "TENTATIVE" });
    expect(checklist.normalizedSelections.map((selection) => selection.sourceId)).toEqual(["408111242", "426307181"]);
    expect(event).toEqual(original);
  });

  it("projects the approval only for staff prep and keeps base order data and manual sign-offs after a source refresh", async () => {
    const storage = createMemoryKitchenStorage();
    const event = source();
    const baseChecklist = generateKitchenChecklist(event);
    const saved = { sourceEvent: event, checklist: baseChecklist };
    await storage.replaceDay(event.localDate, [saved]);
    const updatedAt = await storage.saveManualAssignments(String(event.eventId), ["Manual Runner"], ["Manual POC"], "Prep Employee", "Verifier", ["Setup Employee"], null);
    await storage.saveItemReadiness(String(event.eventId), "dessert-platter", true);
    await storage.saveItemPrepped(String(event.eventId), "dessert-platter", true, "Prep Employee", "2026-12-16T12:00:00Z");
    await storage.saveItemCompletion(String(event.eventId), "dessert-platter", true);

    const normal = await storage.getDay(event.localDate);
    expect(row(normal.events[0], "taco-beef")).toBeUndefined();
    const prep = await storage.getDay(event.localDate, { staffPrep: true });
    expect(row(prep.events[0], "taco-beef")?.quantity).toBe(135);
    expect(prep.events[0]).toMatchObject({
      foodRunners: ["Manual Runner"], pocs: ["Manual POC"], preppedBy: "Prep Employee", verifiedBy: "Verifier", setup: ["Setup Employee"],
      assignmentUpdatedAt: updatedAt, completedItemKeys: ["dessert-platter"], preppedItemKeys: ["dessert-platter"], finalCompletedItemKeys: ["dessert-platter"],
      preppedItemDetails: { "dessert-platter": { employeeName: "Prep Employee", preppedAt: "2026-12-16T12:00:00Z" } },
    });
    expect((await storage.getDay(event.localDate)).events).toEqual(normal.events);
    await storage.replaceDay(event.localDate, [saved]);
    expect((await storage.getDay(event.localDate, { staffPrep: true })).events).toEqual(prep.events);
    expect((await storage.getDay(event.localDate)).events).toEqual(normal.events);
    expect(baseChecklist.ruleVersion).toBe(KITCHEN_RULE_CONFIG.ruleVersion);
    expect(row(baseChecklist, "taco-beef")).toBeUndefined();
  });

  it("recalculates a current-version Supabase snapshot using GET requests only without rewriting the saved order checklist", async () => {
    const event = source();
    const baseChecklist = generateKitchenChecklist(event);
    const requests: { method: string; table: string }[] = [];
    const storage = new SupabaseKitchenStorage({
      env: { NODE_ENV: "test", SUPABASE_URL: "https://example.supabase.co", SUPABASE_SECRET_KEY: "sb_secret_test-value" },
      fetchImpl: async (input, init) => {
        const table = new URL(String(input)).pathname.split("/").pop() ?? "";
        requests.push({ method: init?.method ?? "GET", table });
        if (table === "kitchen_checklists") return Response.json([{ event_id: String(event.eventId), checklist: baseChecklist }]);
        if (table === "kitchen_event_snapshots") return Response.json([{ event_id: String(event.eventId), source_snapshot: event }]);
        return Response.json([]);
      },
    });
    const prep = await storage.getDay(event.localDate, { staffPrep: true });
    expect(row(prep.events[0], "taco-beef")?.quantity).toBe(135);
    const normal = await storage.getDay(event.localDate);
    expect(row(normal.events[0], "taco-beef")).toBeUndefined();
    expect(normal.events[0].ruleVersion).toBe(KITCHEN_RULE_CONFIG.ruleVersion);
    expect(requests.length).toBeGreaterThan(0);
    expect(requests.every((request) => request.method === "GET")).toBe(true);
    expect(requests.every((request) => request.table.startsWith("kitchen_"))).toBe(true);
  });
});
