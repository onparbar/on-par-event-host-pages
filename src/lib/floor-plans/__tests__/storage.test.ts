import { afterEach, describe, expect, it, vi } from "vitest";
import { floorPlanStorageAtVersion, MemoryFloorPlanStorage, SupabaseFloorPlanStorage } from "../storage";
import { encodeFloorPlanReservationState } from "../reservation-state";
import type { FloorPlanDocument, FloorPlanRevision } from "../types";

const draft: FloorPlanDocument = {
  id: "floor-plan-2026-08-06",
  eventDate: "2026-08-06",
  status: "Draft",
  version: 0,
  ruleVersion: "floor-plan-v1.0.0",
  lastTripleseatSyncAt: null,
  createdAt: "2026-08-01T12:00:00.000Z",
  updatedAt: "2026-08-01T12:00:00.000Z",
  approvedAt: null,
  approvedBy: null,
  events: [],
  reservations: [],
};

function assignedPlan(date: string): FloorPlanDocument {
  const id = `floor-plan-${date}`;
  const eventId = "floor-plan-event-6123";
  return {
    ...draft, id, eventDate: date,
    events: [{
      id: eventId, floorPlanId: id, tripleseatEventId: "6123", name: "Moved event", status: "Definite", guestCount: 18,
      startAt: `${date}T18:00:00-05:00`, endAt: `${date}T20:00:00-05:00`, contractedAreaIds: ["vip-1"], unresolvedAreaNames: [],
      color: "#297025", beoLastModifiedAt: null, fullBuyout: false,
      source: { rooms: ["VIP 1"], food: [], entertainment: [], operationalNotes: [], reviewReasons: [], sourceEventIds: ["6123"], staffLayoutSavedAt: "2026-12-10T20:00:00Z" },
    }],
    reservations: [{
      id: `${eventId}:room:vip-1`, floorPlanEventId: eventId, areaId: "vip-1", reservationType: "room",
      startAt: `${date}T17:30:00-05:00`, endAt: `${date}T20:00:00-05:00`, label: "Saved Admin choice", source: "manual", lockedByUser: true,
      timingSource: "staff-override", placementOverride: true, changeDetails: { fields: ["startAt"], reason: "Staff setup time" },
    }],
  };
}

