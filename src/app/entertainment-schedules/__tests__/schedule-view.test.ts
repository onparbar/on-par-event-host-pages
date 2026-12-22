import { describe, expect, it } from "vitest";
import { getEntertainmentResource } from "@/lib/entertainment/resources";
import type { EntertainmentReservation } from "@/lib/entertainment/types";
import { blockLabel, blockTextColor, groupedResources, resourceRange } from "../schedule-view";

function reservation(resourceId: string, changes: Partial<EntertainmentReservation> = {}): EntertainmentReservation {
  const resource = getEntertainmentResource(resourceId)!;
  return {
    id: `hold-${resourceId}`, syncKey: null, localEventId: null, tripleseatEventId: "party-1",
    tripleseatBookingId: null, eventName: "Sample Party", operatingDate: "2027-01-09",
    resourceId, resourceName: resource.canonicalName, resourceCategory: resource.category,
    startAt: "2027-01-09T18:00:00Z", endAt: "2027-01-09T21:00:00Z",
    sourceStartAt: null, sourceEndAt: null, sourceResourceId: null,
    eventColor: "#0F766E", colorSource: "event-plan", source: "tripleseat", sourceReference: null,
    manualOverride: false, hasSourceUpdate: false, needsReview: false, reviewIssues: [],
    autoAssigned: false, notes: "", sourceUpdatedAt: null, lastTripleseatSyncAt: null,
    active: true, createdAt: "2027-01-08T16:00:00Z", updatedAt: "2027-01-08T16:00:00Z",
    updatedBy: "test", ...changes,
  };
}

describe("schedule display groups", () => {
  it("orders contiguous lanes numerically without changing the reservations or bridging gaps", () => {
    const lanes = [12, 1, 3, 11, 5, 9, 6, 8, 7, 10, 2].map((n) => reservation(`bowling-${n}`));
    const groups = groupedResources(lanes, new Set());
    expect(lanes[0].resourceId).toBe("bowling-12");
    expect(resourceRange(groups.get("hold-bowling-1")!)).toBe("Bowling 1–3");
    const run = groups.get("hold-bowling-5")!;
    expect(resourceRange(run)).toBe("Bowling 5–12");
    expect(run).toHaveLength(8);
    for (const follower of run.slice(1)) expect(groups.get(follower.id)).toEqual([]);
  });

  it("groups darts with matching warning codes but leaves pool and VIP rooms distinct", () => {
    const darts = [1, 2, 3].map((n) => reservation(`darts-${n}`, {
      needsReview: true, autoAssigned: true,
      reviewIssues: [{ code: "UNVERIFIED_ASSIGNMENT", message: `Check lane ${n}` }],
    }));
    const pool = reservation("pool-1");
    const vip = reservation("private-room-vip-2");
    const groups = groupedResources([...darts, pool, reservation("private-room-vip-1"), vip], new Set());
    expect(groups.size).toBe(3);
    expect(resourceRange(groups.get(darts[0].id)!)).toBe("Darts 1–3");
    expect(resourceRange([pool])).toBe("Pool 1");
    expect(resourceRange([vip])).toBe("VIP 2");
  });

  it.each([
    { tripleseatEventId: "party-2" }, { source: "manual" }, { eventColor: "#18332F" },
    { endAt: "2027-01-09T20:00:00Z" }, { manualOverride: true }, { needsReview: true },
    { hasSourceUpdate: true }, { active: false },
  ] satisfies Partial<EntertainmentReservation>[])("does not hide differing reservation state %o", (changes) => {
    expect(groupedResources([reservation("pool-1"), reservation("pool-2", changes)], new Set()).size).toBe(0);
  });

  it("requires an event ID, not a shared walk-in name", () => {
    const rows = [1, 2].map((n) => reservation(`bowling-${n}`, { source: "manual", tripleseatEventId: null }));
    expect(groupedResources(rows, new Set()).size).toBe(0);
    expect(groupedResources(rows.map((row) => ({ ...row, localEventId: "local-1" })), new Set()).size).toBe(2);
  });

  it("keeps conflicts and stacked rows separate but permits back-to-back reservations", () => {
    const rows = [reservation("shuffleboard-1"), reservation("shuffleboard-2")];
    const later = reservation("shuffleboard-2", {
      id: "later", tripleseatEventId: "party-2", startAt: "2027-01-09T21:00:00Z", endAt: "2027-01-09T22:00:00Z",
    });
    expect(groupedResources(rows, new Set([rows[1].id])).size).toBe(0);
    expect(groupedResources([...rows, later], new Set()).get(rows[0].id)).toEqual(rows);
    expect(groupedResources([...rows, { ...later, startAt: "2027-01-09T20:45:00Z" }], new Set()).size).toBe(0);
  });
});

describe("schedule block readability", () => {
  it("shortens names to fit and omits text on very narrow blocks", () => {
    const name = "Sample Booking Group";
    expect(blockLabel(name, 200)).toBe(name);
    expect(blockLabel(name, 60)).toBe("Sample");
    expect(blockLabel(name, 30)).toBe("SBG");
    expect(blockLabel(name, 10)).toBe("S");
    expect(blockLabel(name, 9)).toBe("");
  });

  it("chooses contrast against the translucent fill, not the unblended event color", () => {
    expect(blockTextColor("#18332F")).toBe("#FFFFFF");
    expect(blockTextColor("#FFFFFF")).toBe("#000000");
    expect(blockTextColor("#606060")).toBe("#000000");
  });
});
