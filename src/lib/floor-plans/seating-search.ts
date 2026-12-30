import { floorPlanAreaBelongsToSection, getPhysicalFloorPlanAreaId } from "./configuration/areas";
import type { FloorPlanArea } from "./types";

export type SeatingSearchResult = {
  tables: FloorPlanArea[];
  status: "complete" | "search-incomplete" | "no-valid-combination" | "missing-source";
  explored: number;
};

function center(table: FloorPlanArea) {
  return { x: table.x + table.width / 2, y: table.y + table.height / 2 };
}

/** Grow from a table in breadth-first order so every prefix is connected.
 * A room's mapped extra seats belong with it even if the room center is far away. */
function* seatingGroups(tables: readonly FloorPlanArea[]) {
  const unseen = new Set(tables);
  while (unseen.size) {
    const first = unseen.values().next().value!;
    const queue = [first];
    unseen.delete(first);
    for (const table of queue) {
      const left = center(table);
      for (const other of unseen) {
        const right = center(other);
        const adjacentVips = (table.id === "vip-1" && other.id === "vip-2") ||
          (table.id === "vip-2" && other.id === "vip-1");
        if (adjacentVips || Math.hypot(left.x - right.x, left.y - right.y) <= 90 ||
          (table.type === "room" && floorPlanAreaBelongsToSection(other.id, table.id)) ||
          (other.type === "room" && floorPlanAreaBelongsToSection(table.id, other.id))) {
          unseen.delete(other);
          queue.push(other);
        }
      }
    }
    yield queue;
  }
}

export function isConnectedSeating(tables: readonly FloorPlanArea[]) {
  return !tables.length || seatingGroups(tables).next().value?.length === tables.length;
}

/** Exact capacity/radius search, followed by bounded grouping optimization.
 * A valid seed is reconstructed before optimization, even above 32 tables. */
export function searchSeatingCombination(
  tables: readonly FloorPlanArea[],
  guestCount: number,
  reservedSeating: readonly FloorPlanArea[] = [],
  foodTables: readonly FloorPlanArea[] = [],
  maxNodes = 50_000,
  priorAreaIds?: ReadonlySet<string>,
): SeatingSearchResult {
  if (!Number.isInteger(guestCount) || guestCount < 0) {
    return { tables: [], status: "missing-source", explored: 0 };
  }
  if (guestCount === 0) return { tables: [], status: "complete", explored: 0 };
  const physicalIds = new Set<string>();
  let candidates = tables.filter((table) => {
    const id = getPhysicalFloorPlanAreaId(table.id);
    if (physicalIds.has(id) || !table.isReservable || !Number.isInteger(table.capacity) || table.capacity <= 0 ||
      !["rectangle-table", "square-table", "seating-section"].includes(table.type)) return false;
    physicalIds.add(id);
    return true;
  });
  if (candidates.reduce((total, table) => total + table.capacity, 0) < guestCount) {
    return { tables: [], status: "no-valid-combination", explored: 0 };
  }
  // Ensure even a bounded search starts with a connected fallback, including any saved seats.
  function connectedSeed(available: readonly FloorPlanArea[]) {
    for (const group of seatingGroups([...reservedSeating, ...available])) {
      let anchors = reservedSeating.length;
      let needed = guestCount;
      const seed: FloorPlanArea[] = [];
      for (const table of group) {
        if (reservedSeating.includes(table)) anchors -= 1;
        else { needed -= table.capacity; seed.push(table); }
        if (!anchors && needed <= 0) return seed;
      }
    }
    return null;
  }
  // Keep a prior grouping only when it can still seat the party together.
  const prior = candidates.filter((table) => priorAreaIds?.has(getPhysicalFloorPlanAreaId(table.id)));
  if (prior.length && connectedSeed(prior)) candidates = prior;
  const distances = new Map(candidates.map((table) => {
    const point = center(table);
    return [table.id, foodTables.length ? Math.min(...foodTables.map((food) => {
      const anchor = center(food);
      return Math.hypot(point.x - anchor.x, point.y - anchor.y);
    })) : 0];
  }));
  // Find the closest food radius with a sufficient connected group, not just enough total seats.
  const byDistance = [...candidates].sort((left, right) => distances.get(left.id)! - distances.get(right.id)!);
  let capacity = 0;
  let radius = 0;
  let seed: FloorPlanArea[] | null = null;
  for (const [index, table] of byDistance.entries()) {
    capacity += table.capacity;
    radius = distances.get(table.id)!;
    if (capacity < guestCount || distances.get(byDistance[index + 1]?.id) === radius) continue;
    seed = connectedSeed(byDistance.slice(0, index + 1));
    if (seed) break;
  }
  if (!seed) return { tables: [], status: "no-valid-combination", explored: 0 };
  candidates = candidates.filter((table) => distances.get(table.id)! <= radius);
  const limit = seed.reduce((total, table) => total + table.capacity, 0);
  const reachable: Set<number>[] = Array.from({ length: candidates.length + 1 }, () => new Set<number>());
  reachable[candidates.length].add(0);
  for (let index = candidates.length - 1; index >= 0; index -= 1) {
    for (const value of reachable[index + 1]) {
      reachable[index].add(value);
      if (value + candidates[index].capacity <= limit) reachable[index].add(value + candidates[index].capacity);
    }
  }
  const score = (selected: readonly FloorPlanArea[]) => {
    const proximity = selected.reduce((total, table, index) => {
      const point = center(table);
      const anchors = reservedSeating.length ? reservedSeating : selected.slice(0, index);
      return total + anchors.reduce((sum, anchor) => {
        const other = center(anchor);
        return sum + Math.hypot(point.x - other.x, point.y - other.y);
      }, 0);
    }, 0);
    return [selected.reduce((total, table) => total + table.capacity, 0), selected.length, proximity];
  };
  let best = candidates.filter((table) => seed.includes(table));
  let bestScore = score(best);
  let explored = 0;
  let incomplete = false;
  const selected: FloorPlanArea[] = [];
  function visit(index: number, needed: number) {
    if (explored >= maxNodes) { incomplete = true; return; }
    explored += 1;
    if (needed === 0) {
      if (!isConnectedSeating([...reservedSeating, ...selected])) return;
      const nextScore = score(selected);
      const firstDifference = nextScore.findIndex((value, position) => value !== bestScore[position]);
      if (firstDifference >= 0 && nextScore[firstDifference] < bestScore[firstDifference]) {
        best = [...selected];
        bestScore = nextScore;
      }
      return;
    }
    if (index === candidates.length || !reachable[index].has(needed)) return;
    const table = candidates[index];
    if (reachable[index + 1].has(needed - table.capacity)) {
      selected.push(table);
      visit(index + 1, needed - table.capacity);
      selected.pop();
    }
    if (reachable[index + 1].has(needed)) visit(index + 1, needed);
  }
  for (const target of [...reachable[0]].filter((value) => value >= guestCount).sort((a, b) => a - b)) {
    visit(0, target);
    if (incomplete || bestScore[0] === target) break;
  }
  return { tables: best, status: incomplete ? "search-incomplete" : "complete", explored };
}