/** Match the checked RPC's date CAS, global child PKs, FK, and scalar SQL document. */
function checkedDatabase(initial: FloorPlanDocument[] = []) {
  const plans = new Map(initial.map((plan) => [plan.eventDate, structuredClone(plan)]));
  const history = new Map<string, FloorPlanRevision[]>();
  const fetchImpl = vi.fn<typeof fetch>(async (url, init) => {
    const body = JSON.parse(String(init?.body));
    if (String(url).endsWith("rpc/event_host_floor_plan_document")) return Response.json(plans.get(body.p_event_date) ?? null);
    if (String(url).endsWith("rpc/event_host_floor_plan_revisions")) return Response.json(history.get(body.p_floor_plan_id) ?? []);
    const requested = body.p_document as FloorPlanDocument;
    const previous = plans.get(requested.eventDate) ?? null;
    if (requested.version !== (previous?.version ?? 0)) return Response.json({ code: "PT409" }, { status: 409 });
    const otherDates = [...plans.values()].filter((plan) => plan.eventDate !== requested.eventDate);
    if (requested.events.some((event) => otherDates.some((plan) => plan.events.some((existing) => existing.id === event.id))) ||
      requested.reservations.some((row) => otherDates.some((plan) => plan.reservations.some((existing) => existing.id === row.id)))) {
      return Response.json({ code: "23505" }, { status: 409 });
    }
    if (requested.reservations.some((row) => !requested.events.some((event) => event.id === row.floorPlanEventId))) {
      return Response.json({ code: "23503" }, { status: 409 });
    }
    const saved = { ...requested, version: requested.version + 1, reservations: requested.reservations.map((row) => {
      const { timingSource: _timing, placementOverride: _placement, changeDetails: _change, ...scalar } = row;
      return scalar;
    }) };
    plans.set(saved.eventDate, structuredClone(saved));
    history.set(saved.id, [{ id: `revision-${saved.id}-${saved.version}`, floorPlanId: saved.id, version: saved.version,
      changedAt: saved.updatedAt, changedBy: body.p_changed_by, description: body.p_description,
      previousValue: previous, newValue: structuredClone(saved) }, ...(history.get(saved.id) ?? [])]);
    return Response.json(saved);
  });
  return { plans, history, fetchImpl };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("floor-plan persistence", () => {
  it("reopens saved plans and records revision history", async () => {
    const storage = new MemoryFloorPlanStorage();
    const saved = await storage.save(draft, "Created plan");
    await storage.save({ ...saved, status: "Needs Review" }, "Validated plan");

    await expect(storage.get("2026-08-06")).resolves.toMatchObject({
      status: "Needs Review",
      version: 2,
    });
    await expect(storage.revisions(draft.id)).resolves.toHaveLength(2);
  });

  it("lists upcoming dates with events without reading event or reservation details", async () => {
    const storage = new SupabaseFloorPlanStorage({
      env: { NODE_ENV: "test", SUPABASE_URL: "https://example.supabase.co", SUPABASE_SECRET_KEY: "sb_secret_test" },
      fetchImpl: async (url, init) => {
        const query = new URL(String(url)).searchParams;
        expect(init?.method).toBe("GET");
        expect(query.get("select")).toBe("event_date,event_host_floor_plan_events!inner()");
        expect(query.get("event_date")).toBe("gte.2026-12-22");
        expect(query.get("status")).toBe("neq.Archived");
        expect(query.get("order")).toBe("event_date.asc");
        return Response.json([{ event_date: "2027-01-01" }, { event_date: "2027-01-21" }]);
      },
    });
    expect(await storage.upcomingDates("2026-12-22")).toEqual(["2027-01-01", "2027-01-21"]);
  });

  it("allows only one of two stale clients to save and retains the winner's revision", async () => {
    const storage = new MemoryFloorPlanStorage();
    await storage.save(draft, "Created plan");
    const first = (await storage.get(draft.eventDate))!;
    const second = (await storage.get(draft.eventDate))!;
    const results = await Promise.allSettled([
      storage.save({ ...first, status: "Needs Review" }, "Tablet one"),
      storage.save({ ...second, status: "Approved" }, "Stale tablet two"),
    ]);
    expect(results.map((result) => result.status)).toEqual(["fulfilled", "rejected"]);
    expect((results[1] as PromiseRejectedResult).reason).toMatchObject({ status: 409 });
    await expect(storage.get(draft.eventDate)).resolves.toMatchObject({ version: 2, status: "Needs Review" });
    await expect(storage.revisions(draft.id)).resolves.toHaveLength(2);
  });

  it("protects the first save when two tablets both loaded an unsaved plan", async () => {
    const storage = new MemoryFloorPlanStorage();
    const results = await Promise.allSettled([storage.save(draft, "First"), storage.save(draft, "Second")]);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    await expect(storage.revisions(draft.id)).resolves.toHaveLength(1);
  });

  it("uses only the checked RPC and returns409 without falling back to an unchecked write", async () => {
    const requests: string[] = [];
    const storage = new SupabaseFloorPlanStorage({
      env: { NODE_ENV: "test", SUPABASE_URL: "https://example.supabase.co", SUPABASE_SECRET_KEY: "sb_secret_test" },
      fetchImpl: async (url) => { requests.push(String(url)); return Response.json({ code: "PT409" }, { status: 409 }); },
    });
    await expect(storage.save(draft, "Stale")).rejects.toMatchObject({ status: 409 });
    expect(requests).toEqual(["https://example.supabase.co/rest/v1/rpc/save_event_host_floor_plan_checked"]);
  });

  it("saves a moved source event on another date without colliding with historical global child IDs", async () => {
    const historical = { ...assignedPlan("2026-12-14"), version: 4 };
    const db = checkedDatabase([encodeFloorPlanReservationState(historical)]);
    const storage = new SupabaseFloorPlanStorage({
      env: { NODE_ENV: "test", SUPABASE_URL: "https://example.supabase.co", SUPABASE_SECRET_KEY: "sb_secret_test" }, fetchImpl: db.fetchImpl,
    });
    const nextDate = assignedPlan("2026-12-15");

    const saved = await storage.save(nextDate, "Saved floor-plan edits. Keep the moved event's staff choices");

    expect(saved).toEqual({ ...nextDate, version: 1 });
    await expect(storage.get(nextDate.eventDate)).resolves.toEqual(saved);
    await expect(storage.get(historical.eventDate)).resolves.toEqual(historical);
    expect(db.plans.get(historical.eventDate)).toEqual(encodeFloorPlanReservationState(historical));
    const stored = db.plans.get(nextDate.eventDate)!;
    expect(stored.events[0].id).not.toBe(historical.events[0].id);
    expect(stored.reservations[0].id).not.toBe(historical.reservations[0].id);
    expect(stored.reservations[0].floorPlanEventId).toBe(stored.events[0].id);
    expect(stored.events[0].tripleseatEventId).toBe("6123");
    expect(stored.events[0].source.sourceEventIds).toEqual(["6123"]);
  });

  it("round-trips repeated saves and legacy-to-scoped revisions without changing editor IDs or metadata", async () => {
    const legacy = { ...assignedPlan("2026-12-15"), version: 3 };
    const db = checkedDatabase([encodeFloorPlanReservationState(legacy)]);
    const storage = new SupabaseFloorPlanStorage({
      env: { NODE_ENV: "test", SUPABASE_URL: "https://example.supabase.co", SUPABASE_SECRET_KEY: "sb_secret_test" }, fetchImpl: db.fetchImpl,
    });
    const first = await storage.save(legacy, "Saved floor-plan edits. First");
    const firstPersistent = structuredClone(db.plans.get(legacy.eventDate)!);
    const second = await storage.save({ ...first, events: first.events.map((event) => ({ ...event, color: "#9333EA" })) }, "Saved floor-plan edits. Second");
    const secondPersistent = db.plans.get(legacy.eventDate)!;

    expect(firstPersistent.events[0].id).toBe(secondPersistent.events[0].id);
    expect(firstPersistent.reservations[0].id).toBe(secondPersistent.reservations[0].id);
    expect(first).toEqual({ ...legacy, version: 4 });
    expect(second).toEqual({ ...first, version: 5, events: [{ ...first.events[0], color: "#9333EA" }] });
    await expect(storage.get(legacy.eventDate)).resolves.toEqual(second);
    const revisions = await storage.revisions(legacy.id);
    expect(revisions.map((revision) => revision.previousValue)).toEqual([first, legacy]);
    expect(revisions.map((revision) => revision.newValue)).toEqual([second, first]);
    expect(revisions[0]).toMatchObject({ floorPlanId: legacy.id, changedBy: "authenticated-event-host-staff", description: "Saved floor-plan edits. Second" });
    expect(db.fetchImpl.mock.calls.map(([, init]) => JSON.parse(String(init?.body))).filter((body) => body.p_document)
      .every((body) => body.p_document.version === 3 || body.p_document.version === 4)).toBe(true);
  });

  it("preserves logical IDs that contain a namespace-like prefix through repeated saves", async () => {
    const plan = assignedPlan("2026-12-15");
    const logicalEventId = `floor-plan-row:${plan.id}:${plan.events[0].id}`;
    const logicalRowId = `floor-plan-row:floor-plan-2026-12-14:${plan.reservations[0].id}`;
    plan.events[0].id = logicalEventId;
    plan.reservations[0].id = logicalRowId;
    plan.reservations[0].floorPlanEventId = logicalEventId;
    const db = checkedDatabase();
    const storage = new SupabaseFloorPlanStorage({
      env: { NODE_ENV: "test", SUPABASE_URL: "https://example.supabase.co", SUPABASE_SECRET_KEY: "sb_secret_test" }, fetchImpl: db.fetchImpl,
    });

    const first = await storage.save(plan, "Saved floor-plan edits. Nested IDs");
    const second = await storage.save(first, "Saved floor-plan edits. Same logical IDs");

    expect(first).toEqual({ ...plan, version: 1 });
    expect(second).toEqual({ ...plan, version: 2 });
    await expect(storage.get(plan.eventDate)).resolves.toEqual(second);
    expect((await storage.revisions(plan.id))[0].previousValue).toEqual(first);
  });

  it("does not misreport a PostgreSQL duplicate-key 409 as a stale staff save", async () => {
    const storage = new SupabaseFloorPlanStorage({
      env: { NODE_ENV: "test", SUPABASE_SECRET_KEY: "sb_secret_test" },
      fetchImpl: async () => Response.json({ code: "23505" }, { status: 409 }),
    });
    await expect(storage.save(draft, "Rejected duplicate")).rejects.toThrow("Floor-plan database request failed (409).");
    await expect(storage.save(draft, "Rejected duplicate")).rejects.not.toHaveProperty("status", 409);
  });

  it("fails closed when the checked database function is missing", async () => {
    const storage = new SupabaseFloorPlanStorage({
      env: { NODE_ENV: "test", SUPABASE_SECRET_KEY: "sb_secret_test" },
      fetchImpl: async () => Response.json({ code: "PGRST202" }, { status: 404 }),
    });
    await expect(storage.save(draft, "Pending migration")).rejects.toThrow("migration is not installed");
  });

  it("binds approval/generation reads to the tablet's reviewed revision", async () => {
    const storage = new MemoryFloorPlanStorage();
    const reviewed = await storage.save(draft, "Version one");
    const bound = floorPlanStorageAtVersion(storage, reviewed.version);
    await storage.save({ ...reviewed, status: "Needs Review" }, "Another tablet's change");
    await expect(bound.get(draft.eventDate)).rejects.toMatchObject({ status: 409 });
    await expect(bound.save({ ...reviewed, status: "Approved" }, "Stale approval")).rejects.toMatchObject({ status: 409 });
    await expect(storage.get(draft.eventDate)).resolves.toMatchObject({ version: 2, status: "Needs Review" });
  });

  it("reads only the newest staff-save timestamp and safely encodes the plan filter", async () => {
    const requests: { url: URL; init: RequestInit | undefined }[] = [];
    const changedAt = "2026-12-04T18:00:00.000Z";
    const storage = new SupabaseFloorPlanStorage({
      env: { NODE_ENV: "test", SUPABASE_URL: "https://example.supabase.co", SUPABASE_SECRET_KEY: "sb_secret_test" },
      fetchImpl: async (url, init) => {
        requests.push({ url: new URL(String(url)), init });
        return Response.json([{ changed_at: changedAt }]);
      },
    });
    const planId = "floor-plan-test&select=previous_value&limit=999#fragment";

    await expect(storage.lastStaffLayoutSave(planId)).resolves.toBe(changedAt);

    expect(requests).toHaveLength(1);
    const { url, init } = requests[0];
    expect(url.origin).toBe("https://example.supabase.co");
    expect(url.pathname).toBe("/rest/v1/event_host_floor_plan_revisions");
    expect(url.hash).toBe("");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      select: "changed_at",
      floor_plan_id: `eq.${planId}`,
      description: "like.Saved floor-plan edits.%",
      order: "version.desc",
      limit: "1",
    });
    expect(init).toMatchObject({ method: "GET", cache: "no-store" });
    expect(init?.body).toBeUndefined();
    expect(new Headers(init?.headers).get("apikey")).toBe("sb_secret_test");
    expect(new Headers(init?.headers).has("authorization")).toBe(false);
  });

  it("retains legacy JWT authorization for the timestamp-only read", async () => {
    const key = "eyJsynthetic.payload.signature";
    const fetchImpl = vi.fn<typeof fetch>(async () => Response.json([]));
    const storage = new SupabaseFloorPlanStorage({
      env: { NODE_ENV: "test", SUPABASE_URL: "https://example.supabase.co", SUPABASE_SERVICE_ROLE_KEY: key },
      fetchImpl,
    });

    await expect(storage.lastStaffLayoutSave(draft.id)).resolves.toBeNull();

    expect(fetchImpl).toHaveBeenCalledOnce();
    const headers = new Headers(fetchImpl.mock.calls[0][1]?.headers);
    expect(headers.get("apikey")).toBe(key);
    expect(headers.get("authorization")).toBe(`Bearer ${key}`);
  });

  it.each([401, 403, 500, 503])("does not retry or load snapshot history after a timestamp HTTP %i failure", async (status) => {
    const fetchImpl = vi.fn<typeof fetch>(async () => Response.json({ code: "synthetic_failure" }, { status }));
    const storage = new SupabaseFloorPlanStorage({
      env: { NODE_ENV: "test", SUPABASE_URL: "https://example.supabase.co", SUPABASE_SECRET_KEY: "sb_secret_test" },
      fetchImpl,
    });

    await expect(storage.lastStaffLayoutSave(draft.id)).rejects.toThrow(`Floor-plan database request failed (${status}).`);
    expect(fetchImpl).toHaveBeenCalledOnce();
    expect(String(fetchImpl.mock.calls[0][0])).toContain("/rest/v1/event_host_floor_plan_revisions?");
  });

  it.each([
    {},
    null,
    [{ changed_at: null }],
    [{ changed_at: "not-a-time" }],
    [null],
    [{ changed_at: "2026-12-04T18:00:00.000Z" }, { changed_at: "2026-12-04T17:00:00.000Z" }],
  ])("rejects unverifiable timestamp metadata %j instead of reporting no staff save", async (body) => {
    const fetchImpl = vi.fn<typeof fetch>(async () => Response.json(body));
    const storage = new SupabaseFloorPlanStorage({
      env: { NODE_ENV: "test", SUPABASE_URL: "https://example.supabase.co", SUPABASE_SECRET_KEY: "sb_secret_test" },
      fetchImpl,
    });

    await expect(storage.lastStaffLayoutSave(draft.id)).rejects.toThrow("Saved floor-plan layout metadata could not be verified.");
    expect(fetchImpl).toHaveBeenCalledOnce();
  });

  it("reads audit summaries with only six scalar fields and an encoded plan filter", async () => {
    const planId = "floor-plan-test&select=previous_value,new_value#fragment";
    const row = {
      id: "revision-test-2", floor_plan_id: planId, version: 2,
      changed_at: "2026-12-04T18:00:00.000Z", changed_by: "synthetic-staff", description: "Saved floor-plan edits. Synthetic update",
      previous_value: draft, new_value: draft,
    };
    const fetchImpl = vi.fn<typeof fetch>(async () => Response.json([row]));
    const storage = new SupabaseFloorPlanStorage({
      env: { NODE_ENV: "test", SUPABASE_URL: "https://example.supabase.co", SUPABASE_SECRET_KEY: "sb_secret_test" },
      fetchImpl,
    });

    const summaries = await storage.revisionSummaries(planId);

    expect(summaries).toEqual([{
      id: row.id, floorPlanId: planId, version: 2, changedAt: row.changed_at,
      changedBy: row.changed_by, description: row.description,
    }]);
    expect(summaries[0]).not.toHaveProperty("previousValue");
    expect(summaries[0]).not.toHaveProperty("newValue");
    expect(fetchImpl).toHaveBeenCalledOnce();
    const [input, init] = fetchImpl.mock.calls[0];
    const url = new URL(String(input));
    expect(url.pathname).toBe("/rest/v1/event_host_floor_plan_revisions");
    expect(url.hash).toBe("");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      select: "id,floor_plan_id,version,changed_at,changed_by,description",
      floor_plan_id: `eq.${planId}`,
      order: "version.desc",
    });
    expect(init).toMatchObject({ method: "GET", cache: "no-store" });
    expect(init?.body).toBeUndefined();
    expect(new Headers(init?.headers).get("apikey")).toBe("sb_secret_test");
    expect(new Headers(init?.headers).has("authorization")).toBe(false);
  });

  it("does not retry or fetch full documents when the audit-summary read fails", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => Response.json({}, { status: 503 }));
    const storage = new SupabaseFloorPlanStorage({
      env: { NODE_ENV: "test", SUPABASE_URL: "https://example.supabase.co", SUPABASE_SECRET_KEY: "sb_secret_test" },
      fetchImpl,
    });

    await expect(storage.revisionSummaries(draft.id)).rejects.toThrow("Floor-plan database request failed (503).");
    expect(fetchImpl).toHaveBeenCalledOnce();
    expect(String(fetchImpl.mock.calls[0][0])).not.toContain("/rpc/");
  });

  it("bounds all read-only requests without changing the checked save request", async () => {
    const deadline = vi.spyOn(AbortSignal, "timeout");
    const fetchImpl = vi.fn<typeof fetch>(async (url) => Response.json(
      String(url).includes("rpc/event_host_floor_plan_document") || String(url).includes("rpc/save_event_host_floor_plan_checked") ? draft : [],
    ));
    const storage = new SupabaseFloorPlanStorage({
      env: { NODE_ENV: "test", SUPABASE_URL: "https://example.supabase.co", SUPABASE_SECRET_KEY: "sb_secret_test" },
      fetchImpl,
    });

    await storage.get(draft.eventDate);
    await storage.revisions(draft.id);
    await storage.lastStaffLayoutSave(draft.id);
    await storage.revisionSummaries(draft.id);
    await storage.save(draft, "Reviewed save");

    expect(deadline.mock.calls).toEqual([[10000], [10000], [10000], [10000]]);
    expect(fetchImpl.mock.calls.slice(0, 4).every(([, init]) => init?.signal instanceof AbortSignal)).toBe(true);
    const [saveUrl, saveInit] = fetchImpl.mock.calls[4];
    expect(String(saveUrl)).toBe("https://example.supabase.co/rest/v1/rpc/save_event_host_floor_plan_checked");
    expect(saveInit?.method).toBe("POST");
    expect(saveInit?.signal).toBeUndefined();
    expect(JSON.parse(String(saveInit?.body))).toMatchObject({ p_changed_by: "authenticated-event-host-staff", p_description: "Reviewed save" });
  });

  it("fails a timed-out timestamp read once without falling back to full history", async () => {
    const timeout = new DOMException("Synthetic read timeout", "TimeoutError");
    const fetchImpl = vi.fn<typeof fetch>(async () => { throw timeout; });
    const storage = new SupabaseFloorPlanStorage({
      env: { NODE_ENV: "test", SUPABASE_URL: "https://example.supabase.co", SUPABASE_SECRET_KEY: "sb_secret_test" },
      fetchImpl,
    });

    await expect(storage.lastStaffLayoutSave(draft.id)).rejects.toBe(timeout);
    expect(fetchImpl).toHaveBeenCalledOnce();
  });

  it("finds the newest manual save in memory without changing the plan or audit history", async () => {
    vi.useFakeTimers();
    vi.setSystemTime("2026-12-04T12:00:00.000Z");
    const storage = new MemoryFloorPlanStorage();
    let plan = await storage.save(draft, "Created plan");
    await expect(storage.lastStaffLayoutSave(draft.id)).resolves.toBeNull();
    vi.setSystemTime("2026-12-04T12:01:00.000Z");
    plan = await storage.save(plan, "Saved floor-plan edits. First staff choice");
    vi.setSystemTime("2026-12-04T12:02:00.000Z");
    plan = await storage.save(plan, "Saved floor-plan edits. Latest staff choice");
    vi.setSystemTime("2026-12-04T12:03:00.000Z");
    await storage.save(plan, "Validated plan");
    const beforePlan = await storage.get(draft.eventDate);
    const beforeHistory = await storage.revisions(draft.id);
    const history = vi.spyOn(storage, "revisions");

    await expect(storage.lastStaffLayoutSave(draft.id)).resolves.toBe("2026-12-04T12:02:00.000Z");
    await expect(storage.lastStaffLayoutSave("unknown-plan")).resolves.toBeNull();
    expect(history).not.toHaveBeenCalled();
    await expect(storage.get(draft.eventDate)).resolves.toEqual(beforePlan);
    await expect(storage.revisions(draft.id)).resolves.toEqual(beforeHistory);
  });

  it("preserves timestamp metadata through the version-bound wrapper without weakening stale-save protection", async () => {
    const storage = new MemoryFloorPlanStorage();
    const reviewed = await storage.save(draft, "Saved floor-plan edits. Reviewed layout");
    const bound = floorPlanStorageAtVersion(storage, reviewed.version);
    expect(bound.lastStaffLayoutSave).toBeDefined();
    await expect(bound.lastStaffLayoutSave!(draft.id)).resolves.toBe(reviewed.updatedAt);
    expect(bound.revisionSummaries).toBeDefined();
    await expect(bound.revisionSummaries!(draft.id)).resolves.toEqual(await storage.revisionSummaries(draft.id));

    await storage.save(reviewed, "Another tablet's change");
    await expect(bound.get(draft.eventDate)).rejects.toMatchObject({ status: 409 });
    await expect(bound.save(reviewed, "Stale save")).rejects.toMatchObject({ status: 409 });
  });

  it("returns newest-first memory summaries as detached copies without removing full audit documents", async () => {
    const storage = new MemoryFloorPlanStorage();
    const saved = await storage.save(draft, "Created plan");
    await storage.save(saved, "Saved floor-plan edits. Synthetic staff update");
    const fullHistory = await storage.revisions(draft.id);
    const summaries = await storage.revisionSummaries(draft.id);
    expect(summaries.map(({ version }) => version)).toEqual([2, 1]);
    expect(summaries).toEqual(fullHistory.map(({ previousValue: _previous, newValue: _next, ...summary }) => summary));
    expect(summaries.every((summary) => !('previousValue' in summary) && !('newValue' in summary))).toBe(true);

    summaries[0].description = "Local-only mutation";
    summaries.pop();

    await expect(storage.revisionSummaries(draft.id)).resolves.toEqual(
      fullHistory.map(({ previousValue: _previous, newValue: _next, ...summary }) => summary),
    );
    await expect(storage.revisions(draft.id)).resolves.toEqual(fullHistory);
    await expect(storage.revisionSummaries("missing-plan")).resolves.toEqual([]);
  });
});
