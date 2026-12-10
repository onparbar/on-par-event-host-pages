import { describe, expect, it, vi } from "vitest";
import { createMemoryEventPlanStorage, type StoredEventPlan } from "@/lib/event-plans/storage";
import { StaleSaveError } from "@/lib/stale-save";
import { CONTRACT_DOCUMENT_VERSION } from "../contract-document";
import type { OriginalContractSnapshot } from "../contract-source";
import { parseContractSyncInput, syncOriginalContracts } from "../contract-sync";

vi.mock("server-only", () => ({}));

const DATE = "2026-12-10", NOW = new Date("2026-12-10T15:00:00Z"), SYNCED = "2026-12-10T10:05:00Z";
const input = { date: DATE, eventIds: ["77"] };
function row(eventId = "77"): StoredEventPlan {
  return { eventId, eventDate: DATE, active: true, syncedAt: SYNCED, sourceUpdatedAt: "2026-12-09T15:00:00Z",
    plan: { id: Number(eventId), source_event_id: eventId, date: DATE, name: "Manual event title", rooms: ["Manual room"], food: ["Manual package"],
      itinerary_edit: { miniGolf: 31, description: "Manual notes" }, assignment: { names: ["Synthetic Staff"] }, custom_highlights: ["Bingo"] },
    sourceSnapshot: { eventId, localDate: DATE, status: "DEFINITE", specialNotes: ["Saved source note"], selections: [{ name: "Taco Bar", quantity: 25 }] } };
}
function snapshot(eventId = "77"): OriginalContractSnapshot {
  return { checkedAt: NOW.toISOString(), documentId: "123", viewId: "234052", sourceRevision: "a".repeat(64), sha256: "b".repeat(64),
    content: { version: CONTRACT_DOCUMENT_VERSION, event: { eventId, date: DATE, name: "Synthetic Party", time: "6:00 PM - 8:00 PM", guestCount: "25", areas: ["VIP 1"] },
      poc: { name: "Synthetic POC", email: "poc@example.invalid", phone: "(937) 555-0100" },
      sections: [{ title: "Food", items: [{ quantity: "25", description: ["Taco Bar"] }] }], notes: [], detailsOmitted: true, needsReview: false } };
}
function source(eventId = "77") {
  return { eventId, date: DATE, eventName: "Synthetic Party", sourceUpdatedAt: "2026-12-09T15:00:00Z",
    documents: [{ privateUrl: "https://private.invalid/original?bearer=PRIVATE" }] };
}
function setup(stored: StoredEventPlan | null = row()) {
  const findById = vi.fn(async (_eventId: string) => stored), saveContractSnapshot = vi.fn().mockResolvedValue(undefined);
  const fetchContractSource = vi.fn(async (eventId: string) => source(eventId));
  const readSource = vi.fn(async () => snapshot());
  return { stored, findById, saveContractSnapshot, fetchContractSource, readSource,
    options: { env: { VERCEL_ENV: "production" }, now: NOW, storage: { findById, saveContractSnapshot },
      adapter: { sourceMode: "live" as const, fetchContractSource }, readSource } };
}

describe("explicit original-contract backfill input", () => {
  it("accepts one date and 1–15 distinct canonical source IDs", () => {
    expect(parseContractSyncInput(input)).toEqual(input);
    expect(parseContractSyncInput({ date: DATE, eventIds: Array.from({ length: 15 }, (_, i) => String(i + 1)) })).not.toBeNull();
  });
  it.each([null, [], {}, { ...input, eventIds: [] }, { ...input, eventIds: ["77", "77"] },
    { ...input, eventIds: ["077"] }, { ...input, eventIds: ["vip-77"] }, { ...input, eventIds: [77] }, { ...input, eventIds: ["0"] },
    { ...input, eventIds: ["77/other"] }, { ...input, eventIds: ["9007199254740992"] },
    { ...input, eventIds: Array.from({ length: 16 }, (_, i) => String(i + 1)) },
    { ...input, date: "2026-02-30" }, { ...input, date: "2026-12-1" }, { ...input, url: "https://private.invalid/" }])("rejects malformed, aliased or oversized requests before work", async (value) => {
    expect(parseContractSyncInput(value)).toBeNull();
    const job = setup(); await expect(syncOriginalContracts(value, job.options)).rejects.toThrow("1–15");
    expect(job.findById).not.toHaveBeenCalled(); expect(job.fetchContractSource).not.toHaveBeenCalled(); expect(job.saveContractSnapshot).not.toHaveBeenCalled();
  });
});

