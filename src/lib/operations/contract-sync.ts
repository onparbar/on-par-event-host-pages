import "server-only";

import { isValidEntertainmentDate } from "@/lib/entertainment/time";
import { getEventPlanStorage, type EventPlanStorage, type StoredEventPlan } from "@/lib/event-plans/storage";
import { getTripleseatAdapter, type TripleseatAdapter } from "@/lib/kitchen/tripleseat";
import { StaleSaveError } from "@/lib/stale-save";
import { readOriginalContractSource, validateOriginalContractSnapshot } from "./contract-source";
import { isPreviewReviewOnly } from "./preview-review";

export type ContractSyncInput = { date: string; eventIds: string[] };
type ContractSyncStatus = "updated" | "unchanged" | "unavailable" | "conflict" | "error";
type Options = {
  now?: Date;
  env?: Readonly<Record<string, string | undefined>>;
  storage?: Pick<EventPlanStorage, "findById" | "saveContractSnapshot">;
  adapter?: Pick<TripleseatAdapter, "sourceMode" | "fetchContractSource">;
  readSource?: typeof readOriginalContractSource;
};

export function parseContractSyncInput(value: unknown): ContractSyncInput | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const body = value as Record<string, unknown>;
  if (Object.keys(body).some((key) => key !== "date" && key !== "eventIds") ||
      typeof body.date !== "string" || !isValidEntertainmentDate(body.date) ||
      !Array.isArray(body.eventIds) || body.eventIds.length < 1 || body.eventIds.length > 15 ||
      !body.eventIds.every((id) => typeof id === "string" && /^[1-9]\d{0,15}$/.test(id) && Number.isSafeInteger(Number(id))) ||
      new Set(body.eventIds).size !== body.eventIds.length) return null;
  return { date: body.date, eventIds: [...body.eventIds] };
}

function ownsEvent(row: StoredEventPlan | null, eventId: string, date: string): row is StoredEventPlan {
  return Boolean(row?.active && row.eventId === eventId && row.eventDate === date &&
    row.plan && typeof row.plan === "object" && !Array.isArray(row.plan) && row.plan.id === Number(eventId) && row.plan.date === date &&
    (row.plan.source_event_id === undefined || row.plan.source_event_id === eventId) &&
    row.sourceSnapshot && typeof row.sourceSnapshot === "object" && !Array.isArray(row.sourceSnapshot) &&
    row.sourceSnapshot.eventId === eventId && row.sourceSnapshot.localDate === date);
}

/** Attach only a safe original-document snapshot; never regenerate an itinerary or reset manual edits. */
export async function syncOriginalContracts(requested: unknown, options: Options = {}) {
  const input = parseContractSyncInput(requested);
  if (!input) throw new TypeError("Choose one date and 1–15 distinct event IDs.");
  const results: Array<{ eventId: string; status: ContractSyncStatus }> = [];
  let written = 0;
  const summary = (skipped?: "non-production") => ({
    date: input.date, requested: input.eventIds.length, written,
    updated: results.filter(({ status }) => status === "updated").length,
    unchanged: results.filter(({ status }) => status === "unchanged").length,
    unavailable: results.filter(({ status }) => status === "unavailable").length,
    conflicts: results.filter(({ status }) => status === "conflict").length,
    failed: results.filter(({ status }) => status === "error").length,
    incomplete: Boolean(skipped) || results.some(({ status }) => status !== "updated" && status !== "unchanged"),
    ...(skipped ? { skipped } : {}), results,
  });
  const env = options.env ?? process.env;
  if (isPreviewReviewOnly(env) || env.VERCEL_ENV !== "production") return summary("non-production");
  const now = options.now ?? new Date();
  if (!Number.isFinite(now.getTime())) throw new TypeError("A valid contract check time is required.");
  const adapter = options.adapter ?? getTripleseatAdapter();
  if (adapter.sourceMode !== "live" || !adapter.fetchContractSource) {
    results.push(...input.eventIds.map((eventId) => ({ eventId, status: "unavailable" as const })));
    return summary();
  }
  const storage = options.storage ?? getEventPlanStorage();
  if (!storage.saveContractSnapshot) {
    results.push(...input.eventIds.map((eventId) => ({ eventId, status: "error" as const })));
    return summary();
  }
  for (const eventId of input.eventIds) {
    try {
      const stored = await storage.findById(eventId);
      if (!ownsEvent(stored, eventId, input.date)) {
        results.push({ eventId, status: "unavailable" }); continue;
      }
      // Freeze the revision before provider reads; a simultaneous Admin edit must fail the save, not be overwritten.
      const row = structuredClone(stored);
      const priorDocument = row.sourceSnapshot.staffContractDocument;
      const expectedCheckedAt = priorDocument && typeof priorDocument === "object" && !Array.isArray(priorDocument) &&
        typeof (priorDocument as Record<string, unknown>).checkedAt === "string" ? (priorDocument as { checkedAt: string }).checkedAt : null;
      const source = await adapter.fetchContractSource(eventId, input.date);
      if (!source || source.eventId !== eventId || source.date !== input.date) {
        results.push({ eventId, status: "unavailable" }); continue;
      }
      const result = await (options.readSource ?? readOriginalContractSource)(source, { now, cached: row.sourceSnapshot.staffContractDocument });
      const snapshot = validateOriginalContractSnapshot(result, { eventId, date: input.date, now });
      if (!snapshot) { results.push({ eventId, status: "error" }); continue; }
      if (JSON.stringify(snapshot) === JSON.stringify(row.sourceSnapshot.staffContractDocument)) {
        results.push({ eventId, status: snapshot.content ? "unchanged" : "unavailable" }); continue;
      }
      await storage.saveContractSnapshot(eventId, input.date,
        { ...structuredClone(row.sourceSnapshot), staffContractDocument: snapshot }, row.syncedAt, expectedCheckedAt);
      written++;
      results.push({ eventId, status: snapshot.content ? "updated" : "unavailable" });
    } catch (caught) {
      results.push({ eventId, status: caught instanceof StaleSaveError ? "conflict" : "error" });
    }
  }
  return summary();
}
