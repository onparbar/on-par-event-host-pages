import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMemoryEntertainmentStorage, setEntertainmentStorageForTests } from "@/lib/entertainment/storage";
import { createMemoryEventPlanStorage, setEventPlanStorageForTests } from "@/lib/event-plans/storage";
import { buildEventPlan } from "@/lib/event-plans/domain";
import type { TripleseatEventPlanSource } from "@/lib/event-plans/types";
import { setTripleseatAdapterForTests } from "@/lib/kitchen/tripleseat";
import { VipPrepClient } from "@/lib/vip-prep/client";
import { getFloorPlanDay, loadLiveFloorPlanPublicationWindow } from "../service";
import type { FloorPlanStorage } from "../storage";
import { FLOOR_PLAN_RULE_VERSION, type FloorPlanDocument } from "../types";

const TODAY = "2026-12-04";
const vip = { configured: false, fetchRange: vi.fn() };

function document(date: string): FloorPlanDocument {
  return {
    id: `floor-plan-${date}`, eventDate: date, status: "Draft", version: 1, ruleVersion: FLOOR_PLAN_RULE_VERSION,
    lastTripleseatSyncAt: null, createdAt: `${date}T12:00:00Z`, updatedAt: `${date}T12:00:00Z`, approvedAt: null, approvedBy: null,
    events: [{ id: `event-${date}`, floorPlanId: `floor-plan-${date}`, tripleseatEventId: `synthetic-${date}`,
      name: "Synthetic saved event", status: "DEFINITE", guestCount: 20, startAt: `${date}T17:00:00-05:00`, endAt: `${date}T19:00:00-05:00`,
      contractedAreaIds: ["vip-1"], unresolvedAreaNames: [], color: "#297025", beoLastModifiedAt: null, fullBuyout: false,
      source: { rooms: ["VIP 1"], food: [], entertainment: [], operationalNotes: [], reviewReasons: [] } }],
    reservations: [{ id: `room-${date}`, floorPlanEventId: `event-${date}`, areaId: "vip-1", reservationType: "room",
      startAt: `${date}T17:00:00-05:00`, endAt: `${date}T19:00:00-05:00`, label: "VIP 1", source: "generated", lockedByUser: false }],
  };
}

function storageFor(plans: FloorPlanDocument[]) {
  const documents = new Map(plans.map((plan) => [plan.eventDate, plan]));
  const storage: FloorPlanStorage = {
    persistence: "database",
    get: vi.fn(async (date) => documents.get(date) ?? null),
    save: vi.fn(async () => { throw new Error("Overview must not save."); }),
    revisions: vi.fn(async () => { throw new Error("Staff overview must not load full audit history."); }),
    lastStaffLayoutSave: vi.fn(async () => null),
  };
  return { storage, documents };
}

async function storeCorporateSource(storage: ReturnType<typeof createMemoryEventPlanStorage>, date: string) {
  const source: TripleseatEventPlanSource = {
    eventId: "99000041", bookingId: "synthetic-booking", eventName: "Synthetic unsaved corporate event", localDate: date,
    eventStartAt: `${date}T22:00:00Z`, eventEndAt: `${date}T23:00:00Z`, guestCount: 20, status: "DEFINITE", rooms: ["VIP 1"],
    selections: [], documentItems: [], operationalNotes: [], sourceUpdatedAt: `${date}T12:00:00Z`,
  };
  await storage.replaceWindow({ startDate: date, endDate: date }, [{ eventId: source.eventId, eventDate: date,
    plan: { ...buildEventPlan(source, []) }, sourceSnapshot: { ...source }, sourceUpdatedAt: source.sourceUpdatedAt }]);
}

beforeEach(() => {
  setEventPlanStorageForTests(createMemoryEventPlanStorage());
  setEntertainmentStorageForTests(createMemoryEntertainmentStorage());
  setTripleseatAdapterForTests({ sourceMode: "live", fetchEventsForDate: async () => [], fetchEntertainmentEventsForDate: async () => [],
    fetchEventDateById: async () => null, getDiagnostics: () => ({ sourceMode: "live", missingEnvironmentVariables: [], warnings: [], locationId: "26059" }) });
  vi.spyOn(VipPrepClient.prototype, "configured", "get").mockReturnValue(false);
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("No external network in publication tests.")));
});
afterEach(() => {
  vi.restoreAllMocks(); vi.unstubAllGlobals();
  setEventPlanStorageForTests(null); setEntertainmentStorageForTests(null); setTripleseatAdapterForTests(null);
});

