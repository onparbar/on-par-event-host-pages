import { describe, expect, it, vi } from "vitest";
import { emptyStaffingState } from "@/lib/staffing/storage";
import { GoTabClient } from "../client";
import { requireGoTabConfiguration } from "../config";
import { GoTabIntegrationStorage } from "../storage";
import { processGoTabDispatches } from "../worker";

vi.mock("server-only", () => ({}));
const { loadStaffingState } = vi.hoisted(() => ({ loadStaffingState: vi.fn() }));
vi.mock("@/lib/staffing/storage", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/staffing/storage")>(),
  loadStaffingState,
}));

const date = "2026-12-15";
const eventId = "501";
const env = {
  GOTAB_API_ACCESS_ID: "test-access-id", GOTAB_API_ACCESS_SECRET: "test-secret",
  GOTAB_LOCATION_UUID: "test-location", GOTAB_EVENT_SPOT_UUID: "add-on-spot",
  GOTAB_EVENT_FOOD_SPOT_UUID: "food-spot", GOTAB_EVENT_REFILL_SPOT_UUID: "refill-spot",
  GOTAB_EVENT_CUSTOMER_PHONE: "+12025550100", GOTAB_WEBHOOK_SECRET: "test-webhook",
  EVENT_KDS_ENABLED: "true", EVENT_KDS_DRY_RUN: "false", EVENT_KDS_DEFAULT_PREP_LEAD_MINUTES: "60",
};

const employee = (userId: string, name: string, archived: string | null = null) =>
  ({ userId, name, displayName: name, archived });

function fixture({
  sourceType = "REFILL", names = ["Morgan Reed"], eventDate = date,
  runner = null as string | null, employees = [employee("morgan-id", "Morgan Reed")], directoryDown = false,
  staffingDown = false, staffingSlow = false, directorySlow = false, dispatchCount = 1,
} = {}) {
  const sourceRecordId = sourceType === "TRIPLESEAT_CONTRACT" ? "taco-beef" : "addon:beef";
  const assignments = [...names.map((employeeName, index) => ({
    eventId, eventDate: date, employeeId: `staff-${index}`, employeeName, shiftId: null, source: "manual",
  })), { eventId, eventDate: date, employeeId: "projected", employeeName: "Projected Person", shiftId: null, source: "automatic" }];
  loadStaffingState.mockReset();
  if (staffingDown) loadStaffingState.mockRejectedValue(new Error("Synthetic staffing outage"));
  else if (staffingSlow) loadStaffingState.mockImplementation(() => new Promise(() => {}));
  else loadStaffingState.mockResolvedValue({ ...emptyStaffingState(),
    events: [{ eventId, date, eventName: "Redacted event", startAt: "2026-12-16T01:00:00Z", endAt: "2026-12-16T03:00:00Z" }],
    reconciliation: { assignments },
  });

  const storage = {
    claimDueDispatches: vi.fn().mockResolvedValue(Array.from({ length: dispatchCount }, (_, index) => ({
      id: `dispatch-${index}`, request_id: `request-${index}`,
      idempotency_key: index ? `stable-id-${index}` : "stable-id", action: "DISPATCH",
      sanitized_payload: { eventName: "Redacted event", gotabProductUuid: "test-beef", product: "Beef",
        quantity: 2, selectedPanSize: "1/2", requesterName: "Not Assigned", eventDate: "2026-12-16" },
    }))),
    getDispatchRequestContext: vi.fn().mockResolvedValue({
      event_id: eventId, source_type: sourceType, source_record_id: sourceRecordId,
      food_service_time: "2026-12-16T06:00:00Z", quantity: 2,
    }),
    getContractFoodDispatchDecision: vi.fn().mockResolvedValue({ allowed: true }),
    getKitchenFoodRunner: vi.fn().mockResolvedValue(runner),
    getKitchenEventDate: vi.fn().mockResolvedValue(eventDate),
    finishDispatch: vi.fn().mockResolvedValue(undefined),
  };
  const sendOrder = vi.fn();
  const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith("/oauth/token")) return Response.json({ token: "test-token", expiresIn: 86400 });
    if (url.endsWith("/api/loc")) return Response.json([{ locationUuid: "test-location", locationId: 1, name: "Test location" }]);
    if (url.endsWith("/api/graph")) {
      if (directorySlow) return new Promise<Response>(() => {});
      return Response.json(directoryDown ? { errors: [{ message: "Directory unavailable" }] } : { data: { employeesList: employees } });
    }
    if (!url.endsWith("/tabs")) throw new Error("Unexpected HTTP request in mock");
    sendOrder(JSON.parse(String(init?.body)));
    return Response.json({ data: { tabUuid: "tab", status: "OPEN", orders: [{ orderUuid: "order" }] } });
  });
  const client = new GoTabClient(requireGoTabConfiguration(env), fetchImpl as typeof fetch);
  return { storage, sendOrder, fetchImpl, run: () => processGoTabDispatches({ storage: storage as never, client, env }) };
}

