import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bookingSchedule } from "@/lib/entertainment/booking-schedule";
import { deterministicEventColor } from "@/lib/entertainment/resources";
import { createMemoryEntertainmentStorage, setEntertainmentStorageForTests } from "@/lib/entertainment/storage";
import { createMemoryEventPlanStorage, setEventPlanStorageForTests } from "@/lib/event-plans/storage";
import { syncEventPlanWindow } from "@/lib/event-plans/sync";
import type { TripleseatEventPlanSource } from "@/lib/event-plans/types";
import { createMemoryKitchenStorage, setKitchenStorageForTests } from "@/lib/kitchen/storage";
import { generateKitchenChecklist } from "@/lib/kitchen/rules";
import { setTripleseatAdapterForTests } from "@/lib/kitchen/tripleseat";
import { VipPrepClient, vipPrepKitchenEvents } from "@/lib/vip-prep/client";
import { vipPrepPayload } from "@/lib/vip-prep/__tests__/fixtures";
import { summarizeEventSeating } from "../seating-summary";
import { getFloorPlanArea } from "../configuration/areas";
import { floorPlanEventColorsAreDistinct } from "../configuration/colors";
import { assignLocalFloorPlanArea } from "../presentation";
import { approveFloorPlan, generateFloorPlan, getFloorPlanDay, maintainTwoWeekFloorPlanHorizon, projectVipFloorPlanReservations, refreshFloorPlanSources, saveFloorPlanEdits } from "../service";
import { MemoryFloorPlanStorage, SupabaseFloorPlanStorage } from "../storage";
import type { FloorPlanDocument } from "../types";

const DATE = "2026-10-26";
function source(overrides: Partial<TripleseatEventPlanSource> = {}): TripleseatEventPlanSource {
  return { eventId: "99000041", bookingId: "synthetic-booking", eventName: "Synthetic Admin layout preservation",
    localDate: DATE, eventStartAt: `${DATE}T17:00:00-04:00`, eventEndAt: `${DATE}T19:00:00-04:00`, guestCount: 30,
    status: "DEFINITE", rooms: ["Main Dining"], selections: [], documentItems: [], operationalNotes: [],
    sourceUpdatedAt: `${DATE}T12:00:00Z`, ...overrides };
}
function setup() {
  let sources = [source()];
  setTripleseatAdapterForTests({ sourceMode: "live", fetchEventsForDate: async () => [],
    fetchEventPlansForRange: async () => structuredClone(sources), fetchEntertainmentEventsForDate: async () => [],
    fetchEventDateById: async () => DATE,
    getDiagnostics: () => ({ sourceMode: "live", missingEnvironmentVariables: [], warnings: [], locationId: "26059" }),
  });
  return { storage: new MemoryFloorPlanStorage(), update: (next: TripleseatEventPlanSource[]) => { sources = next; } };
}
beforeEach(() => {
  setEventPlanStorageForTests(createMemoryEventPlanStorage());
  setEntertainmentStorageForTests(createMemoryEntertainmentStorage());
  setKitchenStorageForTests(createMemoryKitchenStorage());
  vi.spyOn(VipPrepClient.prototype, "configured", "get").mockReturnValue(false);
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("No provider calls are allowed in this test.")));
});
afterEach(() => {
  vi.restoreAllMocks(); vi.unstubAllGlobals();
  setEventPlanStorageForTests(null); setEntertainmentStorageForTests(null); setKitchenStorageForTests(null); setTripleseatAdapterForTests(null);
});

