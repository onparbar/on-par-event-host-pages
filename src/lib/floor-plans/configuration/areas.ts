import type { FloorPlanArea, FloorPlanAreaType, FloorPlanReservation } from "../types";

type AreaInput = Omit<
  FloorPlanArea,
  "capacity" | "isAda" | "canBeFoodTable" | "isReservable" | "isMovable"
> &
  Partial<
    Pick<
      FloorPlanArea,
      "capacity" | "isAda" | "canBeFoodTable" | "isReservable" | "isMovable"
    >
  >;

function area(input: AreaInput): FloorPlanArea {
  return {
    capacity: 0,
    isAda: false,
    canBeFoodTable: false,
    isReservable: true,
    isMovable: false,
    ...input,
  };
}

function rectangleTable(
  id: string,
  name: string,
  parentAreaId: string,
  x: number,
  y: number,
  width: number,
  height: number,
  shortLabel = "",
  capacity = 10,
) {
  return area({
    id,
    name,
    shortLabel,
    type: "rectangle-table",
    capacity,
    parentAreaId,
    x,
    y,
    width,
    height,
  });
}

function squareTable(
  id: string,
  name: string,
  parentAreaId: string,
  x: number,
  y: number,
  width: number,
  height: number,
) {
  return area({
    id,
    name,
    shortLabel: "",
    type: "square-table",
    capacity: 4,
    parentAreaId,
    x,
    y,
    width,
    height,
  });
}

function foodTable(
  id: string,
  name: string,
  parentAreaId: string,
  x: number,
  y: number,
  width: number,
  height: number,
  physicalAreaId?: string,
) {
  return area({
    id,
    name,
    shortLabel: "F",
    type: "rectangle-table",
    parentAreaId,
    x,
    y,
    width,
    height,
    isAda: true,
    canBeFoodTable: true,
    ...(physicalAreaId ? { physicalAreaId } : {}),
  });
}

function entertainmentArea(
  id: string,
  name: string,
  type: Extract<
    FloorPlanAreaType,
    "bowling" | "darts" | "pool" | "shuffleboard" | "mini-golf" | "room"
  >,
  entertainmentResourceId: string,
  x: number,
  y: number,
  width: number,
  height: number,
  shortLabel: string,
  capacity = 0,
) {
  return area({
    id,
    name,
    shortLabel,
    type,
    capacity,
    entertainmentResourceId,
    x,
    y,
    width,
    height,
  });
}

