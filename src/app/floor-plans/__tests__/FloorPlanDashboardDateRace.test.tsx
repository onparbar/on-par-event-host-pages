import { readFileSync } from "node:fs";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AdminAssetOverlay } from "@/lib/admin-types";
import type { FloorPlanDayPayload, FloorPlanEvent } from "@/lib/floor-plans/types";
import type { EntertainmentReservation } from "@/lib/entertainment/types";

const hooks = vi.hoisted(() => ({
  stateIndex: 0, states: [] as unknown[], refIndex: 0, refs: [] as Array<{ current: unknown }>,
  callbackIndex: 0, callbacks: [] as Array<{ value: unknown; deps: readonly unknown[] }>,
  effectIndex: 0, deps: [] as Array<readonly unknown[]>, pending: [] as Array<{ index: number; effect: () => unknown }>, cleanups: [] as unknown[],
}));
const context = vi.hoisted(() => ({ clearEvent: vi.fn(), selectEvent: vi.fn(), requestedDate: null as string | null }));
const highlights = vi.hoisted(() => ({ dirty: false, canEdit: true, canSave: false, status: "idle", message: "Loaded", validation: "", save: vi.fn() }));
vi.mock("react", async (original) => ({ ...await original<typeof import("react")>(),
  useState: (initial: unknown) => {
    const index = hooks.stateIndex++;
    if (!(index in hooks.states)) hooks.states[index] = typeof initial === "function" ? initial() : initial;
    return [hooks.states[index], (next: unknown) => { hooks.states[index] = typeof next === "function" ? next(hooks.states[index]) : next; }];
  },
  useRef: (initial: unknown) => { const index = hooks.refIndex++; return hooks.refs[index] ??= { current: initial }; },
  useMemo: (factory: () => unknown) => factory(),
  useCallback: (value: unknown, deps: readonly unknown[]) => {
    const index = hooks.callbackIndex++, previous = hooks.callbacks[index];
    if (!previous || deps.some((value, offset) => value !== previous.deps[offset])) hooks.callbacks[index] = { value, deps };
    return hooks.callbacks[index].value;
  },
  useEffect: (effect: () => unknown, deps: readonly unknown[]) => {
    const index = hooks.effectIndex++;
    if (!hooks.deps[index] || deps.some((value, offset) => value !== hooks.deps[index][offset])) {
      hooks.deps[index] = deps;
      hooks.pending = hooks.pending.filter((item) => item.index !== index);
      hooks.pending.push({ index, effect });
    }
  },
}));
vi.mock("@/app/_components/PortalShell", () => ({ PortalShell: "portal-shell", PortalState: "portal-state", PortalStatusBadge: "portal-status-badge" }));
vi.mock("@/app/_components/EventContext", () => ({
  useEventContext: () => ({ ...context, ready: true, preferredEventId: null }), EventSelectionBridge: "event-selection-bridge",
}));
vi.mock("../FloorPlanDayHighlights", () => ({ default: "day-highlights" }));
vi.mock("../FloorPlanSpecialHighlightsEditor", () => ({
  default: "special-highlight-editor",
  useFloorPlanSpecialHighlights: (date: string) => ({ date, highlights: [{ id: date, kind: "highlight", text: `Note ${date}`, x: 10, y: 10, width: 10, height: 10, fill: "#7C3AED" }],
    ...highlights, selectedId: null, setSelectedId: vi.fn() }),
}));

import FloorPlanDashboard from "../FloorPlanDashboard";

const FIRST = "2026-12-05", SECOND = "2026-12-06", THIRD = "2026-12-07";
function payload(date: string): FloorPlanDayPayload {
  const event: FloorPlanEvent = { id: `event-${date}`, floorPlanId: `plan-${date}`, tripleseatEventId: `source-${date}`, name: `Party ${date}`, status: "DEFINITE", guestCount: 20,
    startAt: `${date}T17:00:00-05:00`, endAt: `${date}T19:00:00-05:00`, contractedAreaIds: ["vip-1"], unresolvedAreaNames: [], color: "#297025", beoLastModifiedAt: null,
    fullBuyout: false, source: { rooms: ["VIP 1"], food: [], entertainment: [], operationalNotes: [], reviewReasons: [] } };
  return { date, plan: { id: `plan-${date}`, eventDate: date, status: "Approved", version: Number(date.slice(-2)), ruleVersion: "test", lastTripleseatSyncAt: null,
    createdAt: `${date}T12:00:00Z`, updatedAt: `${date}T12:00:00Z`, approvedAt: null, approvedBy: null, events: [event], reservations: [] },
    entertainmentReservations: [], floorPlanConflicts: [], entertainmentConflicts: [], validation: [], revisions: [], persistence: "database", sourceMode: "live", warnings: [] };
}
type Props = { children?: unknown; className?: string; title?: string; highlights?: AdminAssetOverlay[]; "aria-label"?: string;
  value?: string; disabled?: boolean; onClick?: () => void; onChange?: (event: { target: { value: string } }) => void };
