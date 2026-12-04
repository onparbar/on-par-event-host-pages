import { describe, expect, it, vi } from "vitest";
import { MemoryFloorPlanStorage } from "../storage";
import {
  loadFloorPlanPublicationWindow,
  nearestFloorPlanDate,
  floorPlanPlanningMonthRange,
  floorPlanPublicationDates,
} from "../publication";
import type { FloorPlanDocument } from "../types";

function plan(
  eventDate: string,
  status: FloorPlanDocument["status"] = "Needs Review",
): FloorPlanDocument {
  return {
    id: `floor-plan-${eventDate}`,
    eventDate,
    status,
    version: 0,
    ruleVersion: "floor-plan-v1.2.0",
    lastTripleseatSyncAt: "2026-08-04T16:00:00.000Z",
    createdAt: "2026-08-04T16:00:00.000Z",
    updatedAt: "2026-08-04T16:00:00.000Z",
    approvedAt: status === "Approved" ? "2026-08-04T17:00:00.000Z" : null,
    approvedBy: status === "Approved" ? "authenticated-event-host-staff" : null,
    events: [
      {
        id: `event-${eventDate}`,
        floorPlanId: `floor-plan-${eventDate}`,
        tripleseatEventId: "redacted-event",
        name: "Redacted Event",
        status: "DEFINITE",
        guestCount: 24,
        startAt: `${eventDate}T17:00:00-04:00`,
        endAt: `${eventDate}T19:00:00-04:00`,
        contractedAreaIds: ["vip-1"],
        unresolvedAreaNames: [],
        color: "#297025",
        beoLastModifiedAt: null,
        fullBuyout: false,
        source: {
          rooms: ["VIP 1"],
          food: [],
          entertainment: [],
          operationalNotes: [],
          reviewReasons: [],
        },
      },
    ],
    reservations: [],
  };
}

describe("floor-plan publication window", () => {
  it("bounds each Admin overview to four outstanding reads even across simultaneous users", async () => {
    const storage = new MemoryFloorPlanStorage();
    await storage.save(plan("2026-08-05"), "Saved pending plan.");
    const savedGet = storage.get.bind(storage);
    let active = 0, peak = 0;
    const read = vi.spyOn(storage, "get").mockImplementation(async (date) => {
      peak = Math.max(peak, ++active);
      await new Promise((resolve) => setTimeout(resolve, 1));
      active--;
      return savedGet(date);
    });
    const save = vi.spyOn(storage, "save");
    const users = await Promise.all(Array.from({ length: 10 }, () => loadFloorPlanPublicationWindow("2026-08-04", storage)));
    expect(peak).toBeLessThanOrEqual(40);
    expect(peak).toBeGreaterThan(4);
    expect(read).toHaveBeenCalledTimes(150);
    expect(users.every((entries) => entries.length === 1 && entries[0].eventDate === "2026-08-05")).toBe(true);
    expect(save).not.toHaveBeenCalled();
  });

  it("includes all December planning dates without extending the ordinary upcoming window", () => {
    const dates = floorPlanPublicationDates("2026-10-27", null, "2026-12");
    expect(dates.filter((date) => date.startsWith("2026-12-"))).toHaveLength(31);
    expect(dates).toContain("2026-12-01");
    expect(dates).toContain("2026-12-31");
    expect(dates).not.toContain("2026-11-11");
    expect(dates).not.toContain("2027-01-01");
    expect(floorPlanPublicationDates("2026-10-27")).toHaveLength(15);
  });

  it("deduplicates overlapping planning/requested dates and handles month/year boundaries", () => {
    expect(floorPlanPublicationDates("2026-12-20", "2026-12-31", "2026-12")).toHaveLength(34);
    expect(floorPlanPlanningMonthRange("2028-02")).toEqual({ startDate: "2028-02-01", endDate: "2028-02-29" });
    expect(floorPlanPlanningMonthRange("2026-12")).toEqual({ startDate: "2026-12-01", endDate: "2026-12-31" });
    for (const month of ["2026-13", "2026-00", "2026-2", "bad"]) expect(() => floorPlanPlanningMonthRange(month)).toThrow("YYYY-MM");
  });

  it("loads saved event dates for today through two weeks ahead", async () => {
    const storage = new MemoryFloorPlanStorage();
    await storage.save(plan("2026-08-05"), "Saved pending plan.");
    await storage.save(plan("2026-08-18", "Approved"), "Saved approved plan.");
    await storage.save(plan("2026-08-19"), "Outside the window.");

    const result = await loadFloorPlanPublicationWindow(
      "2026-08-04",
      storage,
    );

    expect(result.map((item) => item.eventDate)).toEqual([
      "2026-08-05",
      "2026-08-18",
    ]);
    expect(nearestFloorPlanDate(result, "2026-08-04")).toBe(
      "2026-08-05",
    );
  });

  it("repairs duplicate party colors before a saved plan is displayed", async () => {
    const storage = new MemoryFloorPlanStorage();
    const saved = plan("2026-08-07");
    saved.events = [
      { ...saved.events[0], id: "event-one", color: "#BE123C" },
      { ...saved.events[0], id: "event-two", color: "#BE123C" },
    ];
    await storage.save(saved, "Duplicate saved party colors.");

    const [result] = await loadFloorPlanPublicationWindow(
      "2026-08-05",
      storage,
    );

    expect(result.events[0].color).not.toBe(result.events[1].color);
  });

  it("uses the supplied fallback when no saved event plan is available", () => {
    expect(nearestFloorPlanDate([], "2026-08-04", "2026-08-06")).toBe(
      "2026-08-06",
    );
  });
});
