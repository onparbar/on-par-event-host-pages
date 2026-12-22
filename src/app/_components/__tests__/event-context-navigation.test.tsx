import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EVENT_CONTEXT_STORAGE_KEY, persistedEventContext } from "@/lib/operations/event-context";
import { STAFF_CONTEXT_STORAGE_KEY } from "@/lib/operations/staff-workspace";

const hooks = vi.hoisted(() => ({ index: 0, refIndex: 0, states: [] as unknown[], refs: [] as Array<{ current: unknown }>,
  effects: [] as Array<() => void>, pathname: "/", query: "", push: vi.fn(), replace: vi.fn() }));
vi.mock("react", async (original) => ({ ...await original<typeof import("react")>(),
  useState: (initial: unknown) => {
    const index = hooks.index++;
    if (!(index in hooks.states)) hooks.states[index] = initial;
    return [hooks.states[index], (next: unknown) => { hooks.states[index] = typeof next === "function" ? next(hooks.states[index]) : next; }];
  },
  useRef: (initial: unknown) => hooks.refs[hooks.refIndex++] ??= { current: initial },
  useEffect: (effect: () => void) => { hooks.effects.push(effect); },
  useMemo: (value: () => unknown) => value(),
  useCallback: (value: unknown) => value,
}));
vi.mock("next/navigation", () => ({ usePathname: () => hooks.pathname, useSearchParams: () => new URLSearchParams(hooks.query),
  useRouter: () => ({ push: hooks.push, replace: hooks.replace }) }));
import { EventContextProvider } from "../EventContext";

const event = { eventId: "source:party-501", eventName: "Synthetic assigned event", date: "2026-12-10", area: "VIP 1" };
let values: Map<string, string>;
let storage: { getItem: ReturnType<typeof vi.fn>; setItem: ReturnType<typeof vi.fn>; removeItem: ReturnType<typeof vi.fn> };
function provider() {
  hooks.index = 0; hooks.refIndex = 0;
  return (EventContextProvider({ children: null }) as ReactElement<{ value: {
    selectedEvent: typeof event | null; ready: boolean;
    openStaffEvent: (value: typeof event) => void; switchEvent: () => void; eventHref: (path: string) => string;
  } }>).props.value;
}
beforeEach(() => {
  hooks.index = 0; hooks.refIndex = 0; hooks.states = []; hooks.refs = []; hooks.effects = [];
  hooks.pathname = "/"; hooks.query = ""; hooks.push.mockReset(); hooks.replace.mockReset();
  values = new Map([[STAFF_CONTEXT_STORAGE_KEY, JSON.stringify({ version: 1, staffName: "Carlos" })]]);
  storage = { getItem: vi.fn((key: string) => values.get(key) ?? null), setItem: vi.fn((key: string, value: string) => values.set(key, value)),
    removeItem: vi.fn((key: string) => values.delete(key)) };
  vi.stubGlobal("sessionStorage", storage);
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Navigation must not write operational state."); }));
});
afterEach(() => { expect(fetch).not.toHaveBeenCalled(); vi.unstubAllGlobals(); });

describe("event navigation without personal-name preference", () => {
  it("ignores and retires a remembered personal name while preserving event preference", () => {
    values.set(EVENT_CONTEXT_STORAGE_KEY, persistedEventContext(event));
    provider(); hooks.effects.shift()!();
    const context = provider();
    expect(context.ready).toBe(true); expect(context.selectedEvent).toEqual(event);
    expect(context).not.toHaveProperty("staffName"); expect(context).not.toHaveProperty("setStaffName");
    expect(storage.getItem).toHaveBeenCalledExactlyOnceWith(EVENT_CONTEXT_STORAGE_KEY);
    expect(storage.removeItem).toHaveBeenCalledWith(STAFF_CONTEXT_STORAGE_KEY);
    expect(values.has(STAFF_CONTEXT_STORAGE_KEY)).toBe(false);
  });

  it("opens the exact event overview without a staff argument or operational writes", () => {
    provider().openStaffEvent(event);
    expect(hooks.push).toHaveBeenCalledExactlyOnceWith("/checklists?view=overview&date=2026-12-10&eventId=source%3Aparty-501");
    expect(JSON.parse(values.get(EVENT_CONTEXT_STORAGE_KEY)!)).toEqual({ version: 1, event });
    expect(provider()).not.toHaveProperty("staffName");
  });

  it("rejects invalid event identity and preserves switch-event navigation for a valid selection", () => {
    provider().openStaffEvent({ ...event, eventId: "unsafe/event" });
    expect(hooks.push).not.toHaveBeenCalled();
    provider().openStaffEvent(event);
    hooks.push.mockClear();
    provider().switchEvent();
    expect(hooks.push).toHaveBeenCalledExactlyOnceWith("/?date=2026-12-10");
    expect(values.has(EVENT_CONTEXT_STORAGE_KEY)).toBe(false);
    expect(provider().selectedEvent).toBeNull();
  });

  it("continues direct navigation when browser storage is unavailable", () => {
    storage.getItem.mockImplementation(() => { throw new Error("Blocked storage"); });
    storage.setItem.mockImplementation(() => { throw new Error("Blocked storage"); });
    provider(); hooks.effects.shift()!();
    provider().openStaffEvent(event);
    expect(hooks.push).toHaveBeenCalledWith("/checklists?view=overview&date=2026-12-10&eventId=source%3Aparty-501");
    expect(provider()).not.toHaveProperty("staffName");
  });
});