describe("saved Admin layout ownership", () => {
  it.each([
    { room: "VIP 1", guests: 52, wall: "vip1-extra-convo" },
    { room: "VIP 2", guests: 38, wall: "vip1-conversation-wall" },
  ])("uses the confirmed $room combination on refresh but never restores a wall removed by staff", async ({ room, guests, wall }) => {
    const { storage, update } = setup();
    const initial = await generateFloorPlan(DATE, "fill-missing", storage);
    update([source({ rooms: [room], guestCount: guests, sourceUpdatedAt: `${DATE}T13:00:00Z` })]);
    const { plan } = await refreshFloorPlanSources(DATE, storage, initial.plan.version);
    expect(plan.reservations.some((row) => row.areaId === wall)).toBe(true);
    expect(summarizeEventSeating(plan.events[0], plan.reservations)).toMatchObject({ coveredCapacity: guests, fullEventCoverage: true });

    const saved = await saveFloorPlanEdits(DATE, {
      ...plan,
      reservations: plan.reservations.filter((row) => row.areaId !== wall).map((row) =>
        row.reservationType === "seating" ? { ...row, lockedByUser: true, label: "Staff choice" } : row),
    }, storage);
    update([source({ rooms: [room], guestCount: guests - 1, sourceUpdatedAt: `${DATE}T14:00:00Z` })]);
    const refreshed = await refreshFloorPlanSources(DATE, storage, saved.plan.version, { recordRollingSync: false });
    expect(refreshed.plan.events[0].guestCount).toBe(guests - 1);
    expect(refreshed.plan.reservations).toEqual(saved.plan.reservations);
    expect(refreshed.validation).toContainEqual(expect.objectContaining({ code: "SEATING_CAPACITY", status: "Failed", blocking: true }));
    await maintainTwoWeekFloorPlanHorizon(new Date(`${DATE}T15:00:00Z`), storage);
    expect((await storage.get(DATE))?.reservations).toEqual(saved.plan.reservations);
  });

  it("keeps VIP overflow blocked through automatic maintenance and pre-event refresh until staff remove it", async () => {
    const { storage, update } = setup();
    const initial = await generateFloorPlan(DATE, "fill-missing", storage);
    const event = initial.plan.events[0];
    const rooms = ["vip-1", "vip-2"].map((areaId) => ({
      id: `overflow-${areaId}`, floorPlanEventId: event.id, areaId, reservationType: "room",
      startAt: event.startAt, endAt: areaId === "vip-2" ? `${DATE}T18:30:00-04:00` : event.endAt,
      label: "", lockedByUser: true,
    }));
    const saved = await saveFloorPlanEdits(DATE, {
      ...initial.plan, reservations: [...initial.plan.reservations, ...rooms],
    }, storage);
    const feed = async () => bookingSchedule([], await storage.get(DATE));
    const before = await feed();
    expect(before.map((row) => [row.resourceId, row.startAt, row.endAt])).toEqual([
      ["private-room-vip-1", "2026-10-26T21:00:00.000Z", "2026-10-26T23:00:00.000Z"],
      ["private-room-vip-2", "2026-10-26T21:00:00.000Z", "2026-10-26T22:30:00.000Z"],
    ]);
    await maintainTwoWeekFloorPlanHorizon(new Date(`${DATE}T12:00:00Z`), storage);
    expect(await feed()).toEqual(before);
    update([source({ guestCount: 38, sourceUpdatedAt: `${DATE}T14:00:00Z` })]);
    const changed = await refreshFloorPlanSources(DATE, storage, saved.plan.version, { recordRollingSync: false });
    expect(bookingSchedule(changed.entertainmentReservations, await storage.get(DATE)))
      .toEqual(before.map(({ id, startAt, endAt }) => expect.objectContaining({ id, startAt, endAt })));
    await saveFloorPlanEdits(DATE, {
      ...changed.plan, reservations: changed.plan.reservations.filter((row) => row.areaId !== "vip-1"),
    }, storage);
    expect(await feed()).toEqual([expect.objectContaining({ id: before[1].id })]);
  });

  it.each(["delete-table", "delete-all", "color-only"])("does not refill or rewrite a saved %s edit during scheduled maintenance", async (edit) => {
    const { storage } = setup();
    const initial = await generateFloorPlan(DATE, "fill-missing", storage);
    const requested = { ...initial.plan,
      reservations: edit === "delete-all" ? [] : edit === "delete-table" ? initial.plan.reservations.slice(1) : initial.plan.reservations,
      events: initial.plan.events.map((event) => ({ ...event, color: "#445566" })),
    };
    const saved = await saveFloorPlanEdits(DATE, requested, storage);
    const before = await storage.get(DATE);
    const revisionsBefore = await storage.revisions(saved.plan.id);
    const horizon = await maintainTwoWeekFloorPlanHorizon(new Date(`${DATE}T12:00:00Z`), storage);
    expect(horizon.results.find((entry) => entry.date === DATE)).toMatchObject({ status: "skipped" });
    expect(await storage.get(DATE)).toEqual(before);
    expect(await storage.revisions(saved.plan.id)).toEqual(revisionsBefore);
    expect((await getFloorPlanDay(DATE, storage, { readOnly: true })).plan.reservations).toEqual(saved.plan.reservations);
  });

  it("keeps the saved four-top and party color when an earlier booking arrives with that color", async () => {
    const { storage, update } = setup();
    const { plan } = await refreshFloorPlanSources(DATE, storage);
    const earlier = source({ eventId: "99000022", bookingId: "earlier", eventName: "Earlier booking",
      eventStartAt: `${DATE}T12:00:00-04:00`, eventEndAt: `${DATE}T14:00:00-04:00` });
    const color = deterministicEventColor(earlier.eventId);
    const party = { ...plan.events[0], color };
    const assigned = assignLocalFloorPlanArea({ ...plan, events: [party] }, party, getFloorPlanArea("map-wat-square")!, "seating");
    const saved = await saveFloorPlanEdits(DATE, assigned, storage);
    update([earlier, source()]);
    await refreshFloorPlanSources(DATE, storage, saved.plan.version, { recordRollingSync: false });
    const refreshed = (await storage.get(DATE))!;
    expect(refreshed.events.map((e) => e.tripleseatEventId)).toEqual([earlier.eventId, party.tripleseatEventId]);
    expect(refreshed.events[1].color).toBe(color);
    expect(floorPlanEventColorsAreDistinct(refreshed.events[0].color, color)).toBe(true);
    expect(refreshed.reservations).toEqual(saved.plan.reservations);
    expect(summarizeEventSeating(refreshed.events[1], refreshed.reservations, { includeManualSeating: true }).coveredCapacity).toBe(4);
  });

  it("protects a legacy deletion recorded in the Admin revision history", async () => {
    const { storage } = setup();
    const initial = await generateFloorPlan(DATE, "fill-missing", storage);
    const saved = await storage.save({ ...initial.plan, reservations: [] }, "Saved floor-plan edits. main-food-1: removed by staff.");
    await maintainTwoWeekFloorPlanHorizon(new Date(`${DATE}T12:00:00Z`), storage);
    expect(await storage.get(DATE)).toEqual(saved);
    expect((await getFloorPlanDay(DATE, storage)).plan.reservations).toEqual([]);
  });

  it("refreshes changed contract facts without moving, removing, or refilling staff-saved physical assignments", async () => {
    const { storage, update } = setup();
    const initial = await generateFloorPlan(DATE, "fill-missing", storage);
    const saved = await saveFloorPlanEdits(DATE, { ...initial.plan, reservations: initial.plan.reservations.slice(1) }, storage);
    update([source({ rooms: ["VIP 1"], guestCount: 44, sourceUpdatedAt: `${DATE}T13:00:00Z` })]);
    const refreshed = await refreshFloorPlanSources(DATE, storage, saved.plan.version);
    expect(refreshed.plan.events[0].contractedAreaIds).toEqual(["vip-1"]);
    expect(refreshed.plan.events[0].guestCount).toBe(44);
    expect(refreshed.plan.reservations).toEqual(saved.plan.reservations);
    expect(refreshed.plan.status).toBe("Needs Review");
    expect(refreshed.sourceChanges).toContainEqual(expect.objectContaining({ field: "contractedArea", assignmentsReconciled: false }));
    expect((await getFloorPlanDay(DATE, storage, { readOnly: true })).plan.reservations).toEqual(saved.plan.reservations);
  });

  it("retains a staff layout when its event disappears upstream and clearly requires review", async () => {
    const { storage, update } = setup();
    const initial = await generateFloorPlan(DATE, "fill-missing", storage);
    const saved = await saveFloorPlanEdits(DATE, initial.plan, storage);
    update([]);
    await syncEventPlanWindow({ startDate: DATE, endDate: DATE }, { legacyPlans: [] });
    const reopened = await getFloorPlanDay(DATE, storage, { readOnly: true });
    expect(reopened.plan.reservations).toEqual(saved.plan.reservations);
    expect(reopened.plan.status).toBe("Needs Review");
    expect(reopened.plan.events[0]).toMatchObject({ status: "Unconfirmed", source: { staffLayoutSourceUnconfirmed: true } });
    expect(reopened.validation).toContainEqual(expect.objectContaining({ code: "EVENT_DETAILS", status: "Failed", blocking: true }));
    expect(reopened.warnings).toContainEqual(expect.stringContaining("no longer confirms this saved event identity"));
    expect(reopened.sourceChanges).toContainEqual(expect.objectContaining({ field: "assignments", assignmentsReconciled: false }));
    await expect(approveFloorPlan(DATE, true, storage, saved.plan.version)).rejects.toThrow("blocking validation");
    await expect(generateFloorPlan(DATE, "fill-missing", storage, saved.plan.version)).rejects.toThrow("no longer confirmed");
    expect(await storage.get(DATE)).toEqual(saved.plan);
    update([source({ sourceUpdatedAt: `${DATE}T14:00:00Z` })]);
    await syncEventPlanWindow({ startDate: DATE, endDate: DATE }, { legacyPlans: [] });
    const confirmed = await getFloorPlanDay(DATE, storage, { readOnly: true });
    expect(confirmed.plan.events[0].source.staffLayoutSourceUnconfirmed).toBeUndefined();
    expect(confirmed.plan.events[0].status).toBe("DEFINITE");
    expect(confirmed.validation).toContainEqual(expect.objectContaining({ code: "EVENT_DETAILS", status: "Passed" }));
  });

  it("still allows an explicit Admin Generate action after a saved deletion", async () => {
    const { storage } = setup();
    const initial = await generateFloorPlan(DATE, "fill-missing", storage);
    const saved = await saveFloorPlanEdits(DATE, { ...initial.plan, reservations: [] }, storage);
    expect(saved.plan.reservations).toEqual([]);
    const generated = await generateFloorPlan(DATE, "fill-missing", storage, saved.plan.version);
    expect(generated.plan.reservations.length).toBeGreaterThan(0);
  });

  it("keeps a known-inactive paid VIP staff draft unconfirmed and rejects approval", async () => {
    const { storage } = setup();
    const booked = { ...vipPrepPayload, from: DATE, to: DATE, generatedAt: `${DATE}T12:00:00Z`, reservations: [
      { ...vipPrepPayload.reservations[0], id: "synthetic-paid-vip", eventName: "Synthetic paid VIP", operatingDate: DATE,
        startAt: `${DATE}T17:00:00-04:00`, endAt: `${DATE}T19:00:00-04:00`, updatedAt: `${DATE}T12:00:00Z` },
    ] };
    const initial = await getFloorPlanDay(DATE, storage, { readOnly: true, vipPrepClient: { configured: true, fetchRange: async () => booked } });
    const saved = await storage.save({ ...initial.plan, events: initial.plan.events.map((event) => ({ ...event,
      source: { ...event.source, staffLayoutSavedAt: `${DATE}T12:01:00Z` } })) }, "Saved floor-plan edits.");
    const kitchen = createMemoryKitchenStorage();
    setKitchenStorageForTests(kitchen);
    const original = vipPrepKitchenEvents(booked.reservations)[0];
    const inactive = { ...original, vipBooking: { ...original.vipBooking!, activeInSource: false, lastRefreshedAt: `${DATE}T13:00:00Z` } };
    await kitchen.saveEvent({ sourceEvent: inactive, checklist: generateKitchenChecklist(inactive) });
    vi.spyOn(VipPrepClient.prototype, "configured", "get").mockReturnValue(true);
    vi.spyOn(VipPrepClient.prototype, "fetchRange").mockRejectedValue(new Error("Synthetic booking feed outage"));
    const cached = await getFloorPlanDay(DATE, storage, { readOnly: true });
    expect(cached.plan.reservations).toEqual(saved.reservations);
    expect(cached.plan.events[0]).toMatchObject({ status: "Unconfirmed", source: { staffLayoutSourceUnconfirmed: true } });
    expect(cached.validation).toContainEqual(expect.objectContaining({ code: "EVENT_DETAILS", status: "Failed", blocking: true }));
    await expect(approveFloorPlan(DATE, true, storage, saved.version)).rejects.toThrow("blocking validation");
    expect(await storage.get(DATE)).toEqual(saved);
  });

  it("does not recreate a removed VIP room projection for a saved Admin layout", async () => {
    const { storage } = setup();
    const initial = await generateFloorPlan(DATE, "fill-missing", storage);
    const event = { ...initial.plan.events[0], tripleseatEventId: "vip-synthetic", contractedAreaIds: ["vip-1"],
      source: { ...initial.plan.events[0].source, staffLayoutSavedAt: `${DATE}T12:00:00Z`, onParBookingAreaIds: ["vip-1"],
        onParBooking: { reservationId: "synthetic", confirmationCode: "synthetic", sourceUpdatedAt: `${DATE}T12:00:00Z`, refreshedAt: `${DATE}T12:00:00Z`, linkedTripleseatEventIds: [] } } };
    expect(projectVipFloorPlanReservations({ ...initial.plan, events: [event], reservations: [] }).reservations).toEqual([]);
    const { staffLayoutSavedAt: _saved, ...unownedSource } = event.source;
    expect(projectVipFloorPlanReservations({ ...initial.plan, events: [{ ...event, source: unownedSource }], reservations: [] }).reservations).toHaveLength(1);
  });

  it("round-trips the Admin ownership marker through the existing event.source JSONB RPC", async () => {
    const { storage: memory } = setup();
    const initial = await generateFloorPlan(DATE, "fill-missing", memory);
    const saved = await saveFloorPlanEdits(DATE, initial.plan, memory);
    let document: FloorPlanDocument = saved.plan;
    const storage = new SupabaseFloorPlanStorage({ env: { NODE_ENV: "test", SUPABASE_SECRET_KEY: "sb_secret_test" }, fetchImpl: async (url, init) => {
      if (String(url).endsWith("save_event_host_floor_plan_checked")) document = JSON.parse(String(init?.body)).p_document;
      return Response.json(document);
    } });
    await storage.save(saved.plan, "Marker round-trip");
    expect((await storage.get(DATE))?.events[0].source.staffLayoutSavedAt).toBe(saved.plan.events[0].source.staffLayoutSavedAt);
    expect(saved.plan.events[0].source.staffLayoutSavedAt).toEqual(expect.any(String));
  });
});