const baseAreas: FloorPlanArea[] = [
  area({ id: "facility", name: "Entire Facility", shortLabel: "FULL BUYOUT", type: "room", capacity: 500, x: 600, y: 0, width: 1100, height: 1080 }),
  area({ id: "main-dining", name: "Main Dining", shortLabel: "MAIN DINING", type: "seating-section", x: 1070, y: 720, width: 300, height: 210 }),
  area({ id: "wat-tables", name: "WAT Tables", shortLabel: "WAT", type: "seating-section", x: 910, y: 410, width: 70, height: 140 }),
  area({ id: "geg-tables", name: "GEG Tables", shortLabel: "GEG", type: "seating-section", x: 910, y: 840, width: 150, height: 125 }),
  area({ id: "level-up-seating", name: "Level Up Tables", shortLabel: "LEVEL UP", type: "seating-section", x: 915, y: 371, width: 63, height: 180 }),
  area({ id: "clubhouse-seating", name: "Clubhouse Seating", shortLabel: "CLUBHOUSE SEATING", type: "seating-section", x: 601, y: 344, width: 313, height: 38 }),
  entertainmentArea("big-show-karaoke", "The Big Show", "room", "private-room-big-show", 932, 0, 404, 222, "BIG SHOW", 100),
  entertainmentArea("disco-room", "The Disco Inferno", "room", "private-room-disco-inferno", 933, 0, 107, 67, "DISCO", 16),
  entertainmentArea("prime-room", "The Prime Room", "room", "private-room-prime", 1131, 0, 96, 57, "PRIME", 14),
  entertainmentArea("royal-room", "The Royal Room", "room", "private-room-royal", 1245, 0, 96, 34, "ROYAL", 10),
  entertainmentArea("gem-room", "The Gem Room", "room", "private-room-gem", 1237, 57, 97, 89, "GEM", 18),
  entertainmentArea("ocean-room", "The Ocean Room", "room", "private-room-ocean", 1237, 156, 96, 65, "OCEAN", 16),
  entertainmentArea("pool-1", "Pool Table 1", "pool", "pool-1", 979, 264, 39, 64, "1"),
  entertainmentArea("pool-2", "Pool Table 2", "pool", "pool-2", 1032, 264, 39, 64, "2"),
  entertainmentArea("pool-3", "Pool Table 3", "pool", "pool-3", 1079, 264, 39, 64, "3"),
  entertainmentArea("shuffleboard-1", "Shuffleboard Table 1", "shuffleboard", "shuffleboard-1", 1251, 221, 22, 107, "1"),
  entertainmentArea("shuffleboard-2", "Shuffleboard Table 2", "shuffleboard", "shuffleboard-2", 1305, 221, 22, 107, "2"),
  entertainmentArea("level-up-mini-golf", "Level Up Mini Golf", "mini-golf", "mini-golf-level-up", 690, 487, 164, 42, "MINI GOLF"),
  entertainmentArea("wild-axe-mini-golf", "Wild Axe Mini Golf", "mini-golf", "mini-golf-wild-axe", 730, 719, 164, 42, "MINI GOLF"),
  entertainmentArea("great-escape-mini-golf", "Great Escape Mini Golf", "mini-golf", "mini-golf-great-escape", 622, 818, 164, 41, "MINI GOLF"),
  entertainmentArea("vip-1", "VIP 1", "room", "private-room-vip-1", 1072, 544, 120, 80, "VIP 1", 16),
  entertainmentArea("vip-2", "VIP 2", "room", "private-room-vip-2", 1197, 544, 136, 80, "VIP 2", 16),
  rectangleTable("vip1-extra-front-1", "VIP 1 Extra Table 1", "vip-1", 1047, 392, 19, 48, "", 6),
  rectangleTable("vip1-extra-front-2", "VIP 1 Extra Table 2", "vip-1", 1094, 392, 18, 48, "", 6),
  rectangleTable("vip1-extra-front-3", "VIP 1 Extra Table 3", "vip-1", 1050, 454, 19, 48, "", 6),
  rectangleTable("vip1-extra-front-4", "VIP 1 Extra Table 4", "vip-1", 1096, 454, 18, 48, "", 6),
  area({ id: "vip1-conversation-wall", name: "VIP Shared Conversation Wall", shortLabel: "CONVO", type: "seating-section", capacity: 12, parentAreaId: "vip-1", x: 1163, y: 397, width: 88, height: 44 }),
  area({ id: "vip1-extra-convo", name: "VIP 1 Lower Conversation Wall", shortLabel: "CONVO", type: "seating-section", capacity: 12, parentAreaId: "vip-1", x: 1164, y: 448, width: 87, height: 52 }),
  foodTable("vip1-food-table", "VIP 1 ADA Food Table", "vip-1", 1118, 506, 73, 28),
  foodTable("vip2-food-table", "VIP 2 ADA Food Table", "vip-2", 1214, 505, 73, 28),
  rectangleTable("vip2-extra-bowling-table", "VIP 2 Extra Table", "vip-2", 1320, 488, 56, 21),
  rectangleTable("main-rect-left-1", "Main Dining Table L1", "main-dining", 1084, 758, 55, 19),
  rectangleTable("main-rect-left-2", "Main Dining Table L2", "main-dining", 1081, 797, 55, 19),
  rectangleTable("main-rect-left-3", "Main Dining Table L3", "main-dining", 1084, 836, 55, 19),
  area({ ...rectangleTable("main-rect-left-4", "Main Dining Table L4", "main-dining", 1081, 872, 59, 23), canBeFoodTable: true, isAda: true }),
  rectangleTable("main-rect-center-1", "Main Dining Table C1", "main-dining", 1196, 755, 19, 55),
  rectangleTable("main-rect-center-2", "Main Dining Table C2", "main-dining", 1251, 755, 19, 55),
  rectangleTable("main-rect-right-1", "Main Dining Table R1", "main-dining", 1296, 791, 55, 19),
  rectangleTable("main-rect-right-2", "Main Dining Table R2", "main-dining", 1296, 830, 55, 19),
  area({ ...rectangleTable("main-rect-right-3", "Main Dining Table R3", "main-dining", 1294, 867, 59, 23), canBeFoodTable: true, isAda: true }),
  area({ id: "main-convo-1", name: "Main Dining Conversation Wall 1", shortLabel: "CONVO", type: "seating-section", capacity: 12, parentAreaId: "main-dining", x: 1187, y: 833, width: 75, height: 33 }),
  area({ id: "main-convo-2", name: "Main Dining Conversation Wall 2", shortLabel: "CONVO", type: "seating-section", capacity: 12, parentAreaId: "main-dining", x: 1186, y: 874, width: 74, height: 33 }),
  squareTable("main-round-left", "Main Dining Square Table 1", "main-dining", 1148, 737, 28, 26),
  squareTable("main-round-center", "Main Dining Square Table 2", "main-dining", 1292, 737, 28, 26),
  squareTable("main-round-right", "Main Dining Square Table 3", "main-dining", 1337, 740, 27, 26),
  area({ ...rectangleTable("ge-table-1", "GEG Table 1", "geg-tables", 919, 849, 49, 20, "GEG"), canBeFoodTable: true }),
  area({ ...rectangleTable("ge-table-2", "GEG Table 2", "geg-tables", 919, 883, 49, 20, "GEG"), canBeFoodTable: true }),
  area({ ...rectangleTable("ge-table-3", "GEG Table 3", "geg-tables", 919, 919, 49, 20, "GEG"), canBeFoodTable: true }),
  area({ ...foodTable("ge-food-table", "GEG Food Table (Table 3)", "geg-tables", 919, 919, 49, 20, "ge-table-3"), isAda: false }),
  squareTable("level-up-square-1", "Clubhouse Square Table 1", "clubhouse-seating", 685, 355, 18, 18),
  squareTable("level-up-square-2", "Clubhouse Square Table 2", "clubhouse-seating", 730, 355, 19, 18),
  squareTable("level-up-square-3", "Clubhouse Square Table 3", "clubhouse-seating", 782, 355, 20, 20),
  squareTable("level-up-square-4", "Clubhouse Square Table 4", "clubhouse-seating", 836, 355, 20, 20),
  squareTable("level-up-square-5", "Clubhouse Square Table 5", "clubhouse-seating", 886, 355, 19, 18),
  squareTable("level-up-square-6", "Level Up Square Table 6", "level-up-seating", 937, 377, 20, 18),
  area({ id: "darts-convo", name: "Main Dining Conversation Seating by Darts", shortLabel: "DARTS", type: "seating-section", capacity: 18, parentAreaId: "main-dining", x: 1382, y: 904, width: 54, height: 36 }),
  foodTable("karaoke-food", "Big Show ADA Food Table 1", "big-show-karaoke", 1138, 184, 48, 30),
  foodTable("karaoke-food-2", "Big Show ADA Food Table 2", "big-show-karaoke", 1188, 184, 48, 30),
  area({ id: "patio-reserved", name: "Patio", shortLabel: "PATIO", type: "room", x: 1010, y: 965, width: 460, height: 110 }),
  foodTable("main-food-1", "Main Dining ADA Food Table 1", "main-dining", 1081, 872, 59, 23, "main-rect-left-4"),
  foodTable("main-food-2", "Main Dining ADA Food Table 2", "main-dining", 1294, 867, 59, 23, "main-rect-right-3"),
  area({ id: "clubhouse", name: "The Clubhouse", shortLabel: "CLUBHOUSE", type: "room", x: 664, y: 0, width: 252, height: 180 }),
  rectangleTable("wat-table-1", "WAT Table 1", "wat-tables", 919, 423, 56, 22, "WAT"),
  rectangleTable("wat-table-2", "WAT Table 2", "wat-tables", 919, 476, 56, 22, "WAT"),
  rectangleTable("wat-table-3", "WAT Table 3", "wat-tables", 919, 523, 55, 22, "WAT"),
  area({ id: "map-wat-square", name: "Square Table Below WAT", shortLabel: "", type: "square-table", capacity: 4, x: 934, y: 569, width: 18, height: 18 }),
  area({ id: "map-lane-rail", name: "Counter Below Lane 12", shortLabel: "", type: "rectangle-table", capacity: 6, x: 1466, y: 858, width: 89, height: 11 }),
];

