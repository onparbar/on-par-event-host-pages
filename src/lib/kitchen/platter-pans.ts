import type { PlatterRule } from "./config";
import type { PanSize } from "./types";

/** Serving line only. Additional platters of the same food replenish its existing pans. */
export function groupHotPlatterTypes<T extends string>(types: readonly T[]): { panSize: PanSize; foods: T[] }[] {
  const foods = [...new Set(types)];
  if (foods.length === 1) return [{ panSize: "1/2", foods: [foods[0], foods[0]] }];
  const groups: { panSize: PanSize; foods: T[] }[] = [];
  while (foods.length) {
    // Four types fill two pairs; taking a triple would leave one type by itself.
    const halves = foods.length === 2 || foods.length === 4;
    groups.push({ panSize: halves ? "1/2" : "1/3", foods: foods.splice(0, halves ? 2 : 3) });
  }
  return groups;
}

export function getPlatterPanAllocation(
  rule: PlatterRule,
  platterCount: number,
  preferredPanSize: PanSize,
): { numberOfPans: number | null; panSize: PanSize | null } {
  if (!rule.pansPerPlatter) {
    return { numberOfPans: null, panSize: null };
  }
  const panSize = rule.pansPerPlatter[preferredPanSize] === null
    ? "1/2"
    : preferredPanSize;
  const pansPerPlatter = rule.pansPerPlatter[panSize];
  return {
    numberOfPans: pansPerPlatter === null ? null : platterCount * pansPerPlatter,
    panSize,
  };
}
