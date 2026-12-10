import { describe, expect, it, vi } from "vitest";
import { generateKitchenChecklist } from "../rules";
import { createMemoryKitchenStorage, SupabaseKitchenStorage } from "../storage";
import type { KitchenSourceEvent } from "../types";

const DATE = "2026-12-10";
function savedDocument() {
  return { checkedAt: "2026-12-10T14:00:00Z", documentId: "123", layoutId: "234052", sourceRevision: "synthetic-revision",
    sha256: "a".repeat(64), content: { event: { eventId: "77", date: DATE }, poc: { name: "Synthetic POC", email: "poc@example.invalid" } } };
}
function source() {
  return { eventId: "77", localDate: DATE, eventName: "Synthetic Party", startTime: "6:00 PM", guestCount: 25,
    status: "DEFINITE", room: "VIP 1", selections: [], staffContractDocument: savedDocument(),
    documents: [{ url: "https://private.invalid/raw-contract?bearer=PRIVATE" }], billing: { total: "PRIVATE" } } as unknown as KitchenSourceEvent & Record<string, unknown>;
}
function row() { return { event_id: "77", event_date: DATE, source_snapshot: source() }; }
function setup(rows: unknown = [row()], status = 200) {
  const fetchImpl = vi.fn<typeof fetch>(async () => new Response(JSON.stringify(rows), {
    status, headers: { "content-type": "application/json" },
  }));
  const storage = new SupabaseKitchenStorage({ env: { NODE_ENV: "test", SUPABASE_URL: "https://example.supabase.co", SUPABASE_SECRET_KEY: "sb_secret_synthetic" }, fetchImpl });
  return { storage, fetchImpl };
}

describe("exact saved Kitchen contract document read", () => {
  it("uses a single bounded exact-event/date GET and returns only the saved document value", async () => {
    const job = setup();
    const value = await job.storage.getContractSnapshot("77", DATE);
    expect(value).toEqual(savedDocument()); expect(JSON.stringify(value)).not.toMatch(/PRIVATE|private\.invalid|billing|bearer/);
    expect(job.fetchImpl).toHaveBeenCalledOnce();
    const [input, init] = job.fetchImpl.mock.calls[0]; const url = new URL(String(input));
    expect(url.origin + url.pathname).toBe("https://example.supabase.co/rest/v1/kitchen_event_snapshots");
    expect(Object.fromEntries(url.searchParams)).toEqual({ select: "event_id,event_date,source_snapshot", event_id: "eq.77", event_date: `eq.${DATE}`, limit: "2" });
    expect(url.toString()).not.toMatch(/PRIVATE|bearer|sb_secret|https%3A/);
    expect(init).toMatchObject({ method: "GET", redirect: "error", cache: "no-store" });
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    expect(new Headers(init?.headers).get("apikey")).toBe("sb_secret_synthetic");
  });

  it.each(["", "0", "077", "vip-77", "77/other", "77,78", "9007199254740992"])("rejects invalid identity without a database call: %s", async (eventId) => {
    const job = setup();
    expect(await job.storage.getContractSnapshot(eventId, DATE)).toBeNull(); expect(job.fetchImpl).not.toHaveBeenCalled();
  });
  it.each(["", "2026-02-30", "2026-12-1", "2026-12-10&event_id=eq.78"])("rejects invalid dates before querying: %s", async (date) => {
    const job = setup();
    expect(await job.storage.getContractSnapshot("77", date)).toBeNull(); expect(job.fetchImpl).not.toHaveBeenCalled();
  });

  it.each([
    (value: ReturnType<typeof row>) => { value.event_id = "78"; },
    (value: ReturnType<typeof row>) => { value.event_date = "2026-12-11"; },
    (value: ReturnType<typeof row>) => { value.source_snapshot.eventId = "78"; },
    (value: ReturnType<typeof row>) => { value.source_snapshot.localDate = "2026-12-11"; },
    (value: ReturnType<typeof row>) => { value.source_snapshot.eventId = "077"; },
  ])("rejects row and nested-source ownership mismatches", async (change) => {
    const value = row(); change(value);
    expect(await setup([value]).storage.getContractSnapshot("77", DATE)).toBeNull();
  });

  it.each([[], [row(), row()], null, {}, [null], [{ event_id: "77", event_date: DATE, source_snapshot: null }],
    [{ event_id: "77", event_date: DATE, source_snapshot: [] }], [{ event_id: "77", event_date: DATE, source_snapshot: { eventId: "77", localDate: DATE } }]])(
    "fails closed on missing, malformed or ambiguous saved rows", async (rows) => {
      expect(await setup(rows).storage.getContractSnapshot("77", DATE)).toBeNull();
    },
  );

  it("leaves validation of the saved document shape to the Contract loader rather than returning raw source fields", async () => {
    const value = row(); (value.source_snapshot as Record<string, unknown>).staffContractDocument = { content: null, checkedAt: "invalid" };
    expect(await setup([value]).storage.getContractSnapshot("77", DATE)).toEqual({ content: null, checkedAt: "invalid" });
  });

  it("returns a null saved document without substituting the surrounding raw source", async () => {
    const value = row(); (value.source_snapshot as Record<string, unknown>).staffContractDocument = null;
    expect(await setup([value]).storage.getContractSnapshot("77", DATE)).toBeNull();
  });

  it.each(["<html>PRIVATE original</html>", "https://private.invalid/raw-contract", [], 123, false])(
    "never treats a raw HTML/URL or non-object value as a saved document", async (document) => {
      const value = row(); (value.source_snapshot as Record<string, unknown>).staffContractDocument = document;
      expect(await setup([value]).storage.getContractSnapshot("77", DATE)).toBeNull();
    },
  );

  it("propagates database failure without returning a different document", async () => {
    await expect(setup([], 503).storage.getContractSnapshot("77", DATE)).rejects.toThrow("Kitchen database request failed (503)");
  });
});