function elements(node: unknown): Array<ReactElement<Props>> {
  if (!node || typeof node !== "object") return [];
  if (Array.isArray(node)) return node.flatMap(elements);
  const element = node as ReactElement<Props>;
  return [element, ...elements(element.props?.children)];
}
function text(node: unknown): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(text).join(" ");
  return node && typeof node === "object" ? text((node as ReactElement<Props>).props?.children) : "";
}
function render() {
  hooks.stateIndex = 0; hooks.refIndex = 0; hooks.callbackIndex = 0; hooks.effectIndex = 0;
  return elements(FloorPlanDashboard({ initialDate: FIRST }));
}
function effects() {
  for (const item of hooks.pending.splice(0)) {
    const cleanup = hooks.cleanups[item.index];
    if (typeof cleanup === "function") cleanup();
    hooks.cleanups[item.index] = item.effect();
  }
}
function switchDate(date: string) {
  render().find((item) => item.type === "input" && item.props["aria-label"] === "Floor plan date")!.props.onChange!({ target: { value: date } });
  return render();
}
async function settle() { await new Promise<void>((resolve) => setImmediate(resolve)); return render(); }
function visibleDate(nodes: ReturnType<typeof render>) { return nodes.find((item) => item.type === "day-highlights")?.props.highlights?.[0].id ?? null; }
function defer() {
  let resolve!: (response: Response) => void, reject!: (error: Error) => void;
  const promise = new Promise<Response>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function windowListener(name: string) {
  return vi.mocked(window.addEventListener).mock.calls.find(([type]) => type === name)![1] as (event: Record<string, unknown>) => void;
}
function editColor() {
  render().find((item) => item.type === "input" && item.props["aria-label"] === `Event name and highlight color for Party ${FIRST}`)!
    .props.onChange!({ target: { value: "#445566" } });
  render(); effects();
}
function selectBowling() {
  const area = render().find((item) => item.type === "button" && item.props["aria-label"]?.startsWith("Bowling Lane 1,"))
    ?? render().find((item) => item.type === "button" && item.props["aria-label"]?.startsWith("Bowling Lane 1 assigned"));
  (area!.props.onClick as (event: { shiftKey: boolean; metaKey: boolean; ctrlKey: boolean }) => void)({ shiftKey: false, metaKey: false, ctrlKey: false });
  render(); effects();
}
function withBowling(date: string) {
  const value = payload(date), event = value.plan.events[0];
  value.entertainmentReservations = [{ id: "saved-bowling", active: true, resourceId: "bowling-1", resourceCategory: "bowling", resourceName: "Bowling Lane 1",
    localEventId: event.id, tripleseatEventId: event.tripleseatEventId, eventName: event.name, eventColor: event.color,
    operatingDate: date, startAt: event.startAt!, endAt: event.endAt!, source: "manual", notes: "", reviewIssues: [],
    contractedDurationMinutes: 120, colorSource: "manual", manualOverride: true } as EntertainmentReservation];
  return value;
}

beforeEach(() => {
  hooks.states = []; hooks.refs = []; hooks.callbacks = []; hooks.deps = []; hooks.pending = []; hooks.cleanups = [];
  context.requestedDate = null;
  vi.clearAllMocks(); vi.stubGlobal("window", { confirm: vi.fn(() => true), addEventListener: vi.fn(), removeEventListener: vi.fn(),
    location: { href: "https://eventhost.example/admin/floor-plans", origin: "https://eventhost.example" } });
  Object.assign(highlights, { dirty: false, canEdit: true, canSave: false, status: "idle", message: "Loaded", validation: "" });
});
afterEach(() => { for (const cleanup of hooks.cleanups) if (typeof cleanup === "function") cleanup(); vi.unstubAllGlobals(); });

describe("independent toolbar highlight save", () => {
  const button = (nodes: ReturnType<typeof render>, name: string) => nodes.find((item) => item.type === "button" && text(item.props.children) === name)!;

  it("enables Save highlights for a note-only draft without saving the floor plan", async () => {
    const fetch = vi.fn().mockResolvedValue(Response.json(payload(FIRST))); vi.stubGlobal("fetch", fetch);
    render(); effects(); await settle();
    Object.assign(highlights, { dirty: true, canSave: true, message: "Unsaved special event highlights." });
    const nodes = render();
    expect(button(nodes, "Save floor plan").props.disabled).toBe(true);
    expect(button(nodes, "Save highlights").props.disabled).toBe(false);
    expect(nodes.some((item) => item.type === "strong" && item.props.children === "Unsaved")).toBe(true);
    button(nodes, "Save highlights").props.onClick!();
    expect(highlights.save).toHaveBeenCalledOnce(); expect(fetch).toHaveBeenCalledOnce();
  });

  it.each(["loading", "saving", "conflict", "invalid", "failed load", "unchanged"])("does not enable highlight Save when %s", async (condition) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json(payload(FIRST)))); render(); effects(); await settle();
    Object.assign(highlights, { dirty: condition !== "unchanged", canEdit: condition === "invalid" || condition === "unchanged", canSave: false,
      status: condition === "failed load" ? "error" : condition, validation: condition === "invalid" ? "A highlight name is required." : "" });
    const nodes = render();
    expect(button(nodes, condition === "saving" ? "Saving highlights…" : "Save highlights").props.disabled).toBe(true);
    if (condition === "invalid") expect(text(nodes)).toContain("A highlight name is required.");
    expect(highlights.save).not.toHaveBeenCalled();
  });
});

