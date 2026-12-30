import { describe, expect, it } from "vitest";
import {
  AREAS,
  VIP1_BASE_SEATING_CAPACITY,
  bigShowSharedFootprint,
  floorPlanAreaAssignmentType,
  floorPlanSeatingAreaEligible,
  getFloorPlanArea,
  seatingInventoryForArea,
} from "../configuration/areas";

describe("confirmed floor-map inventory", () => {
  it("counts only the 45 confirmed locations, excluding round bowling tables and food aliases", () => {
    const byCapacity = {
      4: [
        "map-wat-square", "level-up-square-1", "level-up-square-2", "level-up-square-3",
        "level-up-square-4", "level-up-square-5", "level-up-square-6",
        "main-round-left", "main-round-center", "main-round-right",
      ],
      6: ["vip1-extra-front-1", "vip1-extra-front-2", "vip1-extra-front-3", "vip1-extra-front-4", "map-lane-rail"],
      10: [
        "vip2-extra-bowling-table", "royal-room", "wat-table-1", "wat-table-2", "wat-table-3",
        "ge-table-1", "ge-table-2", "ge-table-3", "main-rect-left-1", "main-rect-left-2",
        "main-rect-left-3", "main-rect-left-4", "main-rect-center-1", "main-rect-center-2",
        "main-rect-right-1", "main-rect-right-2", "main-rect-right-3",
      ],
      12: ["vip1-conversation-wall", "vip1-extra-convo", "main-convo-1", "main-convo-2"],
      14: ["prime-room"],
      16: ["vip-1", "vip-2", "disco-room", "ocean-room"],
      18: ["gem-room", "darts-convo"],
      100: ["big-show-karaoke"],
      500: ["facility"],
    };
    expect(AREAS.filter((area) => area.capacity > 0)).toHaveLength(45);
    for (const [capacity, ids] of Object.entries(byCapacity)) {
      for (const id of ids) expect(getFloorPlanArea(id)?.capacity, id).toBe(Number(capacity));
    }
  });

  it("counts the karaoke-side wall for VIP 2 only, keeping manual VIP 1 use valid", () => {
    const capacity = (id: string) => seatingInventoryForArea(id)
      .reduce((sum, area) => sum + area.capacity, getFloorPlanArea(id)!.capacity);
    expect(capacity("vip-1")).toBe(52);
    expect(capacity("vip-1")).toBe(VIP1_BASE_SEATING_CAPACITY);
    expect(capacity("vip-2")).toBe(38);
    expect(floorPlanSeatingAreaEligible("vip1-conversation-wall", ["vip-1"], 52)).toBe(true);
    expect(floorPlanSeatingAreaEligible("wat-table-1", ["vip-1"], 52)).toBe(false);
    expect(floorPlanSeatingAreaEligible("wat-table-1", ["vip-1"], 53)).toBe(true);
  });

  it("reserves all five rooms with The Big Show without adding their seats again", () => {
    const rooms = AREAS.filter((area) => area.type === "room" && bigShowSharedFootprint("big-show-karaoke", area.id));
    expect(rooms.map((room) => room.id).sort()).toEqual(["disco-room", "gem-room", "ocean-room", "prime-room", "royal-room"]);
    expect(seatingInventoryForArea("big-show-karaoke")).toEqual([]);
  });

  it.each([
    ["map-wat-square", 943, 578],
    ["map-lane-rail", 1511, 864],
  ] as const)("places %s as a standalone seating option", (id, x, y) => {
    const area = getFloorPlanArea(id)!;
    expect(area.isReservable).toBe(true);
    expect(area.parentAreaId).toBeUndefined();
    expect(floorPlanAreaAssignmentType(area, false)).toBe("seating");
    expect(Math.round(area.x + area.width / 2)).toBe(x);
    expect(Math.round(area.y + area.height / 2)).toBe(y);
  });
});
