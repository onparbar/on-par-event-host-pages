import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import type { AdminAssetOverlay } from "@/lib/admin-types";
import type { DateAsset } from "@/lib/events";
import { floorPlanArchiveRefreshDelay } from "@/lib/floor-plans/lifecycle";

const hooks = vi.hoisted(() => ({ effects: [] as Array<() => void | (() => void)>, refresh: vi.fn(), stateIndex: 0, states: [] as unknown[] }));
const context = vi.hoisted(() => ({ ready: true, requestedDate: null as string | null, selectedEvent: null as { date: string } | null, requestedEventId: null as string | null }));
vi.mock("react", async (original) => ({ ...await original<typeof import("react")>(),
  useMemo: (read: () => unknown) => read(),
  useState: (initial: unknown) => {
    const index = hooks.stateIndex++;
    if (!(index in hooks.states)) hooks.states[index] = typeof initial === "function" ? initial() : initial;
    return [hooks.states[index], (next: unknown) => { hooks.states[index] = typeof next === "function" ? next(hooks.states[index]) : next; }];
  },
  useEffect: (effect: () => void | (() => void)) => { hooks.effects.push(effect); },
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: hooks.refresh }) }));
vi.mock("@/app/_components/EventContext", () => ({ useEventContext: () => context }));

import FloorPlansClient, { FloorPlanCard, FloorPlanDayNotesCard, PendingFloorPlanCard, PublishedFloorPlanCard, SelectedEventFloorPlan, type FloorPlanPublication } from "../FloorPlansClient";

