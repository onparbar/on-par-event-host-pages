import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import type { WorkspacePayload } from "@/lib/operations/workspace";
import { STAFFING_UPDATE_CHANNEL, STAFFING_UPDATE_EVENT } from "@/lib/staffing/live-updates";

const hooks = vi.hoisted(() => ({
  stateIndex: 0, refIndex: 0, memoIndex: 0, effectIndex: 0,
  states: [] as any[], refs: [] as { current: any }[],
  memos: [] as { value: any; deps: unknown[] }[],
  effects: [] as { deps: unknown[]; cleanup?: () => void }[], pending: [] as (() => void)[],
  pathname: "/checklists", event: { eventId: "77", date: "2026-12-04" } as any,
  workspace: null as any, channels: [] as Array<EventTarget & { name: string; close: () => void }>,
}));
function same(left: unknown[], right: unknown[]) { return left.length === right.length && left.every((value, index) => Object.is(value, right[index])); }
vi.mock("react", async (original) => ({ ...await original<typeof import("react")>(),
  useContext: () => hooks.workspace,
  useState: (initial: any) => {
    const index = hooks.stateIndex++;
    if (!Object.hasOwn(hooks.states, index)) hooks.states[index] = typeof initial === "function" ? initial() : initial;
    return [hooks.states[index], (next: any) => { hooks.states[index] = typeof next === "function" ? next(hooks.states[index]) : next; }];
  },
  useRef: (current: any) => { const index = hooks.refIndex++; return hooks.refs[index] ??= { current }; },
  useCallback: (value: any, deps: unknown[]) => {
    const index = hooks.memoIndex++, previous = hooks.memos[index];
    if (!previous || !same(previous.deps, deps)) hooks.memos[index] = { value, deps };
    return hooks.memos[index].value;
  },
  useEffect: (effect: () => (() => void) | void, deps: unknown[]) => {
    const index = hooks.effectIndex++, previous = hooks.effects[index];
    if (!previous || !same(previous.deps, deps)) hooks.pending.push(() => {
      previous?.cleanup?.(); hooks.effects[index] = { deps, cleanup: effect() || undefined };
    });
  },
}));
vi.mock("next/navigation", () => ({ usePathname: () => hooks.pathname }));
vi.mock("../EventContext", () => ({ useEventContext: () => ({ selectedEvent: hooks.event, requestedEventId: hooks.event?.eventId, ready: true, staffName: "Test Staff" }) }));

import { EventWorkspaceProvider } from "../EventWorkspace";
import { useAddOnHistory } from "../../checklists/useAddOnHistory";

const fetchMock = vi.fn<typeof fetch>();
let browser: EventTarget & { setInterval: typeof setInterval; clearInterval: typeof clearInterval };
let page: EventTarget & { visibilityState: string };
let connection: { onLine: boolean };
function payload(id = 77, revision = "2026-12-04T18:00:00Z") {
  return { event: { id, name: `Event ${id}`, food: [] }, kitchenEventId: String(id), sourceFingerprint: `source${id}`,
    record: { updatedAt: revision, taskEvidence: {}, bwa: "Saved BWA" }, activities: [] } as unknown as WorkspacePayload;
}
function resetIndices() { hooks.stateIndex = 0; hooks.refIndex = 0; hooks.memoIndex = 0; hooks.effectIndex = 0; }
function provider() { resetIndices(); return (EventWorkspaceProvider({ children: null }) as ReactElement<any>).props.value; }
function history() { resetIndices(); return useAddOnHistory(hooks.workspace.payload.event.id, hooks.workspace.payload.kitchenEventId); }
function effects() { for (const effect of hooks.pending.splice(0)) effect(); }
function unmount() { for (const effect of hooks.effects) effect.cleanup?.(); hooks.effects = []; }
async function settle() { for (let i = 0; i < 10; i++) await Promise.resolve(); }
function deferred() { let resolve!: (value: Response) => void; const promise = new Promise<Response>((done) => { resolve = done; }); return { promise, resolve }; }
function burst() {
  for (let i = 0; i < 20; i++) {
    browser.dispatchEvent(new Event("focus")); browser.dispatchEvent(new Event("online"));
    browser.dispatchEvent(new Event("event-host:checklist-updated")); page.dispatchEvent(new Event("visibilitychange"));
    hooks.channels.forEach((channel) => channel.dispatchEvent(new Event("message")));
  }
}