const bowlingRows: Record<number, [number, number, number, number]> = {
  1: [1466, 424, 103, 29], 2: [1466, 457, 103, 29], 3: [1466, 497, 103, 29], 4: [1466, 530, 103, 29],
  5: [1466, 575, 103, 29], 6: [1466, 609, 103, 29], 7: [1466, 649, 103, 29], 8: [1466, 682, 103, 30],
  9: [1466, 722, 103, 29], 10: [1466, 755, 103, 29], 11: [1466, 796, 103, 29], 12: [1466, 828, 103, 31],
};

const dartRows: Record<number, [number, number, number, number]> = {
  1: [1507, 894, 67, 24], 2: [1507, 937, 67, 24], 3: [1507, 980, 67, 24], 4: [1507, 1016, 67, 24], 5: [1507, 1055, 67, 24],
};

export const AREAS: readonly FloorPlanArea[] = [
  ...baseAreas,
  ...Object.entries(bowlingRows).map(([number, [x, y, width, height]]) =>
    entertainmentArea(`bowling-${number}`, `Bowling Lane ${number}`, "bowling", `bowling-${number}`, x, y, width, height, number),
  ),
  ...Object.entries(dartRows).map(([number, [x, y, width, height]]) =>
    entertainmentArea(`darts-${number}`, `Dart Lane ${number}`, "darts", `darts-${number}`, x, y, width, height, number),
  ),
] as const;

