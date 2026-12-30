import { beforeEach, describe, expect, it, vi } from "vitest";
import type { FloorPlanDocument, FloorPlanEvent, FloorPlanReservation } from "@/lib/floor-plans/types";
import { loadStaffFloorReadiness } from "../staff-floor-readiness";

const get = vi.hoisted(() => vi.fn<(date: string) => Promise<FloorPlanDocument | null>>());
vi.mock("server-only", () => ({}));
vi.mock("@/lib/floor-plans/storage", () => ({ getFloorPlanStorage: () => ({ get }) }));

const date = "2027-01-09";
const event: FloorPlanEvent = {
  id: "floor-plan-event-42", tripleseatEventId: "501", floorPlanId: "plan", name: "Private party", status: "Definite",
  guestCount: 10, startAt: "2027-01-10T00:00:00Z", endAt: "2027-01-10T02:00:00Z",
  contractedAreaIds: ["main-dining"], unresolvedAreaNames: [], fullBuyout: false, color: "#18332F", beoLastModifiedAt: null,
  source: { rooms: [], food: [], entertainment: [], operationalNotes: [], reviewReasons: ["Private"], verifiedSourceEventIds: ["linked"] },
};
const seats: FloorPlanReservation = {
  id: "table", areaId: "main-rect-left-1", floorPlanEventId: event.id, reservationType: "seating",
  startAt: event.startAt, endAt: event.endAt, label: "Private", source: "manual", lockedByUser: true,
};
const plan: FloorPlanDocument = {
  id: "plan", eventDate: date, status: "Draft", version: 3, ruleVersion: "test", events: [event], reservations: [seats],
  createdAt: "", updatedAt: "", approvedAt: null, approvedBy: null, lastTripleseatSyncAt: null,
};

beforeEach(() => { get.mockReset().mockResolvedValue(plan); });

