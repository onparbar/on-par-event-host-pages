import { afterEach, describe, expect, it, vi } from "vitest";
import { approvedTacoPrepConfig } from "../approved-taco-prep";
import { KITCHEN_RULE_CONFIG } from "../config";
import { refreshMorningKitchen } from "../morning-refresh";
import { generateKitchenChecklist, getTacoBatchCount } from "../rules";
import { createMemoryKitchenStorage } from "../storage";
import { getKitchenDay, refreshTripleseatKitchenDay } from "../sync";
import type { TripleseatAdapter, TripleseatKitchenSourceEvent } from "../tripleseat";
import type { KitchenSourceEvent } from "../types";

vi.mock("server-only", () => ({}));
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

const DATE = "2026-12-17";
const ID = "62756454";
// Verified operational contract fields only; no contact, billing, or document data.
function source(overrides: Partial<TripleseatKitchenSourceEvent> = {}): TripleseatKitchenSourceEvent {
  return {
    eventId: ID, bookingId: "59101572", eventName: "Redacted 250-serving Taco Bar event", localDate: DATE,
    localDateVerified: true, startTime: "2026-12-17T15:00:00-05:00", endTime: "2026-12-17T19:00:00-05:00",
    guestCount: 250, status: "DEFINITE", statusVerified: true,
    room: "Clubhouse Seating, Level Up Tables, VIP 1, VIP 2, WAT Tables",
    selections: [{
      name: "The Full Course | TACO BAR - Food + BeverageGuaranteed seating accommodations for 2 hours. Includes a $20 preloaded drink card for alcoholic beverages for each guest. Soft drinks included",
      quantity: 250, sourceId: "416105170", sourceCategory: "Food Packages", isFood: true,
    }],
    foodNotes: [], specialNotes: [], sourceUpdatedAt: "11/12/2026 9:27 AM", sourceState: "fresh", documentMetadata: [],
    ...overrides,
  };
}

const expectedRows = [
  { key: "taco-beef", quantity: 55, unit: "pounds", numberOfPans: 11, panSize: "1/3" },
  { key: "taco-chicken", quantity: 55, unit: "pounds", numberOfPans: 22, panSize: "1/3" },
  { key: "taco-black-beans", quantity: 11, unit: "recipes", numberOfPans: 22, panSize: "1/3" },
  { key: "taco-tortillas", quantity: 32, unit: "packs", numberOfPans: null, panSize: null },
  { key: "taco-lettuce-wraps", quantity: 250, unit: "wraps", numberOfPans: null, panSize: null },
  { key: "taco-cold-sides", quantity: 11, unit: "complete sets", numberOfPans: null, panSize: null },
];

