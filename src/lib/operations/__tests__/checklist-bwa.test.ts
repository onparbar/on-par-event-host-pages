import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { completeChecklistTask, defaultChecklistState, eventCompletion, recordToChecklistState } from "@/lib/checklist-model";
import { getChecklistRecord, resetLocalChecklistStorageForTests, saveChecklist } from "@/lib/checklist-storage";
import { StaleSaveError } from "@/lib/stale-save";
import { CHECKLIST_BWA_ORIGIN_KEY, prefillChecklistBwa, setChecklistBwaManually, useAssignedChecklistBwa } from "../checklist-bwa";

const date = "2026-12-08";
beforeEach(() => {
  vi.stubEnv("NODE_ENV", "test");
  for (const key of ["SUPABASE_SECRET_KEY", "SUPABASE_SERVICE_ROLE_KEY", "SUPABASE_SECRET_KEYS"]) vi.stubEnv(key, "");
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Only memory storage is allowed."); }));
  resetLocalChecklistStorageForTests();
});
afterEach(() => { expect(fetch).not.toHaveBeenCalled(); resetLocalChecklistStorageForTests(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("explicit BWA staffing provenance", () => {
  it("updates known automatic names through A → B → empty while preserving task counts and prior sign-offs", () => {
    const initial = completeChecklistTask(defaultChecklistState(date), "tripleseat-contract-printed", true, "Earlier Staff", "2026-12-08T14:00:00Z");
    const before = structuredClone(initial);
    const first = prefillChecklistBwa(initial, ["Assigned A"]);
    const second = prefillChecklistBwa(first, ["Assigned B", "Assigned C"]);
    const removed = prefillChecklistBwa(second, []);
    expect([first.bwa, second.bwa, removed.bwa]).toEqual(["Assigned A", "Assigned B, Assigned C", ""]);
    for (const state of [first, second, removed]) {
      expect(state.tasks).toEqual(before.tasks);
      expect(state.tasks).not.toHaveProperty(CHECKLIST_BWA_ORIGIN_KEY);
      expect(eventCompletion(state)).toEqual(eventCompletion(before));
      expect(state.taskEvidence!["tripleseat-contract-printed"]).toEqual(before.taskEvidence!["tripleseat-contract-printed"]);
      expect(state.taskEvidence![CHECKLIST_BWA_ORIGIN_KEY]).toMatchObject({ employeeName: "", completedAt: "",
        bwaOrigin: { version: 1, mode: "automatic", value: state.bwa } });
    }
    expect(initial).toEqual(before);
    expect(prefillChecklistBwa(second, undefined)).toBe(second);
  });

  it.each(["Manual BWA", ""])("preserves explicit manual overrides, including a cleared field: %j", (value) => {
    const state = setChecklistBwaManually(prefillChecklistBwa(defaultChecklistState(date), ["Assigned A"]), value);
    expect(prefillChecklistBwa(state, ["Assigned B"])).toBe(state);
    expect(prefillChecklistBwa(state, [])).toBe(state);
    expect(state.taskEvidence![CHECKLIST_BWA_ORIGIN_KEY].bwaOrigin).toEqual({ version: 1, mode: "manual", value });
  });

  it("never infers auto provenance from equal legacy names or a mismatched tag", () => {
    const legacy = { ...defaultChecklistState(date), bwa: "Assigned A" };
    expect(prefillChecklistBwa(legacy, ["Assigned A"])).toBe(legacy);
    expect(prefillChecklistBwa(legacy, ["Assigned B"])).toBe(legacy);
    const mismatch = { ...prefillChecklistBwa(defaultChecklistState(date), ["Assigned A"]), bwa: "Externally edited" };
    expect(prefillChecklistBwa(mismatch, ["Assigned B"])).toBe(mismatch);
    expect(prefillChecklistBwa({ ...mismatch, bwa: "" }, ["Assigned B"]).bwa).toBe("");
  });

  it("returns manual and legacy values to automatic updates only after an explicit choice", () => {
    const manual = setChecklistBwaManually(defaultChecklistState(date), "Manual BWA");
    const automatic = useAssignedChecklistBwa(manual, ["Assigned A"]);
    expect(automatic.bwa).toBe("Assigned A");
    expect(prefillChecklistBwa(automatic, ["Assigned B"]).bwa).toBe("Assigned B");
    expect(prefillChecklistBwa(automatic, []).bwa).toBe("");
    const submitted = { ...manual, status: "submitted" as const };
    expect(useAssignedChecklistBwa(submitted, ["Assigned B"])).toBe(submitted);
  });

  it("round-trips metadata through existing JSON storage, checked revisions and manual overwrite without a migration", async () => {
    const write = (checklist: ReturnType<typeof defaultChecklistState>, expectedUpdatedAt: string | null) => saveChecklist({
      action: "save", eventId: 91001, eventName: "Synthetic provenance event", eventDate: date, checklist, expectedUpdatedAt,
    });
    const first = await write(prefillChecklistBwa(defaultChecklistState(date), ["Assigned A"]), null);
    const loaded = recordToChecklistState(date, (await getChecklistRecord(91001))!);
    expect(loaded.taskEvidence![CHECKLIST_BWA_ORIGIN_KEY].bwaOrigin?.mode).toBe("automatic");
    const projected = prefillChecklistBwa(loaded, ["Assigned B"]);
    expect((await getChecklistRecord(91001))!.bwa).toBe("Assigned A");
    const second = await write(projected, first.updatedAt);
    const manual = await write(setChecklistBwaManually(recordToChecklistState(date, second), ""), second.updatedAt);
    expect(manual.taskEvidence![CHECKLIST_BWA_ORIGIN_KEY].bwaOrigin).toEqual({ version: 1, mode: "manual", value: "" });
    expect(prefillChecklistBwa(recordToChecklistState(date, manual), ["Assigned C"]).bwa).toBe("");
    await expect(write(projected, first.updatedAt)).rejects.toBeInstanceOf(StaleSaveError);
    expect(await getChecklistRecord(91001)).toEqual(manual);
  });

  it("does not update an archived submitted record or its historical provenance", () => {
    const submitted = { ...prefillChecklistBwa(defaultChecklistState(date), ["Assigned A"]), status: "submitted" as const };
    expect(prefillChecklistBwa(submitted, ["Assigned B"])).toBe(submitted);
    expect(setChecklistBwaManually(submitted, "Changed")).toBe(submitted);
  });
});