describe("staff floor readiness", () => {
  it("reads once for the chosen Eastern day and only returns safe fields for requested identities", async () => {
    const result = await loadStaffFloorReadiness(date, ["501", "42", "linked", "999"]);
    expect(get).toHaveBeenCalledExactlyOnceWith(date);
    expect(result["501"]).toEqual({ status: "draft", coveredSeats: 10, message: "Draft floor plan. Confirm with a manager." });
    expect(result["42"]).toEqual(result["501"]);
    expect(result.linked).toEqual(result["501"]);
    expect(result["999"].status).toBe("missing");
    expect(JSON.stringify(result)).not.toContain("Private");
  });

  it("requires explicit approval and does not treat an old approval as current", async () => {
    const approved = { ...plan, status: "Approved" as const, approvedAt: "2027-01-07T12:00:00Z" };
    get.mockResolvedValueOnce(approved).mockResolvedValueOnce({ ...approved, status: "Updated After Approval" });
    expect((await loadStaffFloorReadiness(date))["501"].status).toBe("approved");
    expect((await loadStaffFloorReadiness(date))["501"].status).toBe("draft");
  });

  it("compares a saved VIP layout with the latest guest count without changing the saved approval", async () => {
    const saved = {
      ...plan, status: "Approved" as const, approvedAt: "2027-01-07T12:00:00Z",
      events: [{ ...event, contractedAreaIds: ["vip-1"], guestCount: 40 }],
      reservations: ["vip-1", "vip1-extra-convo", ...[1, 2, 3, 4].map((n) => `vip1-extra-front-${n}`)]
        .map((areaId) => ({ ...seats, id: areaId, areaId })),
    };
    get.mockResolvedValue(saved);
    const result = await loadStaffFloorReadiness(date, [{ eventId: "linked", guestCount: 55 }]);
    expect(result.linked).toMatchObject({ status: "seating-review", coveredSeats: 52, message: "52 of 55 seats covered. See manager." });
    expect((await loadStaffFloorReadiness(date, [{ eventId: "501", guestCount: 52 }]))["501"].status).toBe("draft");
    expect((await loadStaffFloorReadiness(date, [{ eventId: "501", guestCount: 40 }]))["501"].status).toBe("approved");
    expect(saved.events[0].guestCount).toBe(40);
  });

  it("clears stale shortages for smaller parties and does not fall back to an old count for invalid current counts", async () => {
    get.mockResolvedValue({ ...plan, events: [{ ...event, guestCount: 15 }] });
    const result = await loadStaffFloorReadiness(date, [{ eventId: "42", guestCount: 10 }, { eventId: "999", guestCount: 10 }]);
    expect(result["42"]).toMatchObject({ status: "draft", coveredSeats: 10 });
    expect(result["999"].status).toBe("missing");
    for (const guestCount of [undefined, 0, -1, 1.5]) {
      expect((await loadStaffFloorReadiness(date, [{ eventId: "501", guestCount }]))["501"].status).toBe("unavailable");
    }
    const conflict = await loadStaffFloorReadiness(date, [{ eventId: "501", guestCount: 15 }, { eventId: "501", guestCount: 10 }]);
    expect(conflict["501"].status).toBe("unavailable");
  });

  it("does not count serving tables as seats, or partial coverage as sufficient", async () => {
    get.mockResolvedValueOnce({ ...plan, reservations: [{ ...seats, areaId: "main-food-1", reservationType: "food-table" }] })
      .mockResolvedValueOnce({ ...plan, events: [{ ...event, guestCount: 11 }] })
      .mockResolvedValueOnce({ ...plan, reservations: [{ ...seats, endAt: "2027-01-10T01:00:00Z" }] });
    expect((await loadStaffFloorReadiness(date))["501"]).toEqual({
      status: "seating-review", coveredSeats: 0, message: "No seats assigned. See manager.",
    });
    expect((await loadStaffFloorReadiness(date))["501"]).toMatchObject({
      status: "seating-review", coveredSeats: 10, message: expect.stringContaining("10 of 11"),
    });
    expect((await loadStaffFloorReadiness(date))["501"]).toMatchObject({
      status: "seating-review", coveredSeats: 0, message: expect.stringContaining("full-event"),
    });
  });

  it("counts a manually assigned lower wall with the VIP 2 table for the whole event", async () => {
    const party = { ...event, guestCount: 16, contractedAreaIds: ["vip-2"] };
    const table = { ...seats, areaId: "vip2-extra-bowling-table" };
    const wall = { ...seats, id: "wall", areaId: "vip1-extra-convo", reservationType: "room" as const };
    const food = { ...seats, id: "food", areaId: "vip2-food-table", reservationType: "food-table" as const };
    const saved = { ...plan, events: [party], reservations: [table, wall, food] };
    for (const placement of [wall, { ...wall, source: "generated" as const, placementOverride: true }]) {
      get.mockResolvedValueOnce({ ...saved, reservations: [table, placement, food] });
      expect((await loadStaffFloorReadiness(date))["501"]).toMatchObject({ status: "draft", coveredSeats: 22 });
    }

    for (const rows of [
      [{ ...wall, source: "generated" as const }],
      [{ ...wall, areaId: "vip-1" }],
      [{ ...wall, endAt: "2027-01-10T01:00:00Z" }],
      [wall, { ...wall, id: "conflict", floorPlanEventId: "other" }],
    ]) {
      get.mockResolvedValueOnce({ ...saved, reservations: [table, food, ...rows] });
      expect((await loadStaffFloorReadiness(date))["501"]).toMatchObject({
        status: "seating-review", coveredSeats: 10, message: expect.stringContaining("10 of 16"),
      });
    }
  });

  it("only counts deliberate, available overflow seating once for the entire event", async () => {
    const party = { ...event, contractedAreaIds: ["vip-1", "vip-2"] };
    const saved = { ...plan, events: [party] };
    for (const placement of [seats, { ...seats, source: "generated" as const, placementOverride: true }]) {
      get.mockResolvedValueOnce({ ...saved, reservations: [placement, { ...placement, id: "duplicate" }] });
      expect((await loadStaffFloorReadiness(date))["501"]).toMatchObject({ status: "draft", coveredSeats: 10 });
    }
    for (const reservations of [
      [{ ...seats, source: "generated" as const }],
      [{ ...seats, endAt: "2027-01-10T01:30:00Z" }],
      [seats, { ...seats, id: "other", floorPlanEventId: "another", startAt: "2027-01-10T03:00:00Z", endAt: "2027-01-10T04:00:00Z" }],
      [{ ...seats, areaId: "main-rect-left-4" }, { ...seats, id: "food", areaId: "main-food-1", reservationType: "food-table" as const }],
    ]) {
      get.mockResolvedValueOnce({ ...saved, reservations });
      expect((await loadStaffFloorReadiness(date))["501"]).toMatchObject({ status: "seating-review", coveredSeats: 0 });
    }
  });

  it("accounts for another party's overlapping assignment, without matching an ambiguous alias", async () => {
    const other = { ...event, id: "other", tripleseatEventId: "502" };
    get.mockResolvedValueOnce({ ...plan, events: [event, other], reservations: [seats, { ...seats, id: "conflict", floorPlanEventId: other.id }] });
    const result = await loadStaffFloorReadiness(date, ["501", "linked"]);
    expect(result["501"]).toMatchObject({ status: "seating-review", coveredSeats: 0 });
    expect(result.linked).toMatchObject({ status: "unavailable", coveredSeats: null });
  });

  it("does not issue an empty-seating warning for a bowling-only reservation", async () => {
    get.mockResolvedValueOnce({ ...plan, events: [{ ...event, contractedAreaIds: ["bowling-1"] }], reservations: [] });
    expect((await loadStaffFloorReadiness(date))["501"]).toMatchObject({ status: "draft", coveredSeats: null });
  });

  it("distinguishes missing from unverified data, never passing back raw errors", async () => {
    get.mockResolvedValueOnce(null).mockRejectedValueOnce(new Error("Private"))
      .mockResolvedValueOnce({ ...plan, events: [{ ...event, guestCount: 0 }] })
      .mockResolvedValueOnce({ ...plan, eventDate: "2027-01-10" });
    expect((await loadStaffFloorReadiness(date, ["501"]))["501"].status).toBe("missing");
    for (let i = 0; i < 3; i++) {
      expect((await loadStaffFloorReadiness(date, ["501"]))["501"]).toMatchObject({
        status: "unavailable", coveredSeats: null, message: expect.not.stringContaining("Private"),
      });
    }
  });

  it("does not read a date for an empty selection or invalid date", async () => {
    expect(await loadStaffFloorReadiness(date, [])).toEqual({});
    expect((await loadStaffFloorReadiness("2027-02-30", ["501"]))["501"].status).toBe("unavailable");
    expect(get).not.toHaveBeenCalled();
  });
});
