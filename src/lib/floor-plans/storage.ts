import { getSupabaseSecret } from "@/lib/kitchen/storage";
import { StaleSaveError } from "@/lib/stale-save";
import { decodeFloorPlanReservationState, encodeFloorPlanReservationState } from "./reservation-state";
import type {
  FloorPlanDocument,
  FloorPlanRevision,
  FloorPlanRevisionSummary,
} from "./types";

const DEFAULT_SUPABASE_URL = "https://tmnstuthbllnoqgepotn.supabase.co";

type StorageOptions = {
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
};

export interface FloorPlanStorage {
  readonly persistence: "database" | "memory";
  get(date: string): Promise<FloorPlanDocument | null>;
  upcomingDates?(today: string): Promise<string[]>;
  save(
    plan: FloorPlanDocument,
    description: string,
  ): Promise<FloorPlanDocument>;
  revisions(planId: string): Promise<FloorPlanRevision[]>;
  lastStaffLayoutSave?(planId: string): Promise<string | null>;
  revisionSummaries?(planId: string): Promise<FloorPlanRevisionSummary[]>;
}

/** Bind every read/write in a reviewed action to the version the tablet saw. */
export function floorPlanStorageAtVersion(storage: FloorPlanStorage, expectedVersion: number): FloorPlanStorage {
  let version = expectedVersion;
  return {
    persistence: storage.persistence,
    async get(date) {
      const plan = await storage.get(date);
      if ((plan?.version ?? 0) !== version) throw new StaleSaveError();
      return plan;
    },
    async save(plan, description) {
      if (plan.version !== version) throw new StaleSaveError();
      const saved = await storage.save(plan, description);
      version = saved.version;
      return saved;
    },
    revisions: (planId) => storage.revisions(planId),
    ...(storage.lastStaffLayoutSave ? { lastStaffLayoutSave: (planId: string) => storage.lastStaffLayoutSave!(planId) } : {}),
    ...(storage.revisionSummaries ? { revisionSummaries: (planId: string) => storage.revisionSummaries!(planId) } : {}),
  };
}

function clone<T>(value: T): T {
  return structuredClone(value);
}

function isJwt(value: string) {
  return /^eyJ[^.]*\.[^.]+\.[^.]+$/.test(value);
}

/** SQL child primary keys are global; editor identities belong to one date plan. */
function floorPlanStorageIds(plan: FloorPlanDocument, encode: boolean): FloorPlanDocument {
  const prefix = `floor-plan-row:${plan.id}:`;
  const id = (value: string) => encode ? `${prefix}${value}` : value.startsWith(prefix) ? value.slice(prefix.length) : value;
  return {
    ...plan,
    events: plan.events.map((event) => ({ ...event, id: id(event.id) })),
    reservations: plan.reservations.map((row) => ({ ...row, id: id(row.id), floorPlanEventId: id(row.floorPlanEventId) })),
  };
}

function decodeStoredFloorPlan(plan: FloorPlanDocument) {
  return floorPlanStorageIds(decodeFloorPlanReservationState(plan), false);
}

export class SupabaseFloorPlanStorage implements FloorPlanStorage {
  readonly persistence = "database" as const;
  private readonly env: NodeJS.ProcessEnv;
  private readonly fetchImpl: typeof fetch;

