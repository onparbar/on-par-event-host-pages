import "server-only";
import { createHash } from "node:crypto";
import type { AdminEventCompleteness, AdminOperationsConflict } from "@/lib/admin-operations";
import { getChecklistRecord, saveChecklist } from "@/lib/checklist-storage";
import type { EventPlan, TripleseatEventPlanSource } from "@/lib/event-plans/types";
import type { FloorPlanDocument } from "@/lib/floor-plans/types";
import type { KitchenChecklist } from "@/lib/kitchen/types";
import { StaleSaveError } from "@/lib/stale-save";
import { eventReview, type Area, type ReadinessApproval } from "./admin-readiness";

// Positive IDs are event checklists; negative IDs belong to setup. Zero is outside both namespaces.
const recordId = 0;
const recordName = "__admin_readiness__";
const task = "readiness:v1";
type Approvals = Record<string, ReadinessApproval>;

export async function loadReadinessSnapshot() {
  const record = await getChecklistRecord(recordId);
  const entries: unknown = record?.tasks[task];
  if (record && (record.eventName !== recordName || record.status !== "draft" ||
      !entries || typeof entries !== "object" || Array.isArray(entries))) {
    throw new Error("Invalid readiness record.");
  }
  return { entries: (entries ?? {}) as Approvals, updatedAt: record?.updatedAt ?? null };
}

function key(event: AdminEventCompleteness, area: Area) {
  return JSON.stringify([event.date, event.eventId, event.sourceEventId, area]);
}

export function readinessFor(event: AdminEventCompleteness, conflicts: AdminOperationsConflict[], entries: Approvals,
  plan: EventPlan, source: TripleseatEventPlanSource | null, kitchen: KitchenChecklist | null, floorPlan: FloorPlanDocument | null) {
  const readiness: NonNullable<AdminEventCompleteness["readiness"]> = {};
  const floorEvent = floorPlan?.events.find(e => e.tripleseatEventId === String(plan.id) ||
    e.source.sourceEventIds?.includes(String(plan.id)));
  // Include actual assignments and quantities, not just their counts. A routine sync isn't a change.
  const evidence = {
    Staff: event.assignedStaff,
    "Floor plan": floorPlan?.reservations.filter(r => r.floorPlanEventId === floorEvent?.id)
      .map(r => JSON.stringify([r.areaId, r.reservationType, r.startAt, r.endAt, r.customGeometry])).sort(),
    Kitchen: [plan.food, kitchen?.timing.foodReadyBy, kitchen?.sections.flatMap(s => s.rows.map(r =>
      [r.key, r.foodName, r.quantity, r.unit, r.numberOfPans, r.panSize]))],
    Itinerary: [plan.rooms, plan.food, plan.drink_options, plan.entertainment],
    Contract: [source?.sourceUpdatedAt ?? plan.source_updated_at, plan.verification_status, plan.review_reasons, plan.rooms,
      plan.food, plan.drink_options, plan.entertainment],
    Schedule: plan.entertainment,
  };
  for (const cell of eventReview(event, conflicts).cells) {
    if (!cell.flagged) continue;
    const id = key(event, cell.area);
    const overlaps = cell.conflicts.map(c =>
      JSON.stringify([c.kind, c.resourceId, c.startAt, c.endAt, c.blocking, [...c.eventIds].sort()])).sort();
    const fingerprint = createHash("sha256").update(JSON.stringify([
      id, event.eventName, event.time, event.guestCount, cell.checks, overlaps, evidence[cell.area],
    ])).digest("hex");
    const saved = entries[id];
    readiness[cell.area] = { fingerprint, approvedAt: saved?.fingerprint === fingerprint ? saved.approvedAt : null };
  }
  return readiness;
}

export async function saveReadinessApproval(event: AdminEventCompleteness, area: Area, approval: ReadinessApproval) {
  const { entries, updatedAt } = await loadReadinessSnapshot();
  const id = key(event, area);
  const previous = entries[id];
  const current = previous?.fingerprint === approval.fingerprint ? previous.approvedAt : null;
  if (current !== approval.approvedAt) throw new StaleSaveError();
  const approvedAt = current ? null : new Date().toISOString();
  if (approvedAt) entries[id] = { fingerprint: approval.fingerprint, approvedAt };
  else delete entries[id];
  await saveChecklist({
    eventId: recordId, eventName: recordName, eventDate: "2099-12-31", action: "save",
    expectedUpdatedAt: updatedAt, checklist: { tasks: { [task]: entries } },
  });
  return { fingerprint: approval.fingerprint, approvedAt };
}