describe("approved Gaylor 250-guest Taco Bar prep", () => {
  it("adds only the approved 250-guest/11-batch band without changing the original formula", () => {
    const originalConfig = structuredClone(KITCHEN_RULE_CONFIG);
    const event = source();
    const originalEvent = structuredClone(event);
    const config = approvedTacoPrepConfig(event)!;
    expect(config.ruleVersion).toBe("ope-kitchen-2026-12-02.1-gaylor-250-11");
    expect(config.taco).toEqual({ ...KITCHEN_RULE_CONFIG.taco, maxGuests: 250,
      bands: [...KITCHEN_RULE_CONFIG.taco.bands, { minGuests: 250, maxGuests: 250, batches: 11 }] });
    for (const [guests, batches] of [[242, 10], [243, null], [249, null], [250, 11], [251, null], [650, null]]) {
      expect(getTacoBatchCount(guests!, config)).toBe(batches);
    }
    expect(getTacoBatchCount(250)).toBeNull();
    const checklist = generateKitchenChecklist(event, config);
    expect(checklist.sections.flatMap((section) => section.rows)).toMatchObject(expectedRows);
    expect(checklist.chafingDishes).toEqual({ bars: 4, hotPlatters: 0, total: 4 });
    expect(checklist.timing).toEqual({ startTime: "2026-12-17T15:00", foodReadyBy: "2026-12-17T14:45",
      earliestPrepTime: "2026-12-17T11:45" });
    expect(checklist.warnings.some((warning) => warning.code === "GUEST_COUNT_OUT_OF_RANGE")).toBe(false);
    expect(checklist.event).toMatchObject({ eventId: ID, bookingId: "59101572", sourceUpdatedAt: event.sourceUpdatedAt });
    expect(checklist.normalizedSelections.map((selection) => selection.sourceId)).toEqual(["416105170"]);
    expect(KITCHEN_RULE_CONFIG).toEqual(originalConfig);
    expect(event).toEqual(originalEvent);
  });

  it("matches stable numeric source IDs rather than the event title", () => {
    expect(approvedTacoPrepConfig(source({ eventId: 62756454, bookingId: 59101572, eventName: "Renamed event" })))
      .not.toBeNull();
  });

  const rejectedSources: [string, Partial<KitchenSourceEvent>][] = [
    ["another event", { eventId: "62756455" }],
    ["another booking", { bookingId: "59101573" }],
    ["a missing booking", { bookingId: null }],
    ["another date", { localDate: "2026-12-18" }],
    ["an unverified date", { localDateVerified: false }],
    ["a missing date verification", { localDateVerified: undefined }],
    ["249 guests", { guestCount: 249 }],
    ["251 guests", { guestCount: 251 }],
    ["a missing headcount", { guestCount: null }],
    ["a VIP booking", { vipBooking: {} as NonNullable<KitchenSourceEvent["vipBooking"]> }],
    ["no food", { selections: [] }],
    ["an unmarked Taco selection", { selections: [{ name: "Taco Bar", quantity: 250, isFood: true }] }],
    ["another package", { selections: [{ name: "The Front Nine | TACO BAR", quantity: 250, isFood: true }] }],
    ["a Wing Bar", { selections: [{ name: "The Full Course | WING BAR", quantity: 250, isFood: true }] }],
    ["combined Taco and Wing bars", { selections: [{ name: "The Full Course | TACO BAR and WING BAR", quantity: 250, isFood: true }] }],
    ["a missing portion count", { selections: [{ ...source().selections[0], quantity: undefined }] }],
    ["a conflicting portion count", { selections: [{ ...source().selections[0], quantity: 249 }] }],
    ["a non-food selection", { selections: [{ ...source().selections[0], isFood: false }] }],
    ["duplicate Taco selections", { selections: [source().selections[0], source().selections[0]] }],
    ["another bar", { selections: [...source().selections, { name: "Wing Bar", quantity: 250, isFood: true }] }],
  ];
  it.each(rejectedSources)("does not extend the approval to %s", (_label, overrides) => {
    expect(approvedTacoPrepConfig(source(overrides))).toBeNull();
  });

  it("keeps original order data separate and preserves manual staff/sign-offs after replacing the source", async () => {
    const storage = createMemoryKitchenStorage();
    const event = source();
    const baseChecklist = generateKitchenChecklist(event);
    const saved = { sourceEvent: event, checklist: baseChecklist };
    await storage.replaceDay(DATE, [saved]);
    const assignmentUpdatedAt = await storage.saveManualAssignments(ID, ["Manual Runner"], ["Manual POC"],
      "Prep Employee", "Verifier", ["Setup Employee"], null);
    await storage.saveItemReadiness(ID, "taco-beef", true);
    await storage.saveItemPrepped(ID, "taco-beef", true, "Prep Employee", "2026-12-17T13:00:00Z");
    await storage.saveItemCompletion(ID, "taco-beef", true);
    const prep = (await storage.getDay(DATE, { staffPrep: true })).events[0];
    expect(prep.sections.flatMap((section) => section.rows)).toMatchObject(expectedRows);
    expect(prep).toMatchObject({ foodRunners: ["Manual Runner"], pocs: ["Manual POC"], preppedBy: "Prep Employee",
      verifiedBy: "Verifier", setup: ["Setup Employee"], assignmentUpdatedAt, completedItemKeys: ["taco-beef"],
      preppedItemKeys: ["taco-beef"], finalCompletedItemKeys: ["taco-beef"],
      preppedItemDetails: { "taco-beef": { employeeName: "Prep Employee", preppedAt: "2026-12-17T13:00:00Z" } } });
    const normal = await storage.getDay(DATE);
    expect(normal.events[0].sections.flatMap((section) => section.rows)).toEqual([]);
    expect(baseChecklist.warnings.some((warning) => warning.code === "GUEST_COUNT_OUT_OF_RANGE")).toBe(true);
    await storage.replaceDay(DATE, [saved]);
    expect((await storage.getDay(DATE, { staffPrep: true })).events[0]).toEqual(prep);
    expect(await storage.getDay(DATE)).toEqual(normal);
  });
});

