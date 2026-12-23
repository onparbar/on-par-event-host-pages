import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { emptyAdminState, type AdminAssetOverlay } from "@/lib/admin-types";

const hooks = vi.hoisted(() => ({
  stateIndex: 0, states: [] as unknown[], refIndex: 0, refs: [] as Array<{ current: unknown }>,
  effectIndex: 0, deps: [] as Array<readonly unknown[]>, pending: [] as Array<{ index: number; effect: () => unknown }>, cleanups: [] as unknown[],
}));
vi.mock("react", async (original) => ({ ...await original<typeof import("react")>(),
  useState: (initial: unknown) => {
    const index = hooks.stateIndex++;
    if (!(index in hooks.states)) hooks.states[index] = typeof initial === "function" ? initial() : initial;
    return [hooks.states[index], (next: unknown) => { hooks.states[index] = typeof next === "function" ? next(hooks.states[index]) : next; }];
  },
  useRef: (initial: unknown) => { const index = hooks.refIndex++; return hooks.refs[index] ??= { current: initial }; },
  useCallback: (callback: unknown) => callback,
  useEffect: (effect: () => unknown, deps: readonly unknown[]) => {
    const index = hooks.effectIndex++;
    if (!hooks.deps[index] || deps.some((value, offset) => value !== hooks.deps[index][offset])) {
      hooks.deps[index] = deps;
      hooks.pending = hooks.pending.filter((item) => item.index !== index);
      hooks.pending.push({ index, effect });
    }
  },
}));
vi.mock("next/link", () => ({ default: "test-link" }));
vi.mock("@/app/_components/PortalShell", () => ({ PortalShell: "portal-shell", PortalPageHeader: "portal-header", PortalStatusBadge: "portal-status-badge" }));
vi.mock("@/app/_components/EditableAssetSection", () => ({ default: "editable-asset" }));
vi.mock("../AdminFloorPlanAssets", () => ({ default: "admin-floor-plan-assets" }));
vi.mock("../WorkspaceSettings", () => ({ default: "workspace-settings" }));

import AdminClient from "../AdminClient";

const initialState = { ...emptyAdminState(), overlaysByAsset: { "/floor-plan.png": [] } };
const props = { archivedItineraries: [], checklistEventSummaries: [], entertainmentSchedules: [], floorPlans: [], initialState,
  initialUpdatedAt: "2026-12-03T12:00:00Z", localPreview: false,
  operations: { generatedAt: "2026-12-03T12:00:00Z", windowStart: "2026-12-03", windowEnd: "2026-12-10", warnings: [], completeness: [], conflicts: [] },
  records: [], today: "2026-12-03" };
type Props = { children?: unknown; aside?: unknown; className?: string; beforeNavigate?: () => boolean; onLock?: () => void;
  onClick?: () => void; onClickCapture?: (event: unknown) => void; onOverlaysChange?: (key: string, overlays: AdminAssetOverlay[]) => void; overlaysByAsset?: Record<string, AdminAssetOverlay[]> };
function elements(node: unknown): Array<ReactElement<Props>> {
  if (!node || typeof node !== "object") return [];
  if (Array.isArray(node)) return node.flatMap(elements);
  const element = node as ReactElement<Props>;
  return [element, ...elements(element.props?.children), ...elements(element.props?.aside)];
}
function text(node: unknown): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(text).join(" ");
  return node && typeof node === "object" ? text((node as ReactElement<Props>).props?.children) : "";
}
function render() {
  hooks.stateIndex = 0; hooks.refIndex = 0; hooks.effectIndex = 0;
  return elements(AdminClient(props));
}
function effects() {
  for (const item of hooks.pending.splice(0)) {
    const cleanup = hooks.cleanups[item.index];
    if (typeof cleanup === "function") cleanup();
    hooks.cleanups[item.index] = item.effect();
  }
}
async function settle() { await new Promise<void>((resolve) => setImmediate(resolve)); return render(); }
function defer() {
  let resolve!: (response: Response) => void;
  const promise = new Promise<Response>((yes) => { resolve = yes; });
  return { promise, resolve };
}
function edit(name: string) {
  let nodes = render();
  if (!nodes.some((item) => item.type === "admin-floor-plan-assets")) {
    const shell = navigation(nodes) as Props & { navigation: ReactElement<{ onSelect: (tab: string) => void }> };
    shell.navigation.props.onSelect("assets");
    nodes = render();
  }
  const overlay: AdminAssetOverlay = { id: "note", kind: "highlight", x: 10, y: 10, width: 10, height: 10,
    fill: "#297025", opacity: 0.5, text: name, textColor: "#000000", fontSize: 18 };
  nodes.find((item) => item.type === "admin-floor-plan-assets")!.props.onOverlaysChange!("/floor-plan.png", [overlay]);
  render(); effects();
}
function navigation(nodes = render()) { return nodes.find((item) => item.type === "portal-shell")!.props; }
const handlers = new Map<string, (event: unknown) => void>();