type Element = ReactElement<{ children?: unknown; className?: string; open?: boolean; action?: string; method?: string; name?: string; max?: string; defaultValue?: string; publication?: FloorPlanPublication; asset?: DateAsset; plan?: FloorPlanPublication["plan"]; date?: string; payload?: FloorPlanPublication["payload"] }>;
function elements(node: unknown): Element[] {
  if (!node || typeof node !== "object") return [];
  if (Array.isArray(node)) return node.flatMap(elements);
  const element = node as Element;
  return [element, ...elements(element.props?.children)];
}
function publication(date: string, saved = true): FloorPlanPublication {
  const plan = { id: `plan-${date}`, eventDate: date, status: "Draft", events: [] };
  return { plan, payload: saved ? { plan } : null } as FloorPlanPublication;
}
const asset = (date: string): DateAsset => ({ date, label: date, image: `/floor-plans/${date}.png`, events: [`Party ${date}`] });
const note = { id: "note", kind: "highlight", text: "Trivia", x: 1, y: 1, width: 5, height: 5, fill: "#297025", opacity: 0.5 } as AdminAssetOverlay;
const props = {
  initialState: { archivedAssetKeys: [], overlaysByAsset: {} },
  plans: [asset("2026-12-01"), asset("2026-12-02")], specialPages: [], today: "2026-12-08",
  publications: [publication("2026-12-01"), publication("2026-12-03", false), publication("2026-12-08"), publication("2026-12-09", false)],
  highlightsByDate: { "2026-12-04": [note], "2026-12-10": [note] },
};
function render(override: Partial<typeof props> = {}) { hooks.stateIndex = 0; return elements(FloorPlansClient({ ...props, ...override })); }
function group(nodes: Element[], className: string) { return nodes.find((element) => element.type === "details" && element.props.className === className)!; }
function dates(node: unknown) {
  return elements(node).flatMap((element) => {
    if (element.type === PublishedFloorPlanCard) return [element.props.publication!.plan.eventDate];
    if (element.type === FloorPlanCard) return [element.props.asset!.date];
    if (element.type === FloorPlanDayNotesCard) return [element.props.date!];
    if (element.type === PendingFloorPlanCard) return [element.props.plan!.eventDate];
    return [];
  });
}
let cleanup: Array<void | (() => void)> = [];
beforeEach(() => { hooks.effects = []; hooks.states = []; hooks.refresh.mockClear(); Object.assign(context, { ready: true, requestedDate: null, selectedEvent: null, requestedEventId: null }); });
afterEach(() => { for (const effect of cleanup) if (effect) effect(); cleanup = []; vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("non-destructive floor-plan archive", () => {
  it("puts past saved, pending, static and notes-only dates into one collapsed archive without duplicating static/saved plans", () => {
    const before = structuredClone(props);
    const nodes = render();
    const archive = group(nodes, "floor-plan-archive"), month = group(nodes, "floor-plan-archive floor-plan-planning-month");
    expect(dates(archive)).toEqual(["2026-12-04", "2026-12-03", "2026-12-02", "2026-12-01"]);
    expect(dates(month)).toEqual(["2026-12-08", "2026-12-10", "2026-12-09"]);
    expect(archive.props.open).toBe(false);
    expect(props).toEqual(before);
    expect(dates(archive).filter((date) => date === "2026-12-01")).toHaveLength(1);
  });

  it("moves the previous date out of the month view when the Eastern date advances, including unfinished plans", () => {
    const nodes = render({ today: "2026-12-10" });
    expect(dates(group(nodes, "floor-plan-archive floor-plan-planning-month"))).toEqual(["2026-12-10"]);
    expect(dates(group(nodes, "floor-plan-archive"))).toContain("2026-12-08");
    expect(dates(group(nodes, "floor-plan-archive"))).toContain("2026-12-09");
  });

  it("keeps exact past date links in the archive and offers a bounded GET-only date picker for older saved plans", () => {
    context.requestedDate = "2026-12-01";
    const archive = group(render(), "floor-plan-archive");
    expect(archive.props.open).toBe(true);
    expect(dates(archive)).toContain("2026-12-01");
    const nodes = elements(archive);
    expect(nodes.find((node) => node.type === "form")!.props).toMatchObject({ action: "/floor-plans", method: "get" });
    expect(nodes.find((node) => node.type === "input")!.props).toMatchObject({ name: "date", max: "2026-12-07", defaultValue: "2026-12-01" });
    expect(group(render(), "floor-plan-archive floor-plan-planning-month").props.open).toBe(false);
  });

  it("retains exact past event workspace access rather than substituting a current-day plan", () => {
    context.requestedDate = "2026-12-01"; context.requestedEventId = "source-past";
    const selected = render().find((node) => node.type === SelectedEventFloorPlan)!;
    expect(selected.props.date).toBe("2026-12-01");
    expect(selected.props.payload?.plan.eventDate).toBe("2026-12-01");
  });

  it("keeps manually archived future images archived and does not duplicate pending image fallbacks", () => {
    const nodes = render({ initialState: { archivedAssetKeys: ["/floor-plans/2026-12-11.png"], overlaysByAsset: {} },
      plans: [...props.plans, asset("2026-12-11"), asset("2026-12-03")] });
    expect(dates(group(nodes, "floor-plan-archive"))).toContain("2026-12-11");
    expect(dates(group(nodes, "floor-plan-archive"))).toContain("2026-12-03");
    expect(dates(group(nodes, "floor-plan-archive")).filter((date) => date === "2026-12-03")).toHaveLength(1);
  });
});

describe("Eastern midnight floor-plan rollover", () => {
  it.each([
    ["2026-12-09T04:59:59.999Z", 1], ["2026-07-03T03:59:59.999Z", 1],
    ["2026-03-08T05:00:00.000Z", 23 * 60 * 60 * 1000], ["2026-11-01T04:00:00.000Z", 25 * 60 * 60 * 1000],
    ["2026-12-09T05:00:00.000Z", 24 * 60 * 60 * 1000],
  ])("uses local midnight rather than a fixed UTC schedule for %s", (now, expected) => {
    expect(floorPlanArchiveRefreshDelay(new Date(now))).toBe(expected);
  });

  function clock(visibilityState = "visible", onLine = true, now = "2026-12-09T04:59:59.999Z") {
    vi.useFakeTimers(); vi.setSystemTime(new Date(now));
    const page = Object.assign(new EventTarget(), { visibilityState });
    const browser = Object.assign(new EventTarget(), { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout });
    const connection = { onLine };
    const fetch = vi.fn(); vi.stubGlobal("fetch", fetch); vi.stubGlobal("document", page); vi.stubGlobal("window", browser); vi.stubGlobal("navigator", connection); vi.stubGlobal("BroadcastChannel", undefined);
    render(); cleanup = hooks.effects.map((effect) => effect());
    return { page, browser, connection, fetch };
  }

  it("catches a page that hydrates after midnight before any focus or timer event", () => {
    const { fetch } = clock("visible", true, "2026-12-09T05:00:00.000Z");
    expect(dates(group(render(), "floor-plan-archive"))).toContain("2026-12-08");
    expect(dates(group(render(), "floor-plan-archive floor-plan-planning-month"))).not.toContain("2026-12-08");
    expect(hooks.refresh).toHaveBeenCalledOnce();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("does not let an older server date reverse an already advanced local cutoff", () => {
    clock("visible", false, "2026-12-09T05:00:00.000Z");
    const firstNewEffect = hooks.effects.length;
    render({ today: "2026-12-07" });
    // The second effect synchronizes server date props; no clock/focus callback runs here.
    hooks.effects[firstNewEffect + 1]();
    expect(hooks.states[0]).toBe("2026-12-09");
    expect(dates(group(render({ today: "2026-12-07" }), "floor-plan-archive"))).toContain("2026-12-08");
  });

  it("refreshes at midnight without saving or syncing anything, and cleans up its timer/listeners", () => {
    const { browser, fetch } = clock();
    expect(hooks.refresh).not.toHaveBeenCalled(); vi.advanceTimersByTime(1);
    expect(hooks.refresh).toHaveBeenCalledOnce(); expect(fetch).not.toHaveBeenCalled();
    const rolled = render();
    expect(dates(group(rolled, "floor-plan-archive floor-plan-planning-month"))).not.toContain("2026-12-08");
    expect(dates(group(rolled, "floor-plan-archive"))).toContain("2026-12-08");
    for (const effect of cleanup) if (effect) effect(); cleanup = [];
    expect(vi.getTimerCount()).toBe(0); browser.dispatchEvent(new Event("focus"));
    expect(hooks.refresh).toHaveBeenCalledOnce();
  });

  it("reads newer Admin saves on same-day focus, visibility and reconnect without triggering a source sync", () => {
    const { page, browser, connection, fetch } = clock();
    expect(hooks.refresh).not.toHaveBeenCalled();
    browser.dispatchEvent(new Event("focus"));
    expect(hooks.refresh).toHaveBeenCalledOnce();
    page.visibilityState = "hidden"; page.dispatchEvent(new Event("visibilitychange"));
    expect(hooks.refresh).toHaveBeenCalledOnce();
    page.visibilityState = "visible"; page.dispatchEvent(new Event("visibilitychange"));
    expect(hooks.refresh).toHaveBeenCalledTimes(2);
    connection.onLine = false; browser.dispatchEvent(new Event("focus"));
    expect(hooks.refresh).toHaveBeenCalledTimes(2);
    connection.onLine = true; browser.dispatchEvent(new Event("online"));
    expect(hooks.refresh).toHaveBeenCalledTimes(3);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("catches up a hidden or sleeping tablet when it becomes visible or focused", () => {
    const { page, browser, fetch } = clock("hidden");
    vi.advanceTimersByTime(1); expect(hooks.refresh).not.toHaveBeenCalled();
    page.visibilityState = "visible"; page.dispatchEvent(new Event("visibilitychange"));
    expect(hooks.refresh).toHaveBeenCalledOnce(); browser.dispatchEvent(new Event("focus"));
    expect(hooks.refresh).toHaveBeenCalledTimes(2); expect(fetch).not.toHaveBeenCalled();
  });

  it("reclassifies loaded plans even offline, then refreshes the server when connectivity returns", () => {
    const { browser, connection, fetch } = clock("visible", false);
    vi.advanceTimersByTime(1);
    expect(hooks.refresh).not.toHaveBeenCalled();
    expect(dates(group(render(), "floor-plan-archive"))).toContain("2026-12-08");
    connection.onLine = true; browser.dispatchEvent(new Event("online"));
    expect(hooks.refresh).toHaveBeenCalledOnce(); expect(fetch).not.toHaveBeenCalled();
  });
});