  constructor(options: StorageOptions = {}) {
    this.env = options.env ?? process.env;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  private async request<T>(path: string, init: RequestInit) {
    const secret = getSupabaseSecret(this.env);
    if (!secret) throw new Error("Floor-plan database access is not configured.");
    const baseUrl = (this.env.SUPABASE_URL?.trim() || DEFAULT_SUPABASE_URL).replace(/\/+$/, "");
    const headers = new Headers({ apikey: secret, "content-type": "application/json" });
    if (isJwt(secret)) headers.set("authorization", `Bearer ${secret}`);
    const readOnly = init.method === "GET" || path === "rpc/event_host_floor_plan_document" || path === "rpc/event_host_floor_plan_revisions";
    const response = await this.fetchImpl(`${baseUrl}/rest/v1/${path}`, {
      ...init,
      headers,
      cache: "no-store",
      ...(readOnly ? { signal: AbortSignal.timeout(10000) } : {}),
    });
    if (!response.ok) {
      const error = await response.json().catch(() => null) as { code?: string } | null;
      if (error?.code === "PT409") throw new StaleSaveError();
      if (error?.code === "PGRST202" || response.status === 404) throw new Error("Floor-plan safety migration is not installed. No edits were saved; ask an administrator to finish the reviewed database update.");
      throw new Error(`Floor-plan database request failed (${response.status}).`);
    }
    return response.json() as Promise<T>;
  }

  private rpc<T>(name: string, body: Record<string, unknown>) {
    return this.request<T>(`rpc/${name}`, { method: "POST", body: JSON.stringify(body) });
  }

  async upcomingDates(today: string) {
    // The empty inner join excludes cleared days without returning any event details.
    const query = new URLSearchParams({
      select: "event_date,event_host_floor_plan_events!inner()",
      event_date: `gte.${today}`,
      status: "neq.Archived",
      order: "event_date.asc",
    });
    const rows = await this.request<{ event_date: string }[]>(`event_host_floor_plans?${query}`, { method: "GET" });
    return rows.map(row => row.event_date);
  }

  async get(date: string) {
    const plan = await this.rpc<FloorPlanDocument | null>("event_host_floor_plan_document", {
      p_event_date: date,
    });
    return plan ? decodeStoredFloorPlan(plan) : null;
  }

  async save(plan: FloorPlanDocument, description: string) {
    return decodeStoredFloorPlan(await this.rpc<FloorPlanDocument>("save_event_host_floor_plan_checked", {
      p_document: encodeFloorPlanReservationState(floorPlanStorageIds(plan, true)),
      p_changed_by: "authenticated-event-host-staff",
      p_description: description.slice(0, 500),
    }));
  }

  async revisions(planId: string) {
    const revisions = await this.rpc<FloorPlanRevision[]>("event_host_floor_plan_revisions", {
      p_floor_plan_id: planId,
    });
    return revisions.map((revision) => ({
      ...revision,
      previousValue: revision.previousValue ? decodeStoredFloorPlan(revision.previousValue) : null,
      newValue: decodeStoredFloorPlan(revision.newValue),
    }));
  }

  async lastStaffLayoutSave(planId: string) {
    const query = new URLSearchParams({
      select: "changed_at", floor_plan_id: `eq.${planId}`,
      description: "like.Saved floor-plan edits.%", order: "version.desc", limit: "1",
    });
    const rows = await this.request<{ changed_at: string }[]>(`event_host_floor_plan_revisions?${query}`, { method: "GET" });
    if (!Array.isArray(rows) || rows.length > 1 || rows.some((row) => !row || typeof row.changed_at !== "string" || !Number.isFinite(Date.parse(row.changed_at)))) {
      throw new Error("Saved floor-plan layout metadata could not be verified.");
    }
    return rows[0]?.changed_at ?? null;
  }

  async revisionSummaries(planId: string): Promise<FloorPlanRevisionSummary[]> {
    const query = new URLSearchParams({ select: "id,floor_plan_id,version,changed_at,changed_by,description", floor_plan_id: `eq.${planId}`, order: "version.desc" });
    const rows = await this.request<{ id: string; floor_plan_id: string; version: number; changed_at: string; changed_by: string; description: string }[]>(`event_host_floor_plan_revisions?${query}`, { method: "GET" });
    return rows.map((row) => ({ id: row.id, floorPlanId: row.floor_plan_id, version: row.version, changedAt: row.changed_at, changedBy: row.changed_by, description: row.description }));
  }
}

export class MemoryFloorPlanStorage implements FloorPlanStorage {
  readonly persistence = "memory" as const;
  private readonly plans = new Map<string, FloorPlanDocument>();
  private readonly history = new Map<string, FloorPlanRevision[]>();

  async get(date: string) {
    return clone(this.plans.get(date) ?? null);
  }

  async upcomingDates(today: string) {
    return [...this.plans.values()]
      .filter(plan => plan.eventDate >= today && plan.status !== "Archived" && plan.events.length)
      .map(plan => plan.eventDate).sort();
  }

  async save(requested: FloorPlanDocument, description: string) {
    const previous = this.plans.get(requested.eventDate) ?? null;
    if (requested.version !== (previous?.version ?? 0)) throw new StaleSaveError();
    const now = new Date().toISOString();
    const plan = {
      ...clone(requested),
      version: (previous?.version ?? 0) + 1,
      createdAt: previous?.createdAt ?? requested.createdAt ?? now,
      updatedAt: now,
    };
    this.plans.set(plan.eventDate, plan);
    const revisions = this.history.get(plan.id) ?? [];
    revisions.unshift({
      id: `${plan.id}:${plan.version}`,
      floorPlanId: plan.id,
      version: plan.version,
      changedAt: now,
      changedBy: "authenticated-event-host-staff",
      description,
      previousValue: clone(previous),
      newValue: clone(plan),
    });
    this.history.set(plan.id, revisions);
    return clone(plan);
  }

  async revisions(planId: string) {
    return clone(this.history.get(planId) ?? []);
  }

  async lastStaffLayoutSave(planId: string) {
    return this.history.get(planId)?.find((revision) => revision.description.startsWith("Saved floor-plan edits."))?.changedAt ?? null;
  }

  async revisionSummaries(planId: string): Promise<FloorPlanRevisionSummary[]> {
    return clone((this.history.get(planId) ?? []).map(({ previousValue: _previous, newValue: _next, ...summary }) => summary));
  }
}

let memoryStorage: MemoryFloorPlanStorage | null = null;

export function getFloorPlanStorage(
  options: StorageOptions = {},
): FloorPlanStorage {
  const env = options.env ?? process.env;
  if (getSupabaseSecret(env)) return new SupabaseFloorPlanStorage(options);
  if (env.NODE_ENV === "production") throw new Error("Floor-plan database access is not configured. Production saves require durable database storage.");
  memoryStorage ??= new MemoryFloorPlanStorage();
  return memoryStorage;
}