describe("Admin floor-plan date request isolation", () => {
  it.each([false, true])("marks an unconfirmed saved layout with a visible warning even when fullBuyout is %s", async (fullBuyout) => {
    const saved = payload(FIRST);
    saved.plan.events[0].fullBuyout = fullBuyout;
    saved.plan.events[0].source.staffLayoutSourceUnconfirmed = true;
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json(saved))); render(); effects();
    const nodes = await settle();
    const badge = nodes.find((item) => item.type === "span" && item.props.className?.startsWith("floor-plan-source-status"))!;
    expect(text(badge.props.children)).toBe("Unconfirmed saved layout");
    expect(badge.props.className).toContain("is-unconfirmed");
    expect(badge.props.className).not.toContain("is-definite"); expect(badge.props.className).not.toContain("is-full-buyout");
    const css = readFileSync(new URL("../../globals.css", import.meta.url), "utf8");
    expect(css).toMatch(/\.floor-plan-event-card \.floor-plan-source-status\.is-unconfirmed\s*\{\s*display:\s*inline-flex/);
  });

  it("hides the old party and map immediately, before the next date's GET effect starts", async () => {
    const first = defer(), second = defer(), fetch = vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    vi.stubGlobal("fetch", fetch); render(); effects(); first.resolve(Response.json(payload(FIRST)));
    expect(visibleDate(await settle())).toBe(FIRST);
    const switching = switchDate(SECOND);
    expect(text(switching)).not.toContain(`Party ${FIRST}`); expect(visibleDate(switching)).toBeNull(); expect(fetch).toHaveBeenCalledOnce();
    effects(); second.resolve(Response.json(payload(SECOND)));
    const current = await settle(); expect(visibleDate(current)).toBe(SECOND); expect(text(current)).toContain(`Party ${SECOND}`); expect(text(current)).not.toContain(`Party ${FIRST}`);
  });

  it.each(["success", "failure"])("ignores an old %s even when it arrives before the new date's effect starts", async (result) => {
    const first = defer(), second = defer(), fetch = vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    vi.stubGlobal("fetch", fetch); render(); effects(); switchDate(SECOND);
    if (result === "success") first.resolve(Response.json(payload(FIRST))); else first.reject(new Error("Old request failed"));
    const switching = await settle(); expect(visibleDate(switching)).toBeNull(); expect(text(switching)).not.toContain(`Party ${FIRST}`);
    expect(text(switching)).toContain("Loading saved floor plan…"); expect(text(switching)).not.toContain("Version 5 loaded"); expect(text(switching)).not.toContain("Old request failed");
    effects(); second.resolve(Response.json(payload(SECOND))); expect(visibleDate(await settle())).toBe(SECOND);
  });

  it.each(["success", "failure"])("ignores a late old-date %s after the current day has loaded", async (result) => {
    const first = defer(), second = defer(), fetch = vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    vi.stubGlobal("fetch", fetch); render(); effects(); switchDate(SECOND); effects(); second.resolve(Response.json(payload(SECOND)));
    expect(visibleDate(await settle())).toBe(SECOND);
    if (result === "success") first.resolve(Response.json(payload(FIRST))); else first.reject(new Error("Old request failed"));
    const current = await settle(); expect(visibleDate(current)).toBe(SECOND); expect(text(current)).toContain("Version 6 loaded from Event Host.");
    expect(text(current)).not.toContain("Old request failed"); expect(text(current)).not.toContain("Needs attention");
  });

  it("keeps the latest of three rapid selections when GET replies arrive out of order", async () => {
    const first = defer(), second = defer(), third = defer();
    const fetch = vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise).mockReturnValueOnce(third.promise);
    vi.stubGlobal("fetch", fetch); render(); effects(); switchDate(SECOND); effects(); switchDate(THIRD); effects();
    third.resolve(Response.json(payload(THIRD))); expect(visibleDate(await settle())).toBe(THIRD);
    second.resolve(Response.json(payload(SECOND))); first.resolve(Response.json(payload(FIRST)));
    const current = await settle(); expect(visibleDate(current)).toBe(THIRD); expect(text(current)).toContain(`Party ${THIRD}`);
    expect(text(current)).not.toContain(`Party ${FIRST}`); expect(text(current)).not.toContain(`Party ${SECOND}`);
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([FIRST, SECOND, THIRD].map((date) => `/api/floor-plans?date=${date}`));
    expect(fetch.mock.calls.every(([, options]) => options.method === undefined)).toBe(true);
  });

  it.each(["payload", "plan"])("refuses a response whose %s date is not the requested date", async (mismatch) => {
    const wrong = payload(SECOND); if (mismatch === "payload") wrong.date = FIRST; else wrong.plan.eventDate = FIRST;
    const fetch = vi.fn().mockResolvedValueOnce(Response.json(payload(FIRST))).mockResolvedValueOnce(Response.json(wrong));
    vi.stubGlobal("fetch", fetch); render(); effects(); await settle(); switchDate(SECOND); effects();
    const current = await settle(); expect(visibleDate(current)).toBeNull(); expect(text(current)).not.toContain(`Party ${FIRST}`);
    expect(text(current)).toContain("The floor plan date could not be verified. Reload the selected date.");
    expect(current.some((item) => item.type === "portal-state" && item.props.title === "Floor plan unavailable")).toBe(true);
  });

  it.each(["save", "refresh"].flatMap((action) => ["success", "failure"].map((result) => ({ action, result }))))("ignores a late $action $result after the event context changes date", async ({ action, result }) => {
    const pending = defer();
    const fetch = vi.fn().mockResolvedValueOnce(Response.json(payload(FIRST))).mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce(Response.json(payload(SECOND)));
    vi.stubGlobal("fetch", fetch); render(); effects(); await settle();
    if (action === "save") {
      render().find((item) => item.type === "input" && item.props["aria-label"] === `Event name and highlight color for Party ${FIRST}`)!
        .props.onChange!({ target: { value: "#445566" } });
    }
    render().find((item) => item.type === "button" && text(item.props.children) === (action === "save" ? "Save floor plan" : "Sync Live from Tripleseat"))!.props.onClick!();
    await settle();
    context.requestedDate = SECOND; render(); effects(); render(); effects();
    expect(visibleDate(await settle())).toBe(SECOND);
    if (result === "success") {
      const old = payload(FIRST); old.plan.version = 99; pending.resolve(Response.json(old));
    } else pending.reject(new Error("Old action failed"));
    const nodes = await settle();
    expect(visibleDate(nodes)).toBe(SECOND);
    expect(text(nodes)).toContain("Version 6 loaded from Event Host.");
    expect(text(nodes)).not.toContain("Old action failed"); expect(text(nodes)).not.toContain("saved as version 99");
    expect(nodes.find((item) => item.type === "fieldset")!.props.disabled).toBe(false);
  });

  it.each(["payload", "plan"])("keeps the current plan when an action returns the wrong %s date", async (mismatch) => {
    const wrong = payload(SECOND); if (mismatch === "payload") wrong.date = FIRST; else wrong.plan.eventDate = FIRST;
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(Response.json(payload(FIRST))).mockResolvedValueOnce(Response.json(wrong)));
    render(); effects(); await settle();
    render().find((item) => item.type === "button" && text(item.props.children) === "Sync Live from Tripleseat")!.props.onClick!();
    const nodes = await settle();
    expect(visibleDate(nodes)).toBe(FIRST); expect(text(nodes)).toContain(`Party ${FIRST}`);
    expect(text(nodes)).toContain("The saved floor plan date could not be verified.");
  });
});

