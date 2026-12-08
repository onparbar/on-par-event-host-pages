import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MOCK_KITCHEN_EVENTS } from "@/lib/kitchen/fixtures";
import { generateKitchenChecklist } from "@/lib/kitchen/rules";

const hooks = vi.hoisted(() => ({ stateIndex: 0, states: [] as any[], refs: [] as { current: any }[], refIndex: 0,
  effects: [] as { run: () => (() => void) | void; deps: unknown[] }[],
  subscriptions: [] as Array<(message: { eventId: string; date: string; messageId: string }) => void>, stop: vi.fn() }));
vi.mock("react", async (original) => ({ ...await original<typeof import("react")>(),
  useState: (initial: any) => {
    const index = hooks.stateIndex++;
    if (!Object.hasOwn(hooks.states, index)) hooks.states[index] = typeof initial === "function" ? initial() : initial;
    return [hooks.states[index], (next: any) => { hooks.states[index] = typeof next === "function" ? next(hooks.states[index]) : next; }];
  },
  useRef: (current: any) => { const index = hooks.refIndex++; return hooks.refs[index] ??= { current }; },
  useCallback: (value: any) => value,
  useMemo: (value: () => unknown) => value(),
  useEffect: (run: () => (() => void) | void, deps: unknown[]) => { hooks.effects.push({ run, deps }); },
}));
vi.mock("@/app/_components/EventContext", () => ({ useEventContext: () => ({ ready: true, clearEvent: vi.fn() }), EventSelectionBridge: () => null }));
vi.mock("@/lib/staffing/live-updates", () => ({ subscribeStaffingUpdates: (callback: (message: { eventId: string; date: string; messageId: string }) => void) => {
  hooks.subscriptions.push(callback); return hooks.stop;
} }));
import KitchenDashboard from "../KitchenDashboard";

const selectedDate = "2026-12-08";
const checklist = generateKitchenChecklist({ ...MOCK_KITCHEN_EVENTS[0], eventId: "501", localDate: selectedDate });
let browser: EventTarget & { setInterval: typeof setInterval; clearInterval: typeof clearInterval };
let page: EventTarget & { visibilityState: string };
let cleanup: (() => void) | undefined;
const fetchMock = vi.fn<typeof fetch>();
function mountLiveRefresh() {
  hooks.states[0] = selectedDate; hooks.states[3] = "ready";
  KitchenDashboard();
  cleanup = hooks.effects.find((effect) => effect.deps.length === 3 && effect.deps[1] === "ready" && effect.deps[2] === selectedDate)!.run() || undefined;
}
async function settle() { for (let i = 0; i < 10; i++) await Promise.resolve(); }
const notify = (date = selectedDate) => hooks.subscriptions[0]({ eventId: "501", date, messageId: "staffing-saved" });

beforeEach(() => {
  vi.useFakeTimers(); hooks.stateIndex = 0; hooks.refIndex = 0; hooks.states = []; hooks.refs = []; hooks.effects = []; hooks.subscriptions = []; hooks.stop.mockReset();
  browser = Object.assign(new EventTarget(), { setInterval, clearInterval });
  page = Object.assign(new EventTarget(), { visibilityState: "visible" });
  vi.stubGlobal("window", browser); vi.stubGlobal("document", page);
  vi.stubGlobal("fetch", fetchMock); fetchMock.mockReset(); fetchMock.mockResolvedValue(Response.json({ date: selectedDate, events: [checklist] }));
});
afterEach(() => { cleanup?.(); cleanup = undefined; vi.clearAllTimers(); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("Kitchen staffing-change refresh", () => {
  it("immediately reads only the selected day and retains the existing three-second fallback", async () => {
    mountLiveRefresh(); notify("2026-12-09"); await settle(); expect(fetchMock).not.toHaveBeenCalled();
    notify(); await settle();
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(`/api/kitchen/day?date=${selectedDate}`, { cache: "no-store", signal: undefined });
    await vi.advanceTimersByTimeAsync(3_000); expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls.every(([, init]) => !init?.method)).toBe(true);
  });

  it("preserves dirty and in-flight kitchen staff drafts while refreshing assigned names", async () => {
    mountLiveRefresh();
    const dirty = { setup: [], foodRunners: ["Unsaved manual runner"], pocs: [], preppedBy: "", verifiedBy: "", foodRunnerEdited: true };
    hooks.states[10] = { "501": dirty }; hooks.refs[2].current.add("501");
    notify(); await settle(); expect(hooks.states[10]["501"]).toEqual(dirty);
    hooks.refs[2].current.clear(); hooks.refs[3].current.add("501");
    notify(); await settle(); expect(hooks.states[10]["501"]).toEqual(dirty);
  });

  it("keeps visibility and single-flight guards and removes the staffing subscription on cleanup", async () => {
    mountLiveRefresh(); page.visibilityState = "hidden"; notify(); await settle(); expect(fetchMock).not.toHaveBeenCalled();
    page.visibilityState = "visible";
    let resolve!: (response: Response) => void; fetchMock.mockReturnValueOnce(new Promise((done) => { resolve = done; }));
    notify(); notify(); expect(fetchMock).toHaveBeenCalledOnce();
    resolve(Response.json({ date: selectedDate, events: [checklist] })); await settle();
    cleanup?.(); cleanup = undefined; expect(hooks.stop).toHaveBeenCalledOnce(); expect(vi.getTimerCount()).toBe(0);
  });

  it("coalesces staffing hints during an older day GET into one follow-up with the current team", async () => {
    mountLiveRefresh();
    let resolve!: (response: Response) => void;
    fetchMock.mockReturnValueOnce(new Promise((done) => { resolve = done; }))
      .mockResolvedValueOnce(Response.json({ date: selectedDate, events: [{ ...checklist, assignedStaffNames: ["Team B"] }] }));
    notify(); notify(); notify(); notify(); expect(fetchMock).toHaveBeenCalledOnce();
    resolve(Response.json({ date: selectedDate, events: [{ ...checklist, assignedStaffNames: ["Team A"] }] })); await settle();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(hooks.states[2].events[0].assignedStaffNames).toEqual(["Team B"]);
    expect(fetchMock.mock.calls.every(([, init]) => !init?.method)).toBe(true);
  });

  it("discards a queued follow-up when the live-refresh effect is cleaned up", async () => {
    mountLiveRefresh(); let resolve!: (response: Response) => void;
    fetchMock.mockReturnValueOnce(new Promise((done) => { resolve = done; }));
    notify(); notify(); expect(fetchMock).toHaveBeenCalledOnce();
    cleanup?.(); cleanup = undefined;
    resolve(Response.json({ date: selectedDate, events: [checklist] })); await settle();
    notify(); await settle(); expect(fetchMock).toHaveBeenCalledOnce(); expect(hooks.stop).toHaveBeenCalledOnce();
  });
});
