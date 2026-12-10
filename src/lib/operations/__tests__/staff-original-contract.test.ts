import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { loadStaffContract } from "../staff-contract";
import type { StoredEventPlan } from "@/lib/event-plans/storage";

const row = (): StoredEventPlan => ({ eventId: "501", eventDate: "2026-12-10", active: true,
  sourceUpdatedAt: "2026-12-09T15:00:00Z", syncedAt: "2026-12-09T15:05:00Z",
  plan: { id: 501, source_event_id: "501", name: "Synthetic Party", date: "2026-12-10", time: "2:00 PM - 5:00 PM", guest_count: 20, rooms: ["VIP 1"], food: [], entertainment: [], drink_options: [] },
  sourceSnapshot: { eventId: "501", localDate: "2026-12-10", status: "DEFINITE", sourceSystem: "tripleseat", selections: [] } });
function snapshot(checkedAt = "2026-12-09T16:00:00.000Z") {
  return { checkedAt, documentId: "77", viewId: "234052", sourceRevision: "a".repeat(64), sha256: "b".repeat(64),
    content: { version: "tripleseat-staff-contract-v1", event: { eventId: "501", date: "2026-12-10", name: "Synthetic Party", time: "2:00 pm – 5:00 pm", guestCount: "20", areas: ["VIP 1"] },
      poc: { name: "Pat Example", email: "poc@example.invalid", phone: "(937) 555-0100" },
      sections: [{ title: "Food", items: [{ quantity: "20", description: ["Taco Bar", "Soft drinks included"] }] }],
      notes: [] as string[], detailsOmitted: true, needsReview: false } };
}
const deps = (record: StoredEventPlan, savedKitchen: unknown = null) => ({ storage: { findById: vi.fn(async () => record) }, kitchen: { getContractSnapshot: vi.fn(async () => savedKitchen) } });

describe("stored original contract staff projection", () => {
  it("returns a safe rebuilt original with POC but not surrounding billing or source URLs", async () => {
    const record = row(), original = snapshot();
    record.sourceSnapshot.staffContractDocument = { ...original, rawHtml: "PRIVATE_HTML", url: "https://private.invalid/token", billing: "PRIVATE_BILLING" };
    const options = deps(record);
    const result = await loadStaffContract("501", "2026-12-10", options);
    expect(result?.originalDocument?.poc).toEqual(original.content.poc);
    expect(result?.originalCheckedAt).toBe(original.checkedAt);
    expect(JSON.stringify(result)).not.toMatch(/PRIVATE_|private.invalid|sourceRevision|sha256|documentId/);
    expect(options.kitchen.getContractSnapshot).toHaveBeenCalledExactlyOnceWith("501", "2026-12-10");
  });

  it("uses the later verified Kitchen copy imported by the morning refresh", async () => {
    const record = row(); record.sourceSnapshot.staffContractDocument = snapshot();
    const kitchen = snapshot("2026-12-09T17:00:00.000Z"); kitchen.content.poc.name = "Jordan Example";
    expect((await loadStaffContract("501", "2026-12-10", deps(record, kitchen)))?.originalDocument?.poc?.name).toBe("Jordan Example");
  });

  it("does not fall back to an older copy when the newer check says the original is unavailable", async () => {
    const record = row(); record.sourceSnapshot.staffContractDocument = snapshot();
    const unavailable = { ...snapshot("2026-12-09T18:00:00.000Z"), content: null, sha256: null };
    expect((await loadStaffContract("501", "2026-12-10", deps(record, unavailable)))?.originalDocument).toBeUndefined();
  });

  it("does not use an older Kitchen copy after a newer event-plan import has removed its original", async () => {
    const record = row(); record.syncedAt = "2026-12-09T18:00:00.000Z";
    expect((await loadStaffContract("501", "2026-12-10", deps(record, snapshot())))?.originalDocument).toBeUndefined();
  });

  it.each(["TENTATIVE", "CLOSED"])("keeps the exact active %s event rather than showing a different definite event", async (status) => {
    const record = row(); record.sourceSnapshot.status = status; record.sourceSnapshot.staffContractDocument = snapshot();
    expect((await loadStaffContract("501", "2026-12-10", deps(record)))?.originalDocument?.event.eventId).toBe("501");
  });

  it.each([
    (value: ReturnType<typeof snapshot>) => { value.content.event.eventId = "502"; },
    (value: ReturnType<typeof snapshot>) => { value.content.event.date = "2026-12-11"; },
    (value: ReturnType<typeof snapshot>) => { value.content.notes = ["Invoice PRIVATE_BILLING $500"]; },
    (value: ReturnType<typeof snapshot>) => { value.content.poc.name = "Credit card ending 1234"; },
  ])("never serializes malformed, mismatched or contaminated stored originals", async (change) => {
    const record = row(), original = snapshot(); change(original); record.sourceSnapshot.staffContractDocument = original;
    const result = await loadStaffContract("501", "2026-12-10", deps(record));
    expect(result?.originalDocument).toBeUndefined(); expect(JSON.stringify(result)).not.toContain("PRIVATE_");
  });

  it("keeps the safe plan copy available if the optional Kitchen lookup fails", async () => {
    const record = row(); record.sourceSnapshot.staffContractDocument = snapshot(); const options = deps(record);
    options.kitchen.getContractSnapshot.mockRejectedValueOnce(new Error("PRIVATE_DATABASE_DIAGNOSTICS"));
    expect((await loadStaffContract("501", "2026-12-10", options))?.originalDocument?.poc?.name).toBe("Pat Example");
  });
});