describe("Admin floor-plan unsaved navigation protection", () => {
  it("does not call a loading plan Saved and does not block unloading a clean saved plan", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json(payload(FIRST))));
    const loading = render(); effects();
    expect(loading.some((item) => item.type === "strong" && item.props.children === "Working")).toBe(true);
    await settle();
    const event = { preventDefault: vi.fn(), returnValue: undefined };
    windowListener("beforeunload")(event);
    expect(event.preventDefault).not.toHaveBeenCalled();
  });

  it.each(["floor-plan draft", "highlight draft", "floor-plan save", "highlight save"])("protects %s from page reload", async (condition) => {
    const pending = defer();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(Response.json(payload(FIRST))).mockReturnValueOnce(pending.promise));
    render(); effects(); await settle();
    if (condition.startsWith("floor-plan")) editColor();
    else Object.assign(highlights, { dirty: true, status: condition === "highlight save" ? "saving" : "idle" });
    if (condition === "floor-plan save") render().find((item) => item.type === "button" && text(item.props.children) === "Save floor plan")!.props.onClick!();
    render(); effects();
    const event = { preventDefault: vi.fn(), returnValue: undefined };
    windowListener("beforeunload")(event);
    expect(event.preventDefault).toHaveBeenCalledOnce(); expect(event.returnValue).toBe("");
  });

  it.each([false, true])("keeps the current draft when module navigation is declined and allows an explicit discard: %s", async (confirmed) => {
    const fetch = vi.fn().mockResolvedValue(Response.json(payload(FIRST))); vi.stubGlobal("fetch", fetch);
    render(); effects(); await settle(); editColor();
    vi.mocked(window.confirm).mockReturnValue(confirmed);
    const link = { href: "https://eventhost.example/kitchen", target: "", hasAttribute: () => false };
    class Target { closest() { return link; } }
    vi.stubGlobal("Element", Target);
    const click = { target: new Target(), button: 0, preventDefault: vi.fn(), stopPropagation: vi.fn() };
    windowListener("click")(click);
    expect(window.confirm).toHaveBeenCalledWith(expect.stringContaining("have not finished saving"));
    expect(click.preventDefault).toHaveBeenCalledTimes(confirmed ? 0 : 1);
    expect(click.stopPropagation).toHaveBeenCalledTimes(confirmed ? 0 : 1);
    const color = render().find((item) => item.type === "input" && item.props["aria-label"] === `Event name and highlight color for Party ${FIRST}`)!;
    expect(color.props.value).toBe("#445566"); expect(fetch).toHaveBeenCalledOnce();
    if (confirmed) {
      const unload = { preventDefault: vi.fn() }; windowListener("beforeunload")(unload);
      expect(unload.preventDefault).not.toHaveBeenCalled();
    }
  });

  it.each(["new tab", "download", "same page hash", "modified click", "already cancelled"])("does not interrupt %s when the draft stays on this page", async (mode) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json(payload(FIRST))));
    render(); effects(); await settle(); editColor();
    const link = { href: mode === "same page hash" ? `${window.location.href}#map` : "https://eventhost.example/kitchen",
      target: mode === "new tab" ? "_blank" : "", hasAttribute: () => mode === "download" };
    class Target { closest() { return link; } }
    vi.stubGlobal("Element", Target);
    const click = { target: new Target(), button: 0, metaKey: mode === "modified click", defaultPrevented: mode === "already cancelled",
      preventDefault: vi.fn(), stopPropagation: vi.fn() };
    windowListener("click")(click);
    expect(window.confirm).not.toHaveBeenCalled(); expect(click.preventDefault).not.toHaveBeenCalled();
  });
});