beforeEach(() => {
  vi.useFakeTimers();
  hooks.states = []; hooks.refs = []; hooks.memos = []; hooks.effects = []; hooks.pending = []; hooks.channels = [];
  hooks.pathname = "/checklists"; hooks.event = { eventId: "77", date: "2026-12-04" }; hooks.workspace = null;
  browser = Object.assign(new EventTarget(), { setInterval, clearInterval });
  page = Object.assign(new EventTarget(), { visibilityState: "visible" }); connection = { onLine: true };
  vi.stubGlobal("window", browser); vi.stubGlobal("document", page); vi.stubGlobal("navigator", connection);
  vi.stubGlobal("BroadcastChannel", class extends EventTarget { close = vi.fn(); constructor(readonly name: string) { super(); hooks.channels.push(this); } });
  vi.stubGlobal("fetch", fetchMock); fetchMock.mockReset(); fetchMock.mockResolvedValue(Response.json(payload()));
});
afterEach(() => { unmount(); vi.clearAllTimers(); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("shared workspace single-flight reads", () => {
  it("refreshes the exact event/date after a staffing save and deduplicates both transports", async () => {
    provider(); effects(); await settle();
    const update = { eventId: "77", date: "2026-12-04", messageId: "staffing-1" };
    const staffingChannel = hooks.channels.find((channel) => channel.name === STAFFING_UPDATE_CHANNEL)!;
    browser.dispatchEvent(new CustomEvent(STAFFING_UPDATE_EVENT, { detail: { ...update, eventId: "88", messageId: "other-event" } }));
    staffingChannel.dispatchEvent(new MessageEvent("message", { data: { ...update, date: "2026-12-05", messageId: "other-date" } }));
    await settle(); expect(fetchMock).toHaveBeenCalledOnce();
    fetchMock.mockResolvedValueOnce(Response.json({ ...payload(), assignedStaffNames: ["New team"] }));
    browser.dispatchEvent(new CustomEvent(STAFFING_UPDATE_EVENT, { detail: update })); await settle();
    staffingChannel.dispatchEvent(new MessageEvent("message", { data: update })); await settle();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(provider().payload.assignedStaffNames).toEqual(["New team"]);
    expect(fetchMock.mock.calls.every(([, init]) => !init?.method)).toBe(true);
    unmount(); expect(staffingChannel.close).toHaveBeenCalledOnce();
    browser.dispatchEvent(new CustomEvent(STAFFING_UPDATE_EVENT, { detail: { ...update, messageId: "after-unmount" } }));
    staffingChannel.dispatchEvent(new MessageEvent("message", { data: { ...update, messageId: "closed-tab" } }));
    await settle(); expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("staffing notifications retain hidden/offline and in-flight read guards", async () => {
    provider(); effects(); await settle();
    let revision = 0;
    const notify = () => browser.dispatchEvent(new CustomEvent(STAFFING_UPDATE_EVENT, { detail: {
      eventId: "77", date: "2026-12-04", messageId: `staffing-${revision++}`,
    } }));
    page.visibilityState = "hidden"; notify(); await settle();
    page.visibilityState = "visible"; connection.onLine = false; notify(); await settle();
    expect(fetchMock).toHaveBeenCalledOnce();
    connection.onLine = true;
    const slow = deferred(); fetchMock.mockReturnValueOnce(slow.promise);
    notify(); notify(); notify(); expect(fetchMock).toHaveBeenCalledTimes(2);
    slow.resolve(Response.json(payload())); await settle();
    expect(fetchMock).toHaveBeenCalledTimes(3);
    notify(); await settle(); expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it("coalesces staffing changes during an older GET into one immediate follow-up read", async () => {
    const older = deferred();
    fetchMock.mockReturnValueOnce(older.promise).mockResolvedValueOnce(Response.json({ ...payload(), assignedStaffNames: ["Team B"] }));
    provider(); effects();
    for (let i = 0; i < 3; i++) browser.dispatchEvent(new CustomEvent(STAFFING_UPDATE_EVENT, { detail: {
      eventId: "77", date: "2026-12-04", messageId: `pending-staffing-${i}`,
    } }));
    expect(fetchMock).toHaveBeenCalledOnce();
    older.resolve(Response.json({ ...payload(), assignedStaffNames: ["Team A"] })); await settle();
    expect(fetchMock).toHaveBeenCalledTimes(2); expect(provider().payload.assignedStaffNames).toEqual(["Team B"]);
    expect(fetchMock.mock.calls.every(([, init]) => !init?.method)).toBe(true);
  });

  it("drains a staffing hint after the outstanding action without replaying its POST", async () => {
    provider(); effects(); await settle(); const context = provider(); effects();
    const write = deferred(); fetchMock.mockReturnValueOnce(write.promise)
      .mockResolvedValueOnce(Response.json({ ...payload(), assignedStaffNames: ["Team B"] }));
    const saving = context.act({ action: "FOOD_OUT" });
    for (let i = 0; i < 3; i++) browser.dispatchEvent(new CustomEvent(STAFFING_UPDATE_EVENT, { detail: {
      eventId: "77", date: "2026-12-04", messageId: `action-staffing-${i}`,
    } }));
    expect(fetchMock).toHaveBeenCalledTimes(2);
    write.resolve(Response.json({ ...payload(), assignedStaffNames: ["Team A"] })); await saving; await settle();
    expect(fetchMock).toHaveBeenCalledTimes(3); expect(provider().payload.assignedStaffNames).toEqual(["Team B"]);
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(1);
    expect(fetchMock.mock.calls[2][1]?.method).toBeUndefined();
  });

  it.each(["unmount", "switch"])("discards queued staffing hints on %s instead of starting a late read", async (navigation) => {
    const older = deferred(); fetchMock.mockReturnValueOnce(older.promise).mockResolvedValueOnce(Response.json(payload(88)));
    provider(); effects();
    browser.dispatchEvent(new CustomEvent(STAFFING_UPDATE_EVENT, { detail: {
      eventId: "77", date: "2026-12-04", messageId: "leaving-staffing",
    } }));
    if (navigation === "unmount") unmount();
    else { hooks.event = { eventId: "88", date: "2026-12-05" }; provider(); effects(); }
    older.resolve(Response.json(payload())); await settle();
    expect(fetchMock).toHaveBeenCalledTimes(navigation === "unmount" ? 1 : 2);
    if (navigation === "switch") expect(provider().payload.event.id).toBe(88);
  });

  it("uses every assigned staff name instead of a remembered personal name or earlier BWA", async () => {
    const assigned = { ...payload(), assignedStaffNames: ["Staff A", "Staff B"] };
    fetchMock.mockResolvedValue(Response.json(assigned));
    provider(); effects(); await settle(); const context = provider(); effects();
    await context.act({ action: "FOOD_OUT" });
    const writes = fetchMock.mock.calls.filter(([, init]) => init?.method === "POST");
    expect(writes).toHaveLength(1);
    expect(JSON.parse(String(writes[0][1]!.body)).employeeName).toBe("Staff A, Staff B");
  });

  it("does not invent an actor from the old session when the event has no assignment or BWA", async () => {
    const unassigned = payload(); unassigned.record = { ...unassigned.record!, bwa: "" };
    fetchMock.mockResolvedValue(Response.json(unassigned));
    provider(); effects(); await settle(); let context = provider(); effects();
    await context.act({ action: "FOOD_OUT" }); context = provider(); effects();
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(0);
    expect(context.error).toContain("Assign staff to this event");
  });

  it("lets a slow read finish while polling and event bursts issue no overlapping reads", async () => {
    const slow = deferred(); fetchMock.mockReturnValueOnce(slow.promise);
    let context = provider(); effects();
    burst(); for (let i = 0; i < 20; i++) context.refresh();
    await vi.advanceTimersByTimeAsync(45_000);
    expect(fetchMock).toHaveBeenCalledOnce();
    slow.resolve(Response.json(payload())); await settle();
    context = provider(); effects();
    expect(context.payload).toEqual(payload()); expect(context.state).toBe("saved");
    await vi.advanceTimersByTimeAsync(15_000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("does not poll while hidden or offline, and refreshes immediately on return", async () => {
    page.visibilityState = "hidden"; provider(); effects(); burst();
    await vi.advanceTimersByTimeAsync(30_000); expect(fetchMock).not.toHaveBeenCalled();
    page.visibilityState = "visible"; browser.dispatchEvent(new Event("focus")); await settle();
    expect(fetchMock).toHaveBeenCalledOnce();
    connection.onLine = false; burst(); await vi.advanceTimersByTimeAsync(30_000);
    expect(fetchMock).toHaveBeenCalledOnce();
    connection.onLine = true; browser.dispatchEvent(new Event("online")); await settle();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("does not install polling when there is no selected workspace", () => {
    hooks.event = null; provider(); effects(); burst();
    expect(fetchMock).not.toHaveBeenCalled(); expect(vi.getTimerCount()).toBe(0);
  });

  it("aborts the previous scope and never lets its late response clear the new scope guard", async () => {
    const old = deferred(), next = deferred(); fetchMock.mockReturnValueOnce(old.promise).mockReturnValueOnce(next.promise);
    provider(); effects(); const oldSignal = fetchMock.mock.calls[0][1]!.signal!;
    hooks.event = { eventId: "88", date: "2026-12-05" };
    let context = provider(); effects(); expect(oldSignal.aborted).toBe(true);
    old.resolve(Response.json(payload())); await settle(); context.refresh();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    next.resolve(Response.json(payload(88))); await settle(); context = provider(); effects();
    expect(context.payload.event.id).toBe(88);
  });

  it("aborts on unmount and ignores a response from a transport that ignores cancellation", async () => {
    const slow = deferred(); fetchMock.mockReturnValueOnce(slow.promise);
    provider(); effects(); const signal = fetchMock.mock.calls[0][1]!.signal!;
    unmount(); expect(signal.aborted).toBe(true);
    slow.resolve(Response.json(payload())); await settle();
    expect(hooks.states[0]).toBeNull(); expect(vi.getTimerCount()).toBe(0);
  });

  it("cancels a pending read before an action and applies only the action response", async () => {
    provider(); effects(); await settle(); let context = provider(); effects();
    const read = deferred(), write = deferred(); fetchMock.mockReturnValueOnce(read.promise).mockReturnValueOnce(write.promise);
    context.refresh(); const readSignal = fetchMock.mock.calls[1][1]!.signal!;
    const saving = context.act({ action: "FOOD_OUT" });
    expect(readSignal.aborted).toBe(true); burst(); expect(fetchMock).toHaveBeenCalledTimes(3);
    const request = fetchMock.mock.calls[2][1]!;
    expect(request.method).toBe("POST"); expect(request.signal).toBeUndefined();
    expect(JSON.parse(String(request.body))).toMatchObject({ expectedUpdatedAt: "2026-12-04T18:00:00Z", expectedSourceFingerprint: "source77", employeeName: "Saved BWA" });
    read.resolve(Response.json(payload(77, "2026-12-04T18:01:00Z"))); await settle();
    write.resolve(Response.json(payload(77, "2026-12-04T18:02:00Z"))); await saving;
    context = provider(); effects();
    expect(context.payload.record.updatedAt).toBe("2026-12-04T18:02:00Z"); expect(context.state).toBe("saved");
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(1);
  });

  it("immediately reloads a stale-save conflict without replaying the action", async () => {
    provider(); effects(); await settle(); let context = provider(); effects();
    fetchMock.mockResolvedValueOnce(Response.json({ error: "stale" }, { status: 409 }))
      .mockResolvedValueOnce(Response.json(payload(77, "2026-12-04T18:03:00Z")));
    await context.act({ action: "FOOD_OUT" }); context = provider(); effects(); await settle(); context = provider(); effects();
    expect(context.payload.record.updatedAt).toBe("2026-12-04T18:03:00Z");
    expect(context.error).toContain("Another staff member saved an update");
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(1);
  });

  it.each([200, 503])("ignores an older action HTTP %i after A to B to A navigation without releasing the new action guard", async (oldStatus) => {
    provider(); effects(); await settle(); let context = provider(); effects();
    const oldA = deferred(), oldB = deferred(), newA = deferred();
    fetchMock.mockReturnValueOnce(oldA.promise)
      .mockResolvedValueOnce(Response.json(payload(88)))
      .mockReturnValueOnce(oldB.promise)
      .mockResolvedValueOnce(Response.json(payload(77, "2026-12-04T18:10:00Z")))
      .mockReturnValueOnce(newA.promise);
    const oldASave = context.act({ action: "FOOD_OUT" });

    hooks.event = { eventId: "88", date: "2026-12-05" };
    provider(); effects(); await settle(); context = provider(); effects();
    const oldBSave = context.act({ action: "FOOD_OUT" });

    hooks.event = { eventId: "77", date: "2026-12-04" };
    provider(); effects(); await settle(); context = provider(); effects();
    expect(context.payload.record.updatedAt).toBe("2026-12-04T18:10:00Z");
    const newASave = context.act({ action: "FOOD_OUT" });
    expect(JSON.parse(String(fetchMock.mock.calls[5][1]!.body)).expectedUpdatedAt).toBe("2026-12-04T18:10:00Z");

    oldA.resolve(Response.json(oldStatus === 200 ? payload(77, "2026-12-04T18:01:00Z") : { error: "Older visit failed" }, { status: oldStatus }));
    await oldASave;
    oldB.resolve(Response.json(payload(88, "2026-12-04T18:20:00Z"))); await oldBSave;
    context = provider(); effects();
    expect(context.payload.record.updatedAt).toBe("2026-12-04T18:10:00Z");
    expect(context.state).toBe("saving"); expect(context.error).toBe("");
    burst(); context.refresh(); await context.act({ action: "FOOD_OUT" });
    expect(fetchMock).toHaveBeenCalledTimes(6);

    newA.resolve(Response.json(payload(77, "2026-12-04T18:30:00Z"))); await newASave;
    context = provider(); effects();
    expect(context.payload.record.updatedAt).toBe("2026-12-04T18:30:00Z"); expect(context.state).toBe("saved");
    const writes = fetchMock.mock.calls.filter(([, init]) => init?.method === "POST");
    expect(writes).toHaveLength(3); expect(writes.every(([, init]) => !init?.signal)).toBe(true);
  });

  it("releases the read guard after failure so a retry can recover", async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ error: "Saved progress unavailable" }, { status: 503 }));
    provider(); effects(); await settle(); let context = provider(); effects();
    expect(context.state).toBe("error"); context.refresh(); await settle(); context = provider(); effects();
    expect(fetchMock).toHaveBeenCalledTimes(2); expect(context.state).toBe("saved"); expect(context.error).toBe("");
  });
});

describe("food request history polling", () => {
  beforeEach(() => { hooks.workspace = { payload: payload(), state: "saved", act: vi.fn() }; fetchMock.mockResolvedValue(Response.json({ deliveries: [] })); });
  it("keeps polling single-flight across timer, focus, online, and visibility events", async () => {
    const slow = deferred(); fetchMock.mockReturnValueOnce(slow.promise); history(); effects(); burst();
    await vi.advanceTimersByTimeAsync(45_000); expect(fetchMock).toHaveBeenCalledOnce();
    slow.resolve(Response.json({ deliveries: [] })); await settle(); await vi.advanceTimersByTimeAsync(15_000);
    expect(fetchMock).toHaveBeenCalledTimes(2); expect(hooks.states[0]).toEqual({ eventId: 77, kitchenId: "77", deliveries: [] });
  });
  it("skips hidden and offline tabs, then refreshes immediately when visible and online", async () => {
    page.visibilityState = "hidden"; history(); effects(); burst(); await vi.advanceTimersByTimeAsync(30_000);
    expect(fetchMock).not.toHaveBeenCalled(); page.visibilityState = "visible"; connection.onLine = false; burst();
    expect(fetchMock).not.toHaveBeenCalled(); connection.onLine = true; browser.dispatchEvent(new Event("online")); await settle();
    expect(fetchMock).toHaveBeenCalledOnce();
  });
  it("aborts the old history scope and ignores its late result", async () => {
    const old = deferred(), next = deferred(); fetchMock.mockReturnValueOnce(old.promise).mockReturnValueOnce(next.promise);
    history(); effects(); const signal = fetchMock.mock.calls[0][1]!.signal!;
    hooks.workspace = { ...hooks.workspace, payload: payload(88) }; history(); effects(); expect(signal.aborted).toBe(true);
    next.resolve(Response.json({ deliveries: [] })); await settle(); old.resolve(Response.json({ deliveries: [{ requestId: "old" }] })); await settle();
    expect(hooks.states[0]).toEqual({ eventId: 88, kitchenId: "88", deliveries: [] });
  });
  it("aborts on unmount and removes event listeners and timers", async () => {
    const slow = deferred(); fetchMock.mockReturnValueOnce(slow.promise); history(); effects();
    const signal = fetchMock.mock.calls[0][1]!.signal!; unmount(); expect(signal.aborted).toBe(true); burst();
    slow.resolve(Response.json({ deliveries: [] })); await settle();
    expect(hooks.states[0]).toBeNull(); expect(fetchMock).toHaveBeenCalledOnce(); expect(vi.getTimerCount()).toBe(0);
  });
  it("recovers after a failed history request without duplicating an order or retrying a write", async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ error: "History unavailable" }, { status: 503 })); history(); effects(); await settle();
    expect(hooks.states[1]).toBe("History unavailable"); browser.dispatchEvent(new Event("focus")); await settle();
    expect(fetchMock).toHaveBeenCalledTimes(2); expect(hooks.states[1]).toBe("");
    expect(fetchMock.mock.calls.every(([, init]) => !init?.method || init.method === "GET")).toBe(true);
  });
});