export const DISPLAY_AREAS = AREAS.filter((item) => !item.physicalAreaId);

const AREA_BY_ID = new Map(AREAS.map((item) => [item.id, item]));
const AREA_BY_ENTERTAINMENT_RESOURCE = new Map(
  AREAS.flatMap((item) =>
    item.entertainmentResourceId
      ? [[item.entertainmentResourceId, item] as const]
      : [],
  ),
);

export function getFloorPlanArea(areaId: string) {
  return AREA_BY_ID.get(areaId) ?? null;
}

export function floorPlanAreaAssignmentType(
  area: FloorPlanArea,
  markAsFoodTable: boolean,
): Exclude<FloorPlanReservation["reservationType"], "custom"> {
  if (area.canBeFoodTable && (markAsFoodTable || area.capacity === 0)) return "food-table";
  if (area.capacity > 0 && (area.type === "rectangle-table" || area.type === "square-table")) return "seating";
  return "room";
}

/** These rooms are event seating even though they also have booking resources. */
export function areaUsesSeatingBuffer(areaId: string) {
  const area = getFloorPlanArea(areaId);
  return Boolean(area && (!area.entertainmentResourceId ||
    ["vip-1", "vip-2", "big-show-karaoke"].includes(area.id)));
}

export function getPhysicalFloorPlanAreaId(areaId: string) {
  return getFloorPlanArea(areaId)?.physicalAreaId ?? areaId;
}

export function getAreaForEntertainmentResource(resourceId: string) {
  return AREA_BY_ENTERTAINMENT_RESOURCE.get(resourceId) ?? null;
}