it("selects the four-top below WAT and saves only that table as a manual seating highlight", async () => {
  const fetch = vi.fn().mockResolvedValueOnce(Response.json(payload(FIRST)))
    .mockResolvedValueOnce(Response.json({ date: FIRST, reservations: [], conflicts: [] }))
    .mockResolvedValueOnce(Response.json(payload(FIRST)));
  vi.stubGlobal("fetch", fetch);
  render(); effects();
  const table = (await settle()).find((item) => item.props["aria-label"] === "Square Table Below WAT, unassigned")!;
  (table.props.onClick as (event: { shiftKey: boolean }) => void)({ shiftKey: false });
  render(); effects();
  render().find((item) => item.type === "button" && text(item.props.children).replace(/\s+/g, " ").trim() === `Add highlight for Party ${FIRST}`)!.props.onClick!();
  const nodes = await settle();
  expect(nodes.find((item) => item.props["aria-label"] === `Square Table Below WAT assigned to Party ${FIRST}`)?.props.className).toContain("is-assigned");
  nodes.find((item) => item.type === "button" && text(item.props.children) === "Save floor plan")!.props.onClick!();
  await settle();
  expect(JSON.parse(fetch.mock.calls.at(-1)![1].body).plan.reservations).toEqual([
    expect.objectContaining({ areaId: "map-wat-square", reservationType: "seating", source: "manual", lockedByUser: true }),
  ]);
});