describe("safe original-contract snapshot attachment", () => {
  it("changes only the source document snapshot, preserving all manual plan fields and source timestamps", async () => {
    const job = setup(), before = structuredClone(job.stored);
    const result = await syncOriginalContracts(input, job.options);
    expect(result).toMatchObject({ written: 1, updated: 1, unavailable: 0, incomplete: false, results: [{ eventId: "77", status: "updated" }] });
    expect(job.findById).toHaveBeenCalledExactlyOnceWith("77"); expect(job.fetchContractSource).toHaveBeenCalledExactlyOnceWith("77", DATE);
    expect(job.saveContractSnapshot).toHaveBeenCalledExactlyOnceWith("77", DATE, { ...before!.sourceSnapshot, staffContractDocument: snapshot() }, SYNCED, null);
    expect(job.stored).toEqual(before);
    expect(JSON.stringify(result)).not.toMatch(/POC|poc@|Synthetic Party|PRIVATE|private\.invalid|sourceSnapshot|document|Taco Bar/);
  });

  it.each([{}, { VERCEL_ENV: "preview" }, { VERCEL_ENV: "preview", EVENT_HOST_REVIEW_ONLY: "true" }, { VERCEL_ENV: "development" }])(
    "cannot backfill in Preview or another non-production environment", async (env) => {
      const job = setup(); expect(await syncOriginalContracts(input, { ...job.options, env })).toMatchObject({ skipped: "non-production", incomplete: true, written: 0 });
      expect(job.findById).not.toHaveBeenCalled(); expect(job.fetchContractSource).not.toHaveBeenCalled(); expect(job.readSource).not.toHaveBeenCalled(); expect(job.saveContractSnapshot).not.toHaveBeenCalled();
    },
  );

  it.each([
    (value: StoredEventPlan) => { value.active = false; }, (value: StoredEventPlan) => { value.eventId = "78"; },
    (value: StoredEventPlan) => { value.eventDate = "2026-12-11"; }, (value: StoredEventPlan) => { value.sourceSnapshot.eventId = "78"; },
    (value: StoredEventPlan) => { value.sourceSnapshot.localDate = "2026-12-11"; }, (value: StoredEventPlan) => { value.plan.id = 78; },
    (value: StoredEventPlan) => { value.plan.date = "2026-12-11"; }, (value: StoredEventPlan) => { value.plan.source_event_id = "077"; },
  ])("does not fetch an original for inactive or mismatched stored identity/date", async (change) => {
    const value = row(); change(value); const job = setup(value);
    expect(await syncOriginalContracts(input, job.options)).toMatchObject({ unavailable: 1, written: 0, incomplete: true });
    expect(job.fetchContractSource).not.toHaveBeenCalled(); expect(job.saveContractSnapshot).not.toHaveBeenCalled();
  });

  it("does not invent a stored event or use a mock provider", async () => {
    const missing = setup(null);
    expect(await syncOriginalContracts(input, missing.options)).toMatchObject({ unavailable: 1 }); expect(missing.saveContractSnapshot).not.toHaveBeenCalled();
    const mock = setup();
    expect(await syncOriginalContracts(input, { ...mock.options, adapter: { sourceMode: "mock" } })).toMatchObject({ unavailable: 1, incomplete: true });
    expect(mock.findById).not.toHaveBeenCalled(); expect(mock.saveContractSnapshot).not.toHaveBeenCalled();
  });

  it.each([null, { ...source(), eventId: "78" }, { ...source(), date: "2026-12-11" }])("does not mutate saved data when the provider cannot verify the exact source", async (value) => {
    const job = setup(); job.fetchContractSource.mockResolvedValueOnce(value as ReturnType<typeof source>);
    expect(await syncOriginalContracts(input, job.options)).toMatchObject({ unavailable: 1, written: 0 });
    expect(job.readSource).not.toHaveBeenCalled(); expect(job.saveContractSnapshot).not.toHaveBeenCalled();
  });

  it("passes a saved copy into the source cache and skips an unchanged fresh document", async () => {
    const stored = row(); stored.sourceSnapshot.staffContractDocument = snapshot(); const job = setup(stored);
    expect(await syncOriginalContracts(input, job.options)).toMatchObject({ written: 0, unchanged: 1, incomplete: false });
    expect(job.readSource).toHaveBeenCalledExactlyOnceWith(source(), { now: NOW, cached: snapshot() });
    expect(job.saveContractSnapshot).not.toHaveBeenCalled();
  });

  it("records an unavailable marker to hide an older copy without erasing other source or manual fields", async () => {
    const stored = row(); stored.sourceSnapshot.staffContractDocument = { ...snapshot(), checkedAt: "2026-12-09T15:00:00Z" };
    const job = setup(stored), marker = { ...snapshot(), content: null, sha256: null };
    job.readSource.mockResolvedValueOnce(marker);
    expect(await syncOriginalContracts(input, job.options)).toMatchObject({ written: 1, unavailable: 1, incomplete: true, results: [{ eventId: "77", status: "unavailable" }] });
    expect(job.saveContractSnapshot).toHaveBeenCalledExactlyOnceWith("77", DATE, { ...stored.sourceSnapshot, staffContractDocument: marker }, SYNCED, "2026-12-09T15:00:00Z");
  });

  it("rejects invalid parser output and strips unexpected metadata from a valid safe snapshot", async () => {
    const invalid = setup(); invalid.readSource.mockResolvedValueOnce({ ...snapshot(), content: { event: { eventId: "78" } } } as OriginalContractSnapshot);
    expect(await syncOriginalContracts(input, invalid.options)).toMatchObject({ failed: 1, written: 0 }); expect(invalid.saveContractSnapshot).not.toHaveBeenCalled();
    const valid = setup(); valid.readSource.mockResolvedValueOnce({ ...snapshot(), rawHtml: "PRIVATE", url: "https://private.invalid/" } as OriginalContractSnapshot);
    await syncOriginalContracts(input, valid.options);
    expect(valid.saveContractSnapshot.mock.calls[0][2].staffContractDocument).toEqual(snapshot());
  });

  it("uses the revision captured before provider reads and reports a conflict instead of overwriting a simultaneous edit", async () => {
    const stored = row(); const job = setup(stored);
    job.fetchContractSource.mockImplementationOnce(async () => { stored.syncedAt = "2026-12-10T15:00:01Z"; stored.plan.name = "Newer Admin edit"; return source(); });
    job.saveContractSnapshot.mockRejectedValueOnce(new StaleSaveError("PRIVATE conflict details"));
    expect(await syncOriginalContracts(input, job.options)).toMatchObject({ written: 0, conflicts: 1, incomplete: true, results: [{ eventId: "77", status: "conflict" }] });
    expect(job.saveContractSnapshot.mock.calls[0][3]).toBe(SYNCED);
    expect(job.saveContractSnapshot.mock.calls[0][2]).toEqual({ ...row().sourceSnapshot, staffContractDocument: snapshot() });
    expect(stored.plan.name).toBe("Newer Admin edit");
  });

  it("isolates failures and returns count/status summaries only", async () => {
    const rows = new Map([["77", row()], ["78", row("78")]]);
    const job = setup(); job.findById.mockImplementation(async (id: string) => rows.get(id) ?? null);
    job.fetchContractSource.mockRejectedValueOnce(new Error("PRIVATE OAuth secret and customer contact"));
    job.readSource.mockResolvedValueOnce(snapshot("78"));
    const result = await syncOriginalContracts({ date: DATE, eventIds: ["77", "78"] }, job.options);
    expect(result).toMatchObject({ requested: 2, written: 1, updated: 1, failed: 1, incomplete: true,
      results: [{ eventId: "77", status: "error" }, { eventId: "78", status: "updated" }] });
    expect(JSON.stringify(result)).not.toMatch(/PRIVATE|OAuth|secret|customer|poc@/);
  });

  it("retains real stored manual edits across a backfill and a repeated cached request", async () => {
    let clock = new Date(SYNCED); const storage = createMemoryEventPlanStorage({ now: () => clock });
    const original = row(); await storage.replaceWindow({ startDate: DATE, endDate: DATE }, [original]);
    const saveContractSnapshot = vi.spyOn(storage, "saveContractSnapshot"), job = setup(); clock = NOW;
    expect(await syncOriginalContracts(input, { ...job.options, storage })).toMatchObject({ updated: 1, written: 1 });
    const saved = await storage.findById("77");
    expect(saved?.plan).toEqual(original.plan); expect(saved?.sourceUpdatedAt).toBe(original.sourceUpdatedAt);
    expect(saved?.syncedAt).toBe(new Date(SYNCED).toISOString());
    expect(saved?.sourceSnapshot).toEqual({ ...original.sourceSnapshot, staffContractDocument: snapshot() });
    expect(await syncOriginalContracts(input, { ...job.options, storage })).toMatchObject({ unchanged: 1, written: 0 });
    expect(saveContractSnapshot).toHaveBeenCalledOnce();
  });

  it("the actual storage revision lock preserves a newer Admin edit made during provider retrieval", async () => {
    let clock = new Date(SYNCED); const storage = createMemoryEventPlanStorage({ now: () => clock });
    await storage.replaceWindow({ startDate: DATE, endDate: DATE }, [row()]);
    const job = setup();
    job.fetchContractSource.mockImplementationOnce(async () => {
      const current = (await storage.findById("77"))!; clock = NOW;
      await storage.replaceEvent({ ...current, plan: { ...current.plan, name: "Concurrent Admin title", mini_golf_quantity: 32 } }, current.syncedAt);
      return source();
    });
    expect(await syncOriginalContracts(input, { ...job.options, storage })).toMatchObject({ conflicts: 1, written: 0, incomplete: true });
    const saved = await storage.findById("77");
    expect(saved?.plan).toMatchObject({ name: "Concurrent Admin title", mini_golf_quantity: 32 });
    expect(saved?.sourceSnapshot).not.toHaveProperty("staffContractDocument");
  });

  it("never falls back to a full-plan replacement when the snapshot-only writer is unavailable", async () => {
    const job = setup();
    expect(await syncOriginalContracts(input, { ...job.options, storage: { findById: job.findById } })).toMatchObject({ failed: 1, written: 0, incomplete: true });
    expect(job.findById).not.toHaveBeenCalled(); expect(job.fetchContractSource).not.toHaveBeenCalled();
  });

  it("a parallel contract import conflicts even though it correctly leaves plan freshness unchanged", async () => {
    const storage = createMemoryEventPlanStorage({ now: () => new Date(SYNCED) });
    await storage.replaceWindow({ startDate: DATE, endDate: DATE }, [row()]);
    const baseline = (await storage.findById("77"))!, job = setup();
    const newer = { ...snapshot(), checkedAt: "2026-12-10T15:00:01.000Z", sha256: "c".repeat(64) };
    job.fetchContractSource.mockImplementationOnce(async () => {
      await storage.saveContractSnapshot("77", DATE, { ...baseline.sourceSnapshot, staffContractDocument: newer }, baseline.syncedAt, null);
      return source();
    });
    expect(await syncOriginalContracts(input, { ...job.options, storage })).toMatchObject({ conflicts: 1, written: 0, incomplete: true });
    const saved = await storage.findById("77");
    expect(saved?.syncedAt).toBe(baseline.syncedAt); expect(saved?.plan).toEqual(baseline.plan);
    expect(saved?.sourceSnapshot.staffContractDocument).toEqual(newer);
  });
});