export const VIP1_BASE_SEATING_CAPACITY = 52;
export const VIP1_OVERFLOW_SECTIONS = ["level-up-seating", "clubhouse-seating"] as const;
export const VIP1_CONVERSATION_WALL_AREA_ID = "vip1-extra-convo";
export const VIP1_LEVEL_UP_OVERFLOW_ORDER = ["level-up-square-6", "wat-table-1", "wat-table-2", "wat-table-3"] as const;
const BIG_SHOW_PRIVATE_ROOMS = new Set(["disco-room", "prime-room", "royal-room", "gem-room", "ocean-room"]);

/** The revised purple boundary includes each private room, not just karaoke. */
export function bigShowSharedFootprint(leftAreaId: string, rightAreaId: string) {
  const inside = (areaId: string) => BIG_SHOW_PRIVATE_ROOMS.has(areaId) || getFloorPlanArea(areaId)?.parentAreaId === "big-show-karaoke";
  return (leftAreaId === "big-show-karaoke" && inside(rightAreaId)) ||
    (rightAreaId === "big-show-karaoke" && inside(leftAreaId));
}

export function floorPlanAreaBelongsToSection(areaId: string, sectionId: string) {
  const item = getFloorPlanArea(areaId);
  if (!item) return false;
  return item.id === sectionId || item.parentAreaId === sectionId ||
    (sectionId === "vip-2" && item.id === "vip1-conversation-wall") ||
    (sectionId === "big-show-karaoke" && BIG_SHOW_PRIVATE_ROOMS.has(item.id)) ||
    // The Level Up edge tables keep their legacy IDs and WAT contract mapping.
    (sectionId === "level-up-seating" && item.parentAreaId === "wat-tables") ||
    (sectionId === "clubhouse" && item.parentAreaId === "clubhouse-seating");
}

export function floorPlanSeatingAreaEligible(areaId: string, contractedAreaIds: readonly string[], guestCount: number) {
  return contractedAreaIds.includes("facility") || contractedAreaIds.some((sectionId) => floorPlanAreaBelongsToSection(areaId, sectionId)) ||
    (guestCount > VIP1_BASE_SEATING_CAPACITY && contractedAreaIds.includes("vip-1") &&
      VIP1_OVERFLOW_SECTIONS.some((sectionId) => floorPlanAreaBelongsToSection(areaId, sectionId)));
}

export function seatingTablesForArea(areaId: string) {
  return seatingInventoryForArea(areaId).filter((item) => item.type === "rectangle-table" || item.type === "square-table");
}

export function seatingInventoryForArea(areaId: string) {
  return AREAS.filter(
    (item) => floorPlanAreaBelongsToSection(item.id, areaId) && item.capacity > 0 &&
      // VIP 1 no longer automatically claims the upper, karaoke-side wall.
      !(areaId === "vip-1" && item.id === "vip1-conversation-wall") &&
      item.isReservable &&
      (item.type === "rectangle-table" || item.type === "square-table" ||
        item.type === "seating-section"),
  );
}

export function foodTablesNearArea(areaId: string) {
  const direct = AREAS.filter(
    (item) => item.canBeFoodTable && item.capacity === 0 && item.parentAreaId === areaId,
  );
  const directIds = new Set(direct.map((item) => item.id));
  const parent = getFloorPlanArea(areaId);
  const distance = (item: FloorPlanArea) =>
    parent
      ? Math.hypot(
          item.x + item.width / 2 - (parent.x + parent.width / 2),
          item.y + item.height / 2 - (parent.y + parent.height / 2),
        )
      : 0;
  const nearby = AREAS.filter(
    (item) => item.canBeFoodTable && item.capacity === 0 && !directIds.has(item.id),
  ).sort((left, right) => {
    const distanceDifference = distance(left) - distance(right);
    return distanceDifference || left.id.localeCompare(right.id);
  });
  return [...direct, ...nearby];
}

export function requiredFoodTableCount(guestCount: number) {
  return guestCount > 100 ? 2 : 1;
}