async function morningJob() {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-17T13:59:00Z"));
  const network = vi.fn(async () => { throw new Error("No real provider, database, or KDS calls are allowed."); });
  vi.stubGlobal("fetch", network);
  const storage = createMemoryKitchenStorage();
  const original = source();
  await storage.saveEvent({ sourceEvent: original, checklist: generateKitchenChecklist(original) });
  await storage.saveManualAssignments(ID, ["Manual Runner"], ["Manual POC"], "Prep Employee", "Verifier", ["Setup Employee"], null);
  await storage.saveItemReadiness(ID, "taco-beef", true);
  await storage.saveItemPrepped(ID, "taco-beef", true, "Prep Employee", "2026-12-17T13:00:00Z");
  await storage.saveItemCompletion(ID, "taco-beef", true);
  const refreshed = source({ sourceUpdatedAt: "2026-12-17T13:55:00Z" });
  const fetchEventsForDate = vi.fn(async () => [structuredClone(refreshed)]);
  const adapter: TripleseatAdapter = { sourceMode: "live", fetchEventsForDate, fetchEventDateById: async () => DATE,
    getDiagnostics: () => ({ sourceMode: "live", missingEnvironmentVariables: [], warnings: [], locationId: "26059" }) };
  const refresh = async (instant: string) => {
    const now = new Date(instant); vi.setSystemTime(now);
    return refreshMorningKitchen({ now, env: { VERCEL_ENV: "production" }, storage,
      refreshKitchen: (date, options) => refreshTripleseatKitchenDay(date, { ...options, adapter }) });
  };
  const sheet = async () => (await getKitchenDay(DATE, { storage, adapter, now: new Date(), staffPrep: true,
    persistSourceChanges: false, floorPlanStorage: { get: async () => null },
    vipPrepClient: { configured: false, fetchRange: async () => { throw new Error("No VIP provider calls are allowed."); } },
  })).events.find((event) => String(event.event.eventId) === ID)!;
  return { storage, network, refreshed, fetchEventsForDate, refresh, sheet };
}

async function expectApprovedSheet(test: Awaited<ReturnType<typeof morningJob>>) {
  const checklist = await test.sheet();
  expect(checklist.ruleVersion).toBe("ope-kitchen-2026-12-02.1-gaylor-250-11");
  expect(checklist.sections.flatMap((section) => section.rows)).toMatchObject(expectedRows);
  expect(checklist).toMatchObject({ foodRunners: ["Manual Runner"], pocs: ["Manual POC"], preppedBy: "Prep Employee",
    verifiedBy: "Verifier", setup: ["Setup Employee"], completedItemKeys: ["taco-beef"],
    preppedItemKeys: ["taco-beef"], finalCompletedItemKeys: ["taco-beef"] });
  expect(test.network).not.toHaveBeenCalled();
  return checklist;
}

describe("approved Gaylor quantities through the 9 a.m. refresh pipeline", () => {
  it("retains the quantities and manual history after a source refresh without creating KDS orders", async () => {
    const test = await morningJob();
    await expectApprovedSheet(test);
    expect(await test.refresh("2026-12-17T13:59:59Z")).toMatchObject({ refreshed: false, skipped: "outside-morning-window" });
    expect(test.fetchEventsForDate).not.toHaveBeenCalled();
    expect(await test.refresh("2026-12-17T14:00:00Z")).toEqual({ date: DATE, refreshed: true, eventCount: 1, retainedUnverifiedCount: 0 });
    expect((await expectApprovedSheet(test)).event.sourceUpdatedAt).toBe(test.refreshed.sourceUpdatedAt);
    expect(test.fetchEventsForDate).toHaveBeenCalledExactlyOnceWith(DATE);
    expect((await test.storage.getDay(DATE)).events[0].sections.flatMap((section) => section.rows)).toEqual([]);
    for (const instant of ["2026-12-17T14:05:00Z", "2026-12-17T14:10:00Z"]) {
      expect(await test.refresh(instant)).toMatchObject({ refreshed: false, skipped: "already-refreshed" });
      await expectApprovedSheet(test);
    }
    expect(test.fetchEventsForDate).toHaveBeenCalledOnce();
  });

  it("requires review instead of retaining stale quantities if the approved headcount changes", async () => {
    const test = await morningJob();
    test.fetchEventsForDate.mockResolvedValueOnce([source({ guestCount: 249,
      selections: [{ ...test.refreshed.selections[0], quantity: 249 }] })]);
    await test.refresh("2026-12-17T14:00:00Z");
    const checklist = await test.sheet();
    expect(checklist.event.guestCount).toBe(249);
    expect(checklist.needsReview).toBe(true);
    expect(checklist.warnings.some((warning) => warning.code === "GUEST_COUNT_OUT_OF_RANGE")).toBe(true);
    expect(checklist.sections.flatMap((section) => section.rows)).toEqual([]);
    expect(test.network).not.toHaveBeenCalled();
  });
});