describe("assigned staff on outbound Event Host KDS tickets", () => {
  it.each([
    ["TRIPLESEAT_CONTRACT", "food-spot", "EVENT-Beef 1/2 PANS"],
    ["EVENT_HOST_ADDON", "add-on-spot", "EVENT-Beef 1/2 PANS"],
    ["REFILL", "refill-spot", "REFILL-Beef 1/2 PANS"],
  ])("uses the current saved team for %s without changing the order", async (sourceType, spotUuid, name) => {
    const test = fixture({ sourceType });
    expect(await test.run()).toMatchObject({ sent: 1, held: 0 });
    expect(test.storage.getKitchenEventDate).toHaveBeenCalledExactlyOnceWith(eventId);
    expect(test.sendOrder).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      externalId: "stable-id", spotUuid, name: "Redacted event", employeeId: "morgan-id",
      items: [{ externalId: "stable-id", quantity: 2, product: { productUuid: "test-beef" }, name, modifiers: [] }],
    }));
  });

  it("uses the first uniquely matched active employee and skips ambiguity and archived employees", async () => {
    const test = fixture({ names: ["Zoe Chen", "Archived Employee", "Avery Lane", "Morgan Reed"], employees: [
      employee("archived", "Archived Employee", "2026-01-01"),
      employee("avery-1", "Avery Lane"), employee("avery-2", "Avery Lane"), employee("zoe", "Zoe Chen"), employee("morgan", "Morgan Reed"),
    ] });
    expect(await test.run()).toMatchObject({ sent: 1 });
    expect(test.sendOrder).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ employeeId: "morgan" }));
  });

  it("preserves an explicitly set Food Runner", async () => {
    const test = fixture({ runner: "Casey Hall", employees: [employee("casey", "Casey Hall")] });
    expect(await test.run()).toMatchObject({ sent: 1 });
    expect(test.sendOrder).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ employeeId: "casey" }));
    expect(loadStaffingState).not.toHaveBeenCalled();
  });

  it.each([
    { eventDate: "2026-12-16" },
    { names: [], employees: [employee("requester", "Not Assigned"), employee("projected", "Projected Person")] },
    { employees: [employee("similar", "Morgan Different")] },
    { names: ["Lex"], employees: [employee("wrong-lex", "Lex")] },
    { directoryDown: true },
    { staffingDown: true },
  ])("does not guess or block food when no verified Server can be found (%j)", async (options) => {
    const test = fixture(options);
    expect(await test.run()).toMatchObject({ sent: 1, failed: 0, held: 0 });
    expect(test.sendOrder).toHaveBeenCalledOnce();
    expect(test.sendOrder.mock.calls[0][0]).not.toHaveProperty("employeeId");
  });

  it("rereads the saved event assignments on each dispatch", async () => {
    const test = fixture({ employees: [employee("morgan", "Morgan Reed"), employee("casey", "Casey Hall")] });
    await test.run();
    const saved = await loadStaffingState();
    loadStaffingState.mockResolvedValue({ ...saved, reconciliation: { assignments: [{
      ...saved.reconciliation.assignments[0], employeeId: "new-assigned-id", employeeName: "Casey Hall",
    }] } });
    await test.run();
    expect(test.sendOrder.mock.calls.map(([payload]) => payload.employeeId)).toEqual(["morgan", "casey"]);
  });

  it.each([{ staffingSlow: true }, { directorySlow: true }])("does not repeatedly wait on a slow optional lookup (%j)", async (options) => {
    vi.useFakeTimers();
    try {
      const test = fixture({ ...options, dispatchCount: 3 });
      const dispatch = test.run();
      await vi.advanceTimersByTimeAsync(2_600);
      expect(await dispatch).toMatchObject({ sent: 3, failed: 0, held: 0 });
      expect(test.sendOrder.mock.calls.map(([payload]) => payload.externalId)).toEqual(["stable-id", "stable-id-1", "stable-id-2"]);
      expect(test.sendOrder.mock.calls.every(([payload]) => !("employeeId" in payload))).toBe(true);
      if (options.staffingSlow) expect(loadStaffingState).toHaveBeenCalledOnce();
      else expect(test.fetchImpl.mock.calls.filter(([url]) => url.endsWith("/api/graph"))).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("looks up the event date by exact ID using a read-only request", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(Response.json([{ event_date: date }]));
    const storage = new GoTabIntegrationStorage({ NODE_ENV: "test", SUPABASE_SECRET_KEY: "test-secret" }, fetchImpl);
    expect(await storage.getKitchenEventDate(eventId)).toBe(date);
    const [url, init] = fetchImpl.mock.calls[0];
    expect(new URL(url).pathname).toBe("/rest/v1/kitchen_event_snapshots");
    expect(Object.fromEntries(new URL(url).searchParams)).toEqual({ select: "event_date", event_id: "eq.501", limit: "1" });
    expect(init.method).toBe("GET");
  });
});