describe("in-memory saved contract snapshots", () => {
  it("returns only the exact date/event snapshot and does not expose or mutate surrounding source data", async () => {
    const storage = createMemoryKitchenStorage(); const sourceEvent = source();
    await storage.saveEvent({ sourceEvent, checklist: generateKitchenChecklist(sourceEvent) });
    const value = await storage.getContractSnapshot("77", DATE);
    expect(value).toEqual(savedDocument()); expect(JSON.stringify(value)).not.toMatch(/PRIVATE|private\.invalid|billing|bearer/);
    (value as Record<string, unknown>).documentId = "changed";
    expect(await storage.getContractSnapshot("77", DATE)).toEqual(savedDocument());
    expect(await storage.getContractSnapshot("78", DATE)).toBeNull();
    expect(await storage.getContractSnapshot("77", "2026-12-11")).toBeNull();
    expect(await storage.getContractSnapshot("077", DATE)).toBeNull();
    expect(await storage.getContractSnapshot("77", "2026-02-30")).toBeNull();
  });

  it("accepts an exact canonical numeric source identity from older Kitchen records", async () => {
    const storage = createMemoryKitchenStorage(); const sourceEvent = { ...source(), eventId: 77 };
    await storage.saveEvent({ sourceEvent, checklist: generateKitchenChecklist(sourceEvent) });
    expect(await storage.getContractSnapshot("77", DATE)).toEqual(savedDocument());
  });

  it("does not invent an original for legacy source rows without one", async () => {
    const storage = createMemoryKitchenStorage(); const sourceEvent: KitchenSourceEvent = source();
    delete (sourceEvent as unknown as Record<string, unknown>).staffContractDocument;
    await storage.saveEvent({ sourceEvent, checklist: generateKitchenChecklist(sourceEvent) });
    expect(await storage.getContractSnapshot("77", DATE)).toBeNull();
  });
});