beforeEach(() => {
  hooks.states = []; hooks.refs = []; hooks.deps = []; hooks.pending = []; hooks.cleanups = []; handlers.clear();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  vi.stubGlobal("window", { setTimeout, clearTimeout, confirm: vi.fn(() => false), location: { reload: vi.fn() },
    addEventListener: vi.fn((name, handler) => handlers.set(name, handler)), removeEventListener: vi.fn((name) => handlers.delete(name)) });
  render(); effects();
});
afterEach(() => {
  for (const cleanup of hooks.cleanups) if (typeof cleanup === "function") cleanup();
  vi.useRealTimers(); vi.unstubAllGlobals();
});

describe("Admin autosave draft protection", () => {
  it("clears the pending status if a draft is restored before its debounce starts", async () => {
    const fetch = vi.fn(); vi.stubGlobal("fetch", fetch); edit("Bingo");
    render().find((item) => item.type === "admin-floor-plan-assets")!.props.onOverlaysChange!("/floor-plan.png", []);
    render(); effects(); vi.advanceTimersByTime(500); const nodes = await settle();
    expect(fetch).not.toHaveBeenCalled();
    expect(nodes.some((item) => item.type === "portal-status-badge" && text(item.props.children) === "saving")).toBe(false);
    expect(navigation(nodes).beforeNavigate!()).toBe(true);
  });

  it("warns before portal navigation, content links, reload and logout while a save is still debounced", async () => {
    const fetch = vi.fn(); vi.stubGlobal("fetch", fetch); edit("Bingo");
    expect(navigation().beforeNavigate!()).toBe(false);
    const preventDefault = vi.fn();
    render().find((item) => item.props.className === "admin-dashboard-content")!.props.onClickCapture!({ button: 0,
      target: { closest: () => ({ getAttribute: () => null, hasAttribute: () => false }) }, preventDefault });
    expect(preventDefault).toHaveBeenCalledOnce();
    const beforeUnload = { preventDefault: vi.fn(), returnValue: undefined };
    handlers.get("beforeunload")!(beforeUnload);
    expect(beforeUnload.preventDefault).toHaveBeenCalledOnce(); expect(beforeUnload.returnValue).toBe("");
    navigation().onLock!(); await settle();
    expect(fetch).not.toHaveBeenCalled(); expect(window.location.reload).not.toHaveBeenCalled();
    expect(window.confirm).toHaveBeenCalledWith(expect.stringContaining("not finished saving"));
  });

  it("does not report an older queued success as saved while a newer draft is pending", async () => {
    const first = defer(), second = defer(), fetch = vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    vi.stubGlobal("fetch", fetch); edit("Bingo"); vi.advanceTimersByTime(500); await settle();
    edit("Trivia"); first.resolve(Response.json({ record: { updatedAt: "2026-12-03T12:01:00Z" } }));
    let nodes = await settle();
    expect(nodes.some((item) => item.type === "portal-status-badge" && text(item.props.children) === "saved")).toBe(false);
    expect(navigation(nodes).beforeNavigate!()).toBe(false);
    vi.advanceTimersByTime(500); await settle();
    expect(JSON.parse(fetch.mock.calls[1][1].body)).toMatchObject({ expectedUpdatedAt: "2026-12-03T12:01:00Z",
      state: { overlaysByAsset: { "/floor-plan.png": [{ text: "Trivia" }] } } });
    second.resolve(Response.json({ record: { updatedAt: "2026-12-03T12:02:00Z" } })); nodes = await settle();
    expect(nodes.some((item) => item.type === "portal-status-badge" && text(item.props.children) === "saved")).toBe(true);
    vi.mocked(window.confirm).mockClear(); expect(navigation(nodes).beforeNavigate!()).toBe(true); expect(window.confirm).not.toHaveBeenCalled();
    const unload = { preventDefault: vi.fn() }; handlers.get("beforeunload")!(unload); expect(unload.preventDefault).not.toHaveBeenCalled();
  });

  it("retains an unsaved draft and navigation warning when the checked save conflicts", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ error: "Newer Admin state exists." }, { status: 409 })));
    edit("Retain this draft"); vi.advanceTimersByTime(500); const nodes = await settle();
    expect(text(nodes)).toContain("Newer Admin state exists.");
    expect(nodes.find((item) => item.type === "admin-floor-plan-assets")!.props.overlaysByAsset!["/floor-plan.png"][0].text).toBe("Retain this draft");
    expect(navigation(nodes).beforeNavigate!()).toBe(false);
  });
});