describe("shared entertainment floor-plan response isolation", () => {
  it.each(["assign", "remove"].flatMap((action) => ["success", "failure"].map((result) => ({ action, result }))))(
    "ignores a late shared $action $result after a context date switch", async ({ action, result }) => {
      const pending = defer();
      const fetch = vi.fn().mockResolvedValueOnce(Response.json(action === "remove" ? withBowling(FIRST) : payload(FIRST)))
        .mockReturnValueOnce(pending.promise).mockResolvedValueOnce(Response.json(payload(SECOND)));
      vi.stubGlobal("fetch", fetch); render(); effects(); await settle(); selectBowling();
      render().find((item) => item.type === "button" && text(item.props.children).replace(/\s+/g, " ").trim() === (action === "remove" ? "Delete highlight" : `Add highlight for Party ${FIRST}`))!.props.onClick!();
      render();
      context.requestedDate = SECOND; render(); effects(); render(); effects();
      expect(visibleDate(await settle())).toBe(SECOND);
      if (result === "success") pending.resolve(Response.json({})); else pending.reject(new Error("Old shared operation failed"));
      const nodes = await settle();
      expect(visibleDate(nodes)).toBe(SECOND); expect(text(nodes)).toContain("Version 6 loaded from Event Host.");
      expect(text(nodes)).not.toContain("Old shared operation failed");
      expect(fetch.mock.calls.filter(([url]) => String(url).startsWith("/api/entertainment/schedule"))).toHaveLength(0);
      expect(nodes.find((item) => item.type === "fieldset")!.props.disabled).toBe(false);
    },
  );

  it.each(["success", "failure"])("ignores a late shared schedule %s after a context date switch", async (result) => {
    const pending = defer();
    const fetch = vi.fn().mockResolvedValueOnce(Response.json(payload(FIRST))).mockResolvedValueOnce(Response.json({}))
      .mockReturnValueOnce(pending.promise).mockResolvedValueOnce(Response.json(payload(SECOND)));
    vi.stubGlobal("fetch", fetch); render(); effects(); await settle(); selectBowling();
    render().find((item) => item.type === "button" && text(item.props.children).replace(/\s+/g, " ").trim() === `Add highlight for Party ${FIRST}`)!.props.onClick!();
    await settle();
    context.requestedDate = SECOND; render(); effects(); render(); effects();
    expect(visibleDate(await settle())).toBe(SECOND);
    if (result === "success") pending.resolve(Response.json({ date: FIRST, reservations: [], conflicts: [] }));
    else pending.reject(new Error("Old shared schedule failed"));
    const nodes = await settle();
    expect(visibleDate(nodes)).toBe(SECOND); expect(text(nodes)).toContain("Version 6 loaded from Event Host.");
    expect(text(nodes)).not.toContain("Old shared schedule failed");
  });

  it("keeps the selected plan when the shared schedule returns a different date", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(Response.json(payload(FIRST))).mockResolvedValueOnce(Response.json({}))
      .mockResolvedValueOnce(Response.json({ date: SECOND, reservations: [], conflicts: [] })));
    render(); effects(); await settle(); selectBowling();
    render().find((item) => item.type === "button" && text(item.props.children).replace(/\s+/g, " ").trim() === `Add highlight for Party ${FIRST}`)!.props.onClick!();
    const nodes = await settle();
    expect(visibleDate(nodes)).toBe(FIRST); expect(text(nodes)).toContain(`Party ${FIRST}`);
    expect(text(nodes)).toContain("The shared Entertainment Schedule date could not be verified. Your draft is retained.");
  });
});
