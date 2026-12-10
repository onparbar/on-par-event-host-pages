import { describe, expect, it, vi } from "vitest";
import { createMemoryEventPlanStorage, SupabaseEventPlanStorage, type EventPlanWrite } from "../storage";

const DATE = "2026-12-10", SYNCED = "2026-12-10T10:05:00.000Z", CHECKED = "2026-12-10T15:00:00.000Z";
function plan(): EventPlanWrite {
  return { eventId: "77", eventDate: DATE, plan: { id: 77, date: DATE, name: "Admin title", mini_golf: 31, highlights: ["Bingo"], custom_notes: "Manual override" },
    sourceSnapshot: { eventId: "77", localDate: DATE, status: "DEFINITE", selections: [{ name: "Taco Bar", quantity: 25 }] }, sourceUpdatedAt: "2026-12-09T15:00:00.000Z" };
}
function snapshot(checkedAt = CHECKED) { return { ...plan().sourceSnapshot, staffContractDocument: { checkedAt, content: null } }; }
function setup(rows: unknown = [{ event_id: "77" }], status = 200) {
  const fetchImpl = vi.fn<typeof fetch>(async () => new Response(JSON.stringify(rows), { status, headers: { "content-type": "application/json" } }));
  const storage = new SupabaseEventPlanStorage({ env: { NODE_ENV: "test", SUPABASE_URL: "https://example.supabase.co", SUPABASE_SECRET_KEY: "sb_secret_synthetic" }, fetchImpl });
  return { storage, fetchImpl };
}

describe("snapshot-only Supabase contract update", () => {
  it("patches only source_snapshot under both plan and null-document compare-and-set guards", async () => {
    const job = setup(); await job.storage.saveContractSnapshot("77", DATE, snapshot(), SYNCED, null);
    expect(job.fetchImpl).toHaveBeenCalledOnce();
    const [input, init] = job.fetchImpl.mock.calls[0], url = new URL(String(input));
    expect(url.origin + url.pathname).toBe("https://example.supabase.co/rest/v1/event_host_event_plans");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      event_id: "eq.77", event_date: `eq.${DATE}`, active: "eq.true", synced_at: `eq.${SYNCED}`,
      "source_snapshot->>eventId": "eq.77", "source_snapshot->>localDate": `eq.${DATE}`,
      "source_snapshot->staffContractDocument->>checkedAt": "is.null", select: "event_id",
    });
    expect(init).toMatchObject({ method: "PATCH", redirect: "error", cache: "no-store" });
    expect(init?.signal).toBeInstanceOf(AbortSignal); expect(new Headers(init?.headers).get("Prefer")).toBe("return=representation");
    const body = JSON.parse(String(init?.body)); expect(Object.keys(body)).toEqual(["source_snapshot"]); expect(body).toEqual({ source_snapshot: snapshot() });
    expect(body).not.toHaveProperty("plan"); expect(body).not.toHaveProperty("source_updated_at"); expect(body).not.toHaveProperty("synced_at");
  });

  it("uses the prior JSON checkedAt text as the independent contract revision lock", async () => {
    const job = setup(); await job.storage.saveContractSnapshot("77", DATE, snapshot("2026-12-10T15:01:00Z"), SYNCED, CHECKED);
    const url = new URL(String(job.fetchImpl.mock.calls[0][0]));
    expect(url.searchParams.get("source_snapshot->staffContractDocument->>checkedAt")).toBe(`eq.${CHECKED}`);
    expect(JSON.parse(String(job.fetchImpl.mock.calls[0][1]?.body))).toEqual({ source_snapshot: snapshot("2026-12-10T15:01:00Z") });
  });

  it.each([[], [{ event_id: "78" }], [{ event_id: "77" }, { event_id: "77" }], null, {}])("treats no exact updated row as a stale save without retry", async (rows) => {
    const job = setup(rows);
    await expect(job.storage.saveContractSnapshot("77", DATE, snapshot(), SYNCED, null)).rejects.toMatchObject({ status: 409 });
    expect(job.fetchImpl).toHaveBeenCalledOnce();
  });

  it.each([
    ["077", DATE, snapshot(), SYNCED, null], ["vip-77", DATE, snapshot(), SYNCED, null],
    ["77", "2026-02-30", snapshot(), SYNCED, null], ["77", DATE, { ...snapshot(), eventId: "78" }, SYNCED, null],
    ["77", DATE, { ...snapshot(), localDate: "2026-12-11" }, SYNCED, null],
    ["77", DATE, snapshot(), "invalid", null], ["77", DATE, snapshot(), SYNCED, "unsafe,revision"],
  ] as const)("rejects invalid source identity or compare-and-set revisions before a database call", async (eventId, date, source, syncedAt, checkedAt) => {
    const job = setup();
    await expect(job.storage.saveContractSnapshot(eventId, date, source, syncedAt, checkedAt)).rejects.toThrow("identity or revision");
    expect(job.fetchImpl).not.toHaveBeenCalled();
  });

  it("propagates an unavailable database instead of claiming a saved document", async () => {
    await expect(setup([], 503).storage.saveContractSnapshot("77", DATE, snapshot(), SYNCED, null)).rejects.toThrow("database request failed (503)");
  });
});