describe("bounded read-only floor-plan publication", () => {
  it("preserves deliberately cleared seating when saved-layout metadata is unavailable", async () => {
    const plan = document(TODAY);
    plan.reservations = [];
    const { storage, documents } = storageFor([plan]);
    vi.mocked(storage.lastStaffLayoutSave!).mockRejectedValue(new Error("Synthetic metadata outage"));
    const result = await loadLiveFloorPlanPublicationWindow(TODAY, storage, TODAY, vip, "2026-12");
    const day = result.find((entry) => entry.plan.eventDate === TODAY)!;
    expect(day.plan.reservations).toEqual([]);
    expect(day.plan.events[0].source.staffLayoutSavedAt).toBe(plan.updatedAt);
    expect(documents.get(TODAY)!.reservations).toEqual([]);
    expect(storage.save).not.toHaveBeenCalled();
    expect(storage.revisions).not.toHaveBeenCalled();
  });

  it("reads each saved date once and uses only ownership metadata rather than full history", async () => {
    const { storage, documents } = storageFor([document(TODAY)]);
    const savedAt = `${TODAY}T12:01:00Z`;
    vi.mocked(storage.lastStaffLayoutSave!).mockResolvedValue(savedAt);
    const result = await loadLiveFloorPlanPublicationWindow(TODAY, storage, TODAY, vip, "2026-12");

    expect(result).toHaveLength(1);
    expect(result[0].payload?.revisions).toEqual([]);
    expect(result[0].plan.events[0].source.staffLayoutSavedAt).toBe(savedAt);
    expect(vi.mocked(storage.get).mock.calls.filter(([date]) => date === TODAY)).toHaveLength(1);
    expect(storage.lastStaffLayoutSave).toHaveBeenCalledExactlyOnceWith(`floor-plan-${TODAY}`);
    expect(storage.revisions).not.toHaveBeenCalled();
    expect(storage.save).not.toHaveBeenCalled();
    expect(documents.get(TODAY)!.events[0].source.staffLayoutSavedAt).toBeUndefined();
  });

  it("limits saved-date reads and live day projections to four at once", async () => {
    const plans = Array.from({ length: 8 }, (_, index) => document(`2026-12-${String(index + 4).padStart(2, "0")}`));
    const { storage, documents } = storageFor(plans);
    let active = 0, peak = 0;
    vi.mocked(storage.get).mockImplementation(async (date) => {
      peak = Math.max(peak, ++active);
      await new Promise((resolve) => setTimeout(resolve, 1));
      active--;
      return documents.get(date) ?? null;
    });
    const sources = createMemoryEventPlanStorage();
    const sourceRead = vi.spyOn(sources, "plansForWindow");
    const syncRead = vi.spyOn(sources, "getSyncState");
    let projected = 0, projectionPeak = 0;
    vi.mocked(storage.lastStaffLayoutSave!).mockImplementation(async () => {
      projectionPeak = Math.max(projectionPeak, ++projected);
      await new Promise((resolve) => setTimeout(resolve, 1));
      projected--;
      return null;
    });
    setEventPlanStorageForTests(sources);

    const result = await loadLiveFloorPlanPublicationWindow(TODAY, storage, TODAY, vip, "2026-12");
    expect(result.map((entry) => entry.plan.eventDate)).toEqual(plans.map((plan) => plan.eventDate));
    expect(peak).toBe(4);
    expect(projectionPeak).toBe(4);
    expect(vi.mocked(storage.get).mock.calls).toHaveLength(31);
    expect(sourceRead).toHaveBeenCalledExactlyOnceWith({ startDate: "2026-12-01", endDate: "2026-12-31" });
    expect(syncRead).toHaveBeenCalledOnce();
    expect(storage.revisions).not.toHaveBeenCalled();
    expect(storage.save).not.toHaveBeenCalled();
  });

  it("does not share stale or mutable documents between overview requests", async () => {
    const { storage, documents } = storageFor([document(TODAY)]);
    const first = await loadLiveFloorPlanPublicationWindow(TODAY, storage, TODAY, vip);
    first[0].plan.reservations[0].label = "Mutated browser projection";
    expect(documents.get(TODAY)!.reservations[0].label).toBe("VIP 1");
    documents.get(TODAY)!.reservations = [];
    const second = await loadLiveFloorPlanPublicationWindow(TODAY, storage, TODAY, vip);
    expect(second[0].plan.reservations).toEqual([]);
    expect(vi.mocked(storage.get).mock.calls.filter(([date]) => date === TODAY)).toHaveLength(2);
  });

  it("retains full revision history for the default Admin day read", async () => {
    const plan = document(TODAY);
    const { storage } = storageFor([plan]);
    const history = [{ id: "synthetic-revision", floorPlanId: plan.id, version: 1, changedAt: plan.updatedAt,
      changedBy: "synthetic-admin", description: "Saved floor-plan edits.", previousValue: null, newValue: plan }];
    vi.mocked(storage.revisions).mockResolvedValue(history);
    const day = await getFloorPlanDay(TODAY, storage, { readOnly: true, vipPrepClient: vip });
    expect(day.revisions).toEqual(history);
    expect(storage.revisions).toHaveBeenCalledOnce();
  });

  it("includes unsaved corporate-source dates without generating or saving seating", async () => {
    const sources = createMemoryEventPlanStorage();
    await storeCorporateSource(sources, "2026-12-10");
    setEventPlanStorageForTests(sources);
    const { storage } = storageFor([]);
    const result = await loadLiveFloorPlanPublicationWindow(TODAY, storage, undefined, vip, "2026-12");
    expect(result.map((entry) => entry.plan.eventDate)).toEqual(["2026-12-10"]);
    expect(result[0].plan.events[0].name).toBe("Synthetic unsaved corporate event");
    expect(result[0].plan.version).toBe(0);
    expect(result[0].plan.reservations).toEqual([]);
    expect(storage.save).not.toHaveBeenCalled();
    expect(storage.revisions).not.toHaveBeenCalled();
  });

  it("includes an unsaved confirmed-contract date as a read-only incomplete plan", async () => {
    const { storage } = storageFor([]);
    const entertainment = createMemoryEntertainmentStorage();
    const saveEvidence = vi.spyOn(entertainment, "saveContractEvidence");
    setEntertainmentStorageForTests(entertainment);
    const result = await loadLiveFloorPlanPublicationWindow("2026-08-14", storage, undefined, vip);
    expect(result.map((entry) => entry.plan.eventDate)).toEqual(["2026-08-21"]);
    expect(result[0].plan.events[0].name).toBe("Amazon 08/21/2026");
    expect(result[0].plan.version).toBe(0);
    expect(result[0].plan.reservations).toEqual([]);
    expect(storage.save).not.toHaveBeenCalled();
    expect(saveEvidence).not.toHaveBeenCalled();
  });

  it("does not revive an older confirmed fallback after an authoritative empty sync", async () => {
    const sources = createMemoryEventPlanStorage({ now: () => new Date("2026-08-22T12:00:00Z") });
    await sources.start({ startDate: "2026-08-14", endDate: "2026-08-28" });
    await sources.finish(0);
    setEventPlanStorageForTests(sources);
    const { storage } = storageFor([]);
    expect(await loadLiveFloorPlanPublicationWindow("2026-08-14", storage, "2026-08-21", vip)).toEqual([]);
    expect(storage.save).not.toHaveBeenCalled();
  });

  it("reads a far-future requested date separately rather than querying the intervening years", async () => {
    const sources = createMemoryEventPlanStorage();
    await storeCorporateSource(sources, "2030-02-02");
    const sourceRead = vi.spyOn(sources, "plansForWindow");
    const syncRead = vi.spyOn(sources, "getSyncState");
    setEventPlanStorageForTests(sources);
    const { storage } = storageFor([]);
    const result = await loadLiveFloorPlanPublicationWindow(TODAY, storage, "2030-02-02", vip, "2026-12");
    expect(sourceRead.mock.calls).toEqual([
      [{ startDate: "2026-12-01", endDate: "2026-12-31" }], [{ startDate: "2030-02-02", endDate: "2030-02-02" }],
    ]);
    expect(syncRead).toHaveBeenCalledOnce();
    expect(result.map((entry) => entry.plan.eventDate)).toEqual(["2030-02-02"]);
  });

  it("preserves a manual saved layout when one source range fails without hiding another healthy range", async () => {
    const sources = createMemoryEventPlanStorage();
    await storeCorporateSource(sources, "2026-12-10");
    const read = sources.plansForWindow.bind(sources);
    vi.spyOn(sources, "plansForWindow").mockImplementation((window) => window.startDate === "2026-10-26"
      ? Promise.reject(new Error("Synthetic source range unavailable")) : read(window));
    setEventPlanStorageForTests(sources);
    const manual = document("2026-11-01");
    manual.events[0].source.staffLayoutSavedAt = "2026-11-01T12:01:00Z";
    manual.reservations[0].source = "manual";
    const { storage } = storageFor([manual]);
    const result = await loadLiveFloorPlanPublicationWindow("2026-10-26", storage, undefined, vip, "2026-12");
    expect(result.map((entry) => entry.plan.eventDate)).toEqual(["2026-11-01", "2026-12-10"]);
    expect(result[0].plan.reservations).toEqual(manual.reservations);
    expect(result[0].payload?.warnings.join(" ")).toContain("Tripleseat source could not be loaded");
    expect(storage.save).not.toHaveBeenCalled();
  });
});
