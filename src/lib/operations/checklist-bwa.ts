import type { ChecklistBwaOrigin, ChecklistRecordStatus, EventChecklistState } from "@/lib/checklist-model";
import { assignedTeamActor } from "./assigned-team-actor";

export const CHECKLIST_BWA_ORIGIN_KEY = "workspace:staffing:bwa-origin";

function originFor(state: EventChecklistState) {
  const origin = state.taskEvidence?.[CHECKLIST_BWA_ORIGIN_KEY]?.bwaOrigin;
  return origin?.version === 1 && (origin.mode === "automatic" || origin.mode === "manual") && origin.value === state.bwa ? origin : undefined;
}

function withOrigin<T extends EventChecklistState>(state: T, mode: ChecklistBwaOrigin["mode"], value: string): T {
  return { ...state, bwa: value, taskEvidence: { ...state.taskEvidence,
    // Metadata only: this is neither a completed task nor a staff sign-off.
    [CHECKLIST_BWA_ORIGIN_KEY]: { employeeName: "", completedAt: "", bwaOrigin: { version: 1, mode, value } },
  } };
}

/** Undefined means no current assignment observation; [] is an observed empty team. */
export function prefillChecklistBwa<T extends EventChecklistState & { status?: ChecklistRecordStatus }>(state: T, names?: readonly string[]): T {
  const origin = originFor(state);
  if (state.status === "submitted" || names === undefined || origin?.mode === "manual" ||
      (!origin && (state.bwa.trim() || state.taskEvidence?.[CHECKLIST_BWA_ORIGIN_KEY]?.bwaOrigin))) return state;
  const assigned = assignedTeamActor(names);
  if (assigned === state.bwa && (origin?.mode === "automatic" || !assigned)) return state;
  return withOrigin(state, "automatic", assigned);
}

export function setChecklistBwaManually<T extends EventChecklistState & { status?: ChecklistRecordStatus }>(state: T, value: string): T {
  if (state.status === "submitted") return state;
  return withOrigin(state, "manual", value);
}

/** Explicitly return a manual or legacy field to the current event-team default. */
export function useAssignedChecklistBwa<T extends EventChecklistState & { status?: ChecklistRecordStatus }>(state: T, names: readonly string[]): T {
  return state.status === "submitted" ? state : withOrigin(state, "automatic", assignedTeamActor(names));
}