describe("snapshot-only memory contract update", () => {
  it("preserves plan, source timestamp, active state and plan syncedAt while changing only source_snapshot", async () => {
    let now = new Date(SYNCED); const storage = createMemoryEventPlanStorage({ now: () => now });
    await storage.replaceWindow({ startDate: DATE, endDate: DATE }, [plan()]); const before = (await storage.findById("77"))!;
    now = new Date(CHECKED); const source = snapshot();
    await storage.saveContractSnapshot("77", DATE, source, before.syncedAt, null);
    const after = (await storage.findById("77"))!;
    expect(after).toEqual({ ...before, sourceSnapshot: source });
    source.staffContractDocument.checkedAt = "changed after save";
    expect((await storage.findById("77"))?.sourceSnapshot).toEqual(snapshot());
  });

  it("rejects a stale parallel contract import even though plan syncedAt did not change", async () => {
    const storage = createMemoryEventPlanStorage({ now: () => new Date(SYNCED) });
    await storage.replaceWindow({ startDate: DATE, endDate: DATE }, [plan()]);
    await storage.saveContractSnapshot("77", DATE, snapshot(), SYNCED, null);
    await expect(storage.saveContractSnapshot("77", DATE, snapshot("2026-12-10T15:01:00Z"), SYNCED, null)).rejects.toMatchObject({ status: 409 });
    expect((await storage.findById("77"))?.syncedAt).toBe(SYNCED);
    await storage.saveContractSnapshot("77", DATE, snapshot("2026-12-10T15:01:00Z"), SYNCED, CHECKED);
    expect((await storage.findById("77"))?.sourceSnapshot).toEqual(snapshot("2026-12-10T15:01:00Z"));
  });

  it("rejects an outdated plan revision after a concurrent Admin edit", async () => {
    let now = new Date(SYNCED); const storage = createMemoryEventPlanStorage({ now: () => now });
    await storage.replaceWindow({ startDate: DATE, endDate: DATE }, [plan()]);
    now = new Date(CHECKED); await storage.replaceEvent({ ...plan(), plan: { ...plan().plan, name: "Newer Admin title" } }, SYNCED);
    await expect(storage.saveContractSnapshot("77", DATE, snapshot(), SYNCED, null)).rejects.toMatchObject({ status: 409 });
    const saved = (await storage.findById("77"))!; expect(saved.plan.name).toBe("Newer Admin title"); expect(saved.sourceSnapshot).not.toHaveProperty("staffContractDocument");
  });

  it("does not mistake a malformed non-null checkedAt for an absent revision", async () => {
    const storage = createMemoryEventPlanStorage({ now: () => new Date(SYNCED) });
    await storage.replaceWindow({ startDate: DATE, endDate: DATE }, [{ ...plan(), sourceSnapshot: { ...plan().sourceSnapshot, staffContractDocument: { checkedAt: 123 } } }]);
    await expect(storage.saveContractSnapshot("77", DATE, snapshot(), SYNCED, null)).rejects.toMatchObject({ status: 409 });
  });
});
