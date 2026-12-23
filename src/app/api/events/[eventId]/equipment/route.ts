import { NextResponse } from "next/server";
import { buildTableMockup } from "@/app/set-up/table-mockup";
import { ADMIN_STATE_EVENT_ID, loadAdminState } from "@/lib/admin-state";
import { getChecklistRecord, saveChecklist } from "@/lib/checklist-storage";
import { isValidEntertainmentDate } from "@/lib/entertainment/time";
import { isEventOver } from "@/lib/event-lifecycle";
import { getEventPlanStorage } from "@/lib/event-plans/storage";
import { storedPlan } from "@/lib/event-plans/sync";
import { isSameOriginOperationalRequest, operationalAccessDenied } from "@/lib/operational-access";
import { ChecklistSourceError, resolveChecklistSource } from "@/lib/operations/checklist-source";
import { equipmentFingerprint, type EquipmentProgress } from "@/lib/operations/equipment-progress";
import { isPreviewReviewOnly } from "@/lib/operations/preview-review";
import { buildEventServingPlan } from "@/lib/operations/serving-plan";
import { setupStations } from "@/lib/operations/setup-stations";
import { StaleSaveError } from "@/lib/stale-save";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Context = { params: Promise<{ eventId: string }> };
type Change = { stationId: string; checked: boolean; expectedUpdatedAt: string | null; expectedFingerprint: string };

function reply(body: EquipmentProgress | { error: string }, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

async function progress(request: Request, context: Context, change?: Change) {
  const { eventId: sourceId } = await context.params;
  const id = Number(sourceId);
  const date = new URL(request.url).searchParams.get("date");
  if (!/^[1-9]\d*$/.test(sourceId) || !Number.isSafeInteger(id) || id === ADMIN_STATE_EVENT_ID || !date || !isValidEntertainmentDate(date)) {
    return reply({ error: "Choose a valid event and date." }, 400);
  }
  try {
    // The reserved negative key has its own compare-and-save revision. Checking
    // equipment must never create, edit or submit the real event's checklist.
    const owner = `__setup_equipment__:${sourceId}`;
    const [row, admin, checklist, saved] = await Promise.all([
      getEventPlanStorage().findById(sourceId), loadAdminState(), getChecklistRecord(id), getChecklistRecord(-id),
    ]);
    if (!row || row.eventId !== sourceId || row.eventDate !== date) {
      return reply({ error: "The event date or source changed. Reload the setup." }, 409);
    }
    const event = storedPlan(row);
    if (event.id !== id || event.date !== date || (event.source_event_id ?? String(event.id)) !== sourceId ||
        saved && (saved.eventId !== -id || saved.eventName !== owner || saved.status !== "draft")) {
      return reply({ error: "The setup does not match this event. Reload before continuing." }, 409);
    }
    const plan = buildEventServingPlan(event);
    const stations = setupStations(plan, buildTableMockup(plan));
    const fingerprint = equipmentFingerprint(event, plan, stations);
    const ids = stations.map((station) => station.id);
    const tasks: Record<string, unknown> = saved?.tasks ?? {};
    const prior = saved?.eventDate === date && tasks.fingerprint === fingerprint && Array.isArray(tasks.checked) ? tasks.checked : [];
    const current: EquipmentProgress = {
      checked: ids.filter((id) => prior.includes(id)), fingerprint, updatedAt: saved?.updatedAt ?? null,
      locked: isPreviewReviewOnly() || admin.archivedEventIds.includes(id) || checklist?.status === "submitted" || isEventOver(event) ||
        !row.active || /^(?:cancelled|canceled|lost|prospect)$/i.test(String(row.sourceSnapshot.status ?? "").trim()),
    };
    if (!change) return reply(current);
    if (current.locked) return reply({ error: "This setup is view only." }, 409);
    if (change.expectedFingerprint !== fingerprint || change.expectedUpdatedAt !== current.updatedAt) throw new StaleSaveError();
    if (!ids.includes(change.stationId)) return reply({ error: "Choose equipment listed on this setup." }, 400);
    if (current.checked.includes(change.stationId) === change.checked) return reply(current);
    // Verify checklist ownership on changes only; polling uses stored Event Host data.
    await resolveChecklistSource({ eventId: id, sourceEventId: sourceId, eventDate: date }, {
      findPlan: async () => event, getRecord: async () => checklist,
    });
    const checked = ids.filter((id) => id === change.stationId ? change.checked : current.checked.includes(id));
    const result = await saveChecklist({
      action: "save", eventId: -id, eventName: owner, eventDate: date,
      expectedUpdatedAt: current.updatedAt, checklist: { tasks: { fingerprint, checked } },
    });
    return reply({ ...current, checked, updatedAt: result.updatedAt });
  } catch (error) {
    if (error instanceof StaleSaveError) return reply({ error: "Equipment or the event changed. Reload before saving." }, 409);
    if (error instanceof ChecklistSourceError) return reply({ error: error.message }, error.status);
    return reply({ error: "Equipment progress could not be confirmed. Reload and try again." }, 503);
  }
}

export function GET(request: Request, context: Context) {
  return progress(request, context);
}

export async function POST(request: Request, context: Context) {
  if (!isSameOriginOperationalRequest(request)) return operationalAccessDenied();
  if (isPreviewReviewOnly()) return reply({ error: "Preview is view only." }, 403);
  const body = await request.json().catch(() => null);
  if (typeof body?.stationId !== "string" || !body.stationId || typeof body.checked !== "boolean" ||
      typeof body.expectedFingerprint !== "string" || !body.expectedFingerprint ||
      body.expectedUpdatedAt !== null && (typeof body.expectedUpdatedAt !== "string" || !Number.isFinite(Date.parse(body.expectedUpdatedAt)))) {
    return reply({ error: "Load the setup and choose an equipment item." }, 400);
  }
  return progress(request, context, body);
}
