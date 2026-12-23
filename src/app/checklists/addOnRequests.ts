import type { EventChecklistState } from "@/lib/checklist-model";
import type { EventFoodDelivery } from "@/lib/gotab/delivery";

export function addOnRequests(
  kitchenId: string,
  saved: readonly EventFoodDelivery[] | null,
  submitted: readonly EventFoodDelivery[] = [],
  evidence: EventChecklistState["taskEvidence"] = {},
) {
  // A submit result can precede the next poll. Prefer the server history on a tie.
  const latest = new Map<string, EventFoodDelivery>();
  for (const row of [...submitted, ...(saved ?? [])]) {
    if (row.eventId !== kitchenId) continue;
    const prior = latest.get(row.requestId);
    if (!prior || (Date.parse(row.updatedAt) || 0) >= (Date.parse(prior.updatedAt) || 0)) latest.set(row.requestId, row);
  }
  const deliveries = [...latest.values()].sort((a, b) =>
    Date.parse(b.requestedAt || b.updatedAt) - Date.parse(a.requestedAt || a.updatedAt));
  const original: EventFoodDelivery[] = [];
  const open: EventFoodDelivery[] = [];
  const closed: EventFoodDelivery[] = [];
  for (const row of deliveries) {
    if (row.sourceType === "TRIPLESEAT_CONTRACT" || row.sourceType === "VIP_ADDON" && !row.sourceKey.startsWith("addon:")) {
      original.push(row);
    } else if (!["EVENT_HOST_ADDON", "VIP_ADDON", "REFILL"].includes(row.sourceType ?? "") ||
        ["CANCELLED", "FAILED", "DRY_RUN"].includes(row.status) || evidence[`workspace:request:${row.requestId}:fulfilled`]) {
      closed.push(row);
    } else {
      open.push(row);
    }
  }
  return { original, open, closed, deliveries: saved === null ? null : deliveries };
}
