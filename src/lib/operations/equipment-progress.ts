import type { EventPlan } from "@/lib/event-plans/types";
import type { EventServingPlan } from "./serving-plan";
import type { SetupStation } from "./setup-stations";
import { workspaceFingerprint } from "./workspace";

export type EquipmentProgress = {
  checked: string[];
  updatedAt: string | null;
  fingerprint: string;
  locked: boolean;
};

/** A refresh alone doesn't invalidate checks; changed setup requirements do. */
export function equipmentFingerprint(event: EventPlan, plan: EventServingPlan, stations: readonly SetupStation[]) {
  return workspaceFingerprint([
    event.source_event_id ?? String(event.id), event.date, event.time, String(event.guest_count),
    JSON.stringify(event.rooms), JSON.stringify(event.food), JSON.stringify(event.special_instructions ?? []),
    plan.ruleVersion, plan.source.eventRuleVersion, String(plan.servingLines),
    ...stations.map(({ id, items }) => JSON.stringify([id, items])),
  ]);
}
