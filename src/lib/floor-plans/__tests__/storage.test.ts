import { afterEach, describe, expect, it, vi } from "vitest";
import { floorPlanStorageAtVersion, MemoryFloorPlanStorage, SupabaseFloorPlanStorage } from "../storage";
import type { FloorPlanDocument } from "../types";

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
