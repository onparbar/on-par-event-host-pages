import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import type { ChecklistEvent } from "@/lib/checklist-events";
import type { ChecklistRecord, EventChecklistState } from "@/lib/checklist-model";
import { defaultChecklistState } from "@/lib/checklist-model";
import { CHECKLIST_BWA_ORIGIN_KEY } from "@/lib/operations/checklist-bwa";
import AddOnQuickOrder, { type QuickOrderInput } from "../AddOnQuickOrder";
import ChecklistsClient from "../ChecklistsClient";

const hooks = vi.hoisted(() => ({
  stateIndex: 0, refIndex: 0, states: [] as any[], refs: [] as { current: any }[],
  effects: [] as (() => unknown)[], timers: [] as (() => Promise<void>)[],
  staffName: "Brooke", preferredEventId: null as string | null,
  workspacePayload: null as null | { event: { id: number; date: string; source_event_id?: string }; assignedStaffNames?: string[] },
}));
vi.mock("react", async (original) => ({ ...await original<typeof import("react")>(),
  useMemo: (read: () => unknown) => read(),
  useEffect: (effect: () => unknown) => { hooks.effects.push(effect); },
  useEffectEvent: (action: unknown) => action,
  useRef: (current: unknown) => {
    const index = hooks.refIndex++;
    if (!hooks.refs[index]) hooks.refs[index] = { current };
    return hooks.refs[index];
  },
  useState: (initial: unknown) => {
    const index = hooks.stateIndex++;
    if (!Object.hasOwn(hooks.states, index)) {
      hooks.states[index] = typeof initial === "function" ? initial() : initial;
    }
    return [hooks.states[index], (next: unknown) => { hooks.states[index] = typeof next === "function" ? next(hooks.states[index]) : next; }];
  },
}));
vi.mock("@/app/_components/EventContext", () => ({ EventSelectionBridge: () => null,
  useEventContext: () => ({ preferredEventId: hooks.preferredEventId, ready: true, selectEvent: vi.fn(), clearEvent: vi.fn(), staffName: hooks.staffName }) }));
vi.mock("@/app/_components/PortalShell", () => ({ PortalPageHeader: () => null, PortalShell: () => null, PortalStatusBadge: () => null }));
vi.mock("@/app/_components/EventWorkspace", () => ({ EventWorkspaceRequests: () => null, useEventWorkspace: () => ({ payload: hooks.workspacePayload }) }));

const event: ChecklistEvent = { id: 77, name: "Redacted event", date: "2026-11-03", dateLabel: "Tuesday, November 3", day: "Tuesday", time: "5:00 PM - 8:00 PM",
  rooms: ["VIP 1"], guest_count: 20, color: "#18332F", food: ["1 × Wing Platter"], drink_options: [], entertainment: [], verification_status: "Verified",
  source_updated_at: "2026-11-03T14:00:00Z", poc: "" };
const otherEvent: ChecklistEvent = { ...event, id: 88, source_event_id: "vip-redacted-booking", name: "Other redacted VIP" };
const events = [event, otherEvent];
let initialRecords: ChecklistRecord[] | null;
const foodOrder: QuickOrderInput = { category: "food", key: "wings", quantity: "3", panSize: "1/2", notes: "Sauce on side", selectedRateKey: "sun-thu", manualPrice: "" };

function initialRecord(event: ChecklistEvent): ChecklistRecord {
  const state = defaultChecklistState(event.date);
  state.bwa = "Saved BWA"; state.poc = "Saved POC";
  state.extrasAdded = "Existing staff notes";
  state.remainingDrinkCardBalance = "Existing balance note";
  state.tasks["shift-lead-checkout"] = true;
  state.taskEvidence!["shift-lead-checkout"] = { employeeName: "Earlier Staff", completedAt: "2026-11-03T14:00:00Z" };
  state.food.wings.quantity = "2";
  state.entertainment["mini-golf"].quantity = "5";
  return { ...state, eventId: event.id, eventName: event.name, eventDate: event.date, poc: "Saved POC",
    status: "draft", updatedAt: "2026-11-03T15:00:00Z", submittedAt: null };
}

function findElement(node: unknown, match: (element: ReactElement<any>) => boolean): ReactElement<any> | null {
  if (!node || typeof node !== "object") return null;
  if (Array.isArray(node)) { for (const child of node) { const found = findElement(child, match); if (found) return found; } return null; }
  const element = node as ReactElement<any>;
  if (match(element)) return element;
  return findElement(element.props?.children, match);
}
function treeText(node: unknown): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(treeText).join(" ");
  return node && typeof node === "object" ? treeText((node as ReactElement<any>).props?.children) : "";
}
function render(workspace: "addons" | "checklist" | "overview" = "addons", staffingPrefills?: Record<string, string[]>) {
  hooks.stateIndex = 0; hooks.refIndex = 0; hooks.effects = [];
  return ChecklistsClient({ activeEventIds: [77, 88], events, initialRecords, workspace, staffingPrefills })!;
}
function quickOrder() { return findElement(render(), (element) => element.type === AddOnQuickOrder)!; }
function submit(order = foodOrder) { return quickOrder().props.onSubmit(order) as Promise<string>; }
function currentState(id = 77) { return hooks.states[1][id] as EventChecklistState; }
function savedResponse(body: Record<string, any>, kitchenSync: Record<string, unknown> | undefined = { status: "live" }, revision = "2026-11-03T15:01:00Z") {
  const record: ChecklistRecord = { ...body.checklist, eventId: body.eventId, eventName: body.eventId === 77 ? event.name : otherEvent.name,
    eventDate: body.eventDate, poc: body.checklist.poc ?? "", status: "draft", updatedAt: revision, submittedAt: null };
  return Response.json({ record, ...(kitchenSync ? { kitchenSync } : {}) });
}
function acceptFetch() {
  let revision = 0;
  const fetch = vi.fn(async (_path: string, request: RequestInit) => savedResponse(JSON.parse(request.body as string), { status: "live" }, `2026-11-03T15:0${++revision}:00Z`));
  vi.stubGlobal("fetch", fetch); return fetch;
}

beforeEach(() => {
  hooks.states = []; hooks.refs = []; hooks.timers = []; hooks.effects = [];
  hooks.stateIndex = 0; hooks.refIndex = 0; hooks.staffName = "Brooke"; hooks.preferredEventId = null;
  hooks.workspacePayload = null;
  initialRecords = events.map(initialRecord);
  vi.stubGlobal("window", { dispatchEvent: vi.fn(), location: { reload: vi.fn() }, setTimeout: vi.fn((callback) => { hooks.timers.push(callback); return hooks.timers.length; }), clearTimeout: vi.fn() });
});
afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); });

describe("overview and checklist", () => {
  it("marks exactly the proposed task with the assigned team and blocks switching until saved", () => {
    const fetch = acceptFetch();
    hooks.preferredEventId = "77";
    initialRecords = [];
    const staffing = { "77": ["Host A", "Host B"] };
    const tree = render("overview", staffing);
    expect(treeText(tree)).toContain("Confirm 2 copies");
    expect(treeText(tree)).not.toContain(otherEvent.name);
    expect(findElement(tree, (node) => node.type === AddOnQuickOrder)).toBeNull();
    const go = findElement(tree, (node) => node.props?.href === `/checklists?date=${event.date}&eventId=77`)!;
    expect(go.props.prefetch).toBe(false);
    const button = findElement(tree, (node) => node.type === "button" && treeText(node).includes("Mark done"))!;
    expect(button.props.disabled).toBe(false);
    button.props.onClick();
    const after = currentState();
    expect(Object.keys(after.tasks).filter((key) => after.tasks[key])).toEqual(["tripleseat-contract-printed"]);
    expect(after.taskEvidence?.["tripleseat-contract-printed"].employeeName).toBe("Host A, Host B");
    expect(after.food).toEqual(defaultChecklistState(event.date).food);
    const edited = render("overview", staffing);
    expect(treeText(edited)).toContain("Place one copy");
    expect(findElement(edited, (node) => node.type === "button" && treeText(node).includes("Mark done"))!.props.disabled).toBe(true);
    const preventDefault = vi.fn();
    findElement(edited, (node) => node.props?.href === `/checklists?date=${event.date}&eventId=77`)!.props.onNavigate({ preventDefault });
    expect(preventDefault).toHaveBeenCalledOnce();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("keeps sign-off locked when no team or BWA is available", () => {
    initialRecords = [];
    const tree = render("overview");
    expect(treeText(tree)).toContain("Assign staff");
    expect(findElement(tree, (node) => node.type === "button" && treeText(node).includes("Mark done"))!.props.disabled).toBe(true);
    expect(currentState().taskEvidence).toEqual({});
  });

  it("opens the next phase by default, then lets staff inspect another without changing checkmarks", () => {
    const fetch = acceptFetch();
    const section = (key: string) => findElement(render("checklist"), (node) => node.props?.["aria-controls"] === `phase-${key}`)!;
    expect(section("morning-of-event").props["aria-expanded"]).toBe(true);
    const closing = section("end-of-event");
    expect(closing.props["aria-expanded"]).toBe(false);
    closing.props.onClick();
    expect(section("morning-of-event").props["aria-expanded"]).toBe(false);
    expect(section("end-of-event").props["aria-expanded"]).toBe(true);
    expect(currentState().tasks).toEqual(initialRecords![0].tasks);
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("simplified add-on explicit submission", () => {
  it("lets a saved manual BWA explicitly resume automatic team updates without changing prior sign-offs", () => {
    const before = structuredClone(initialRecords![0]);
    const fetch = acceptFetch();
    hooks.workspacePayload = { event: { id: event.id, date: event.date }, assignedStaffNames: ["Assigned A"] };
    let tree = render("checklist");
    const automatic = findElement(tree, (element) => element.type === "button" && treeText(element) === "Use assigned staff automatically")!;
    expect(automatic.props.disabled).toBe(false);
    automatic.props.onClick();
    expect(currentState().bwa).toBe("Assigned A");
    hooks.workspacePayload = { event: { id: event.id, date: event.date }, assignedStaffNames: ["Assigned B"] };
    tree = render("checklist");
    expect(findElement(tree, (element) => element.props?.label === "BWA")!.props.value).toBe("Assigned B");
    expect(currentState().taskEvidence!["shift-lead-checkout"]).toEqual(before.taskEvidence!["shift-lead-checkout"]);
    expect(fetch).not.toHaveBeenCalled();
  });
  it("updates an automatically saved A team to B and then empty without another save or rewriting earlier evidence", async () => {
    initialRecords = [{ ...initialRecord(event), bwa: "" }];
    const before = structuredClone(initialRecords[0]);
    const fetch = acceptFetch();
    const tree = render("addons", { "77": ["Assigned A"] });
    await findElement(tree, (element) => element.type === AddOnQuickOrder)!.props.onSubmit(foodOrder);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(currentState().bwa).toBe("Assigned A");
    expect(currentState().taskEvidence![CHECKLIST_BWA_ORIGIN_KEY].bwaOrigin).toEqual({ version: 1, mode: "automatic", value: "Assigned A" });
    hooks.workspacePayload = { event: { id: 77, date: event.date }, assignedStaffNames: ["Assigned B", "Assigned C"] };
    const updated = render("checklist", { "77": ["Assigned A"] });
    expect(findElement(updated, (element) => element.props?.label === "BWA")!.props.value).toBe("Assigned B, Assigned C");
    hooks.workspacePayload = { event: { id: 77, date: event.date }, assignedStaffNames: [] };
    const removed = render("checklist", { "77": ["Assigned A"] });
    expect(findElement(removed, (element) => element.props?.label === "BWA")!.props.value).toBe("");
    const task = findElement(removed, (element) => element.type === "label" && treeText(element).includes("Confirm 2 copies of the contract"))!;
    expect(task.props.children[0].props.disabled).toBe(true);
    expect(currentState().taskEvidence!["shift-lead-checkout"]).toEqual(before.taskEvidence!["shift-lead-checkout"]);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(initialRecords[0]).toEqual(before);
  });

  it.each(["Manual override", ""])("keeps an explicitly typed BWA override across assignment changes, including blank: %j", (value) => {
    initialRecords = [];
    const fetch = acceptFetch();
    const tree = render("checklist", { "77": ["Assigned A"] });
    findElement(tree, (element) => element.props?.label === "BWA")!.props.onChange(value);
    hooks.workspacePayload = { event: { id: 77, date: event.date }, assignedStaffNames: ["Assigned B"] };
    const updated = render("checklist", { "77": ["Assigned A"] });
    expect(findElement(updated, (element) => element.props?.label === "BWA")!.props.value).toBe(value);
    expect(currentState().taskEvidence![CHECKLIST_BWA_ORIGIN_KEY].bwaOrigin).toEqual({ version: 1, mode: "manual", value });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("attributes new tasks to the full event team, ignoring stale personal preference while preserving manual BWA and earlier evidence", () => {
    hooks.staffName = "Unrelated remembered person";
    const before = structuredClone(initialRecords![0]);
    const fetch = acceptFetch();
    const tree = render("checklist", { "77": ["Assigned Alex", "Assigned Jordan"] });
    const task = findElement(tree, (element) => element.type === "label" && treeText(element).includes("Confirm 2 copies of the contract"))!;
    const checkbox = task.props.children[0];
    expect(checkbox.props.disabled).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
    checkbox.props.onChange({ target: { checked: true } });
    expect(currentState().taskEvidence!["tripleseat-contract-printed"].employeeName).toBe("Assigned Alex, Assigned Jordan");
    expect(currentState().taskEvidence!["shift-lead-checkout"]).toEqual(before.taskEvidence!["shift-lead-checkout"]);
    expect(currentState().bwa).toBe("Saved BWA");
    expect(initialRecords![0]).toEqual(before);
  });

  it("uses exact matching live workspace assignments, including an empty team, without reviving older prop or personal names", () => {
    initialRecords = [{ ...initialRecord(event), bwa: "" }];
    hooks.staffName = "Old personal name";
    const prefills = { "77": ["Old assigned team"] };
    hooks.workspacePayload = { event: { id: 77, date: event.date }, assignedStaffNames: ["Current Alex", "Current Jordan"] };
    let tree = render("checklist", prefills);
    expect(findElement(tree, (element) => element.props?.label === "BWA")!.props.value).toBe("Current Alex, Current Jordan");
    expect(currentState().bwa).toBe("");
    hooks.workspacePayload = { event: { id: 77, date: event.date }, assignedStaffNames: [] };
    tree = render("checklist", prefills);
    expect(findElement(tree, (element) => element.props?.label === "BWA")!.props.value).toBe("");
    const task = findElement(tree, (element) => element.type === "label" && treeText(element).includes("Confirm 2 copies of the contract"))!;
    expect(task.props.children[0].props.disabled).toBe(true);
    expect(currentState().taskEvidence!["tripleseat-contract-printed"]).toBeUndefined();
    hooks.workspacePayload = { event: { id: 88, date: event.date }, assignedStaffNames: ["Different event team"] };
    tree = render("checklist", prefills);
    expect(findElement(tree, (element) => element.props?.label === "BWA")!.props.value).toBe("Old assigned team");
  });

  it("keeps an unassigned event open with a blank actor and never modifies submitted history", () => {
    initialRecords = [{ ...initialRecord(event), bwa: "" }];
    hooks.staffName = "Old personal name";
    const fetch = acceptFetch();
    let tree = render("checklist");
    expect(findElement(tree, (element) => element.props?.label === "BWA")!.props.value).toBe("");
    const task = findElement(tree, (element) => element.type === "label" && treeText(element).includes("Confirm 2 copies of the contract"))!;
    expect(task.props.children[0].props.disabled).toBe(true);
    const submitted = { ...initialRecords[0], status: "submitted" as const, submittedAt: "2026-11-03T15:00:00Z" };
    initialRecords = [submitted]; hooks.states = []; hooks.refs = [];
    tree = render("checklist", { "77": ["Current assigned team"] });
    expect(currentState().bwa).toBe("");
    expect(currentState().taskEvidence).toEqual(submitted.taskEvidence);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("prefills the complete assigned team in memory without saving or inventing task completion", () => {
    initialRecords = [];
    hooks.staffName = "";
    const fetch = acceptFetch();
    const prefills = { "77": ["Assigned Alex", "Assigned Jordan"] };
    const tree = render("checklist", prefills);
    const field = findElement(tree, (element) => element.props?.label === "BWA")!;
    expect(field.props).toMatchObject({ value: "Assigned Alex, Assigned Jordan", placeholder: "Type employee name" });
    expect(currentState().bwa).toBe("");
    expect(currentState().taskEvidence).toEqual({});
    expect(hooks.states[6]).toEqual([]);
    expect(treeText(tree)).toContain("Current assigned staff:");
    expect(fetch).not.toHaveBeenCalled();
    field.props.onChange("Assigned Jordan");
    expect(currentState().bwa).toBe("Assigned Jordan");
    const edited = render("checklist", prefills);
    const accepted = findElement(edited, (element) => element.props?.label === "BWA")!;
    expect(accepted.props.value).toBe("Assigned Jordan");
    accepted.props.onChange("");
    expect(findElement(render("checklist", prefills), (element) => element.props?.label === "BWA")!.props).toMatchObject({
      value: "", placeholder: "Type employee name",
    });
  });

  it.each(["Saved BWA", ""])("preserves a saved BWA while only prefilling a blank draft in memory: %j", (bwa) => {
    initialRecords = [{ ...initialRecord(event), bwa }];
    const tree = render("checklist", { "77": ["Assigned Alex"] });
    expect(findElement(tree, (element) => element.props?.label === "BWA")!.props).toMatchObject({
      value: bwa || "Assigned Alex", placeholder: "Type employee name",
    });
    expect(initialRecords![0].bwa).toBe(bwa);
    expect(currentState().taskEvidence!["shift-lead-checkout"].employeeName).toBe("Earlier Staff");
  });

  it("uses saved server data immediately without fetching all checklist records again", () => {
    const fetch = acceptFetch();
    const tree = render();
    expect(findElement(tree, (element) => element.type === AddOnQuickOrder)?.props.disabled).toBe(false);
    expect(currentState().food.wings.quantity).toBe("2");
    expect(hooks.states[2][77].updatedAt).toBe("2026-11-03T15:00:00Z");
    hooks.effects[2]();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("keeps a newer cross-tab record when a slower read or navigation snapshot arrives", async () => {
    const initial = initialRecord(event);
    const newest = { ...initial, bwa: "Newer staff", updatedAt: "2026-11-03T15:02:00Z" };
    const older = { ...initial, bwa: "Older staff", updatedAt: "2026-11-03T15:01:00Z" };
    const fetch = vi.fn().mockResolvedValue(Response.json({ records: [older] }));
    vi.stubGlobal("fetch", fetch);
    vi.stubGlobal("document", { visibilityState: "visible" });
    const listeners = new Map<string, (event?: Event) => Promise<void> | void>();
    Object.assign(window, { addEventListener: (name: string, listener: (event?: Event) => Promise<void> | void) => listeners.set(name, listener), setInterval: vi.fn() });

    render();
    hooks.effects[0]();
    hooks.effects.at(-1)!();
    const pending = listeners.get("focus")!();
    listeners.get("event-host:workspace-updated")!({ detail: { record: newest } } as CustomEvent);
    await pending;
    expect(fetch).toHaveBeenCalledExactlyOnceWith("/api/checklists?eventId=77", { cache: "no-store" });
    expect(currentState().bwa).toBe("Newer staff");

    initialRecords = [older];
    render();
    hooks.effects[2]();
    expect(currentState().bwa).toBe("Newer staff");
    expect(hooks.states[2][77].updatedAt).toBe(newest.updatedAt);
  });

  it("retains a local draft and blocks a tab switch while its autosave is pending", () => {
    const tree = render("checklist");
    expect(tree.props.beforeNavigate()).toBe(true);
    findElement(tree, (element) => element.props?.label === "BWA")!.props.onChange("Unsaved BWA");
    initialRecords = [{ ...initialRecord(event), bwa: "Different saved BWA", updatedAt: "2026-11-03T15:02:00Z" }];
    expect(render("checklist").props.beforeNavigate()).toBe(false);
    hooks.effects[2]();
    expect(currentState().bwa).toBe("Unsaved BWA");
    expect(treeText(render("checklist"))).toContain("Please wait for your checklist draft to save before switching tabs.");
  });

  it("asks before leaving a dirty draft that cannot currently save", () => {
    const tree = render("checklist");
    findElement(tree, (element) => element.props?.label === "BWA")!.props.onChange("Unsaved BWA");
    const confirm = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true);
    Object.assign(window, { confirm });
    initialRecords = null;
    const guard = render("checklist").props.beforeNavigate;
    expect(guard()).toBe(false);
    expect(guard()).toBe(true);
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(currentState().bwa).toBe("Unsaved BWA");
  });

  it("sends the exact new keypad quantity, selected key, source and saved revision in one PUT", async () => {
    const fetch = acceptFetch(); render();
    const before = structuredClone(currentState());
    expect(await submit()).toBe("accepted");
    expect(fetch).toHaveBeenCalledOnce();
    const [path, request] = fetch.mock.calls[0];
    expect(path).toBe("/api/checklists"); expect(request.method).toBe("PUT");
    const body = JSON.parse(request.body as string);
    expect(body).toMatchObject({ eventId: 77, sourceEventId: "77", eventDate: event.date, expectedUpdatedAt: "2026-11-03T15:00:00Z",
      syncFoodAddOns: true, syncFoodAddOnKeys: ["wings"], sourceType: "EVENT_HOST_ADDON", requesterName: "Saved BWA",
      checklist: { food: { wings: { quantity: "3", panSize: "1/2", notes: "Sauce on side" } } } });
    expect(body.checklist).toMatchObject({ bwa: before.bwa, poc: before.poc, extrasAdded: before.extrasAdded, remainingDrinkCardBalance: before.remainingDrinkCardBalance,
      tasks: before.tasks, taskEvidence: before.taskEvidence, entertainment: before.entertainment });
    expect(body.checklist.food["dessert-platter"]).toEqual(before.food["dessert-platter"]);
    expect(currentState().food.wings.quantity).toBe("3");
  });

  it("sends a single refill as REFILL and uses saved BWA when session staff is blank", async () => {
    hooks.staffName = ""; const fetch = acceptFetch();
    expect(await submit({ ...foodOrder, category: "refills", key: "appetizer-refill-tater-kegs", quantity: "10", panSize: "" })).toBe("accepted");
    expect(JSON.parse(fetch.mock.calls[0][1].body as string)).toMatchObject({ sourceType: "REFILL", syncFoodAddOnKeys: ["appetizer-refill-tater-kegs"], requesterName: "Saved BWA",
      checklist: { food: { "appetizer-refill-tater-kegs": { quantity: "10" } } } });
  });

  it("does not save merely by rendering/selecting the interface and removes redundant contract/closeout panels", () => {
    const fetch = acceptFetch(); const tree = render();
    expect(fetch).not.toHaveBeenCalled(); expect(findElement(tree, (element) => element.type === AddOnQuickOrder)).not.toBeNull();
    expect(findElement(tree, (element) => element.type === "section" && element.props.className === "event-header-card")).toBeNull();
    expect(findElement(tree, (element) => element.type === "button" && /Submit Event Record|Submit Final Checklist|Save add-on draft/.test(String(element.props.children)))).toBeNull();
    expect(findElement(tree, (element) => element.type === "strong" && element.props.children === "Contracted entertainment")).toBeNull();
  });

  it("guards a second click synchronously while the first request is still running", async () => {
    let resolve!: (value: Response) => void;
    const fetch = vi.fn((_path: string, _request: RequestInit) => new Promise<Response>((done) => { resolve = done; })); vi.stubGlobal("fetch", fetch);
    const handler = quickOrder().props.onSubmit;
    const first = handler(foodOrder); expect(await handler(foodOrder)).toBe("error");
    expect(fetch).toHaveBeenCalledOnce();
    resolve(savedResponse(JSON.parse(fetch.mock.calls[0][1].body as string))); expect(await first).toBe("accepted");
  });

  it("allows a deliberate same-quantity order after acceptance using the newly saved revision", async () => {
    const fetch = acceptFetch(); expect(await submit()).toBe("accepted"); expect(await submit()).toBe("accepted");
    expect(fetch).toHaveBeenCalledTimes(2);
    const first = JSON.parse(fetch.mock.calls[0][1].body as string); const second = JSON.parse(fetch.mock.calls[1][1].body as string);
    expect(second.expectedUpdatedAt).toBe("2026-11-03T15:01:00Z");
    expect(second.checklist.food.wings.quantity).toBe(first.checklist.food.wings.quantity);
    expect(second.syncFoodAddOnKeys).toEqual(["wings"]);
  });

  it("polls pending acceptance with read-only GET and never resends", async () => {
    const fetch = vi.fn(async (path: string, request?: RequestInit) => request?.method === "PUT"
      ? savedResponse(JSON.parse(request.body as string), { status: "pending", eventId: "kitchen-77", requestIds: ["request-1"] })
      : Response.json({ status: "live", deliveries: [] })); vi.stubGlobal("fetch", fetch);
    expect(await submit()).toBe("pending");
    expect(quickOrder().props.isItemLocked("wings")).toBe(true);
    expect(await submit()).toBe("error"); expect(fetch).toHaveBeenCalledOnce();
    render(); hooks.effects[1](); expect(hooks.timers).toHaveLength(1); await hooks.timers[0]();
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls[1][0]).toBe("/api/kitchen/events/kitchen-77/food-delivery?requestIds=request-1");
    expect(fetch.mock.calls[1][1]).toEqual({ cache: "no-store" });
    expect(quickOrder().props.isItemLocked("wings")).toBe(false);
  });

  it("keeps a lost-response order locked, without resetting saved quantities or retrying", async () => {
    const fetch = vi.fn().mockRejectedValue(new Error("Lost response")); vi.stubGlobal("fetch", fetch); render();
    const before = structuredClone(currentState());
    expect(await submit()).toBe("uncertain"); expect(quickOrder().props.isItemLocked("wings")).toBe(true);
    expect(await submit()).toBe("error"); expect(fetch).toHaveBeenCalledOnce(); expect(currentState()).toEqual(before);
  });

  it("retains and blocks a stale draft on 409 rather than overwriting or retrying", async () => {
    const fetch = vi.fn().mockResolvedValue(Response.json({ error: "A newer record exists" }, { status: 409 })); vi.stubGlobal("fetch", fetch); render();
    const before = structuredClone(currentState());
    expect(await submit()).toBe("error"); expect(await submit()).toBe("error");
    expect(fetch).toHaveBeenCalledOnce(); expect(currentState()).toEqual(before); expect(quickOrder().props.disabled).toBe(true);
  });

  it.each([{ eventId: 999 }, { eventDate: "2026-11-04" }, { status: "submitted" }, { updatedAt: null }])("rejects an unverified success response: %o", async (changed) => {
    const fetch = vi.fn(async (_path: string, request: RequestInit) => {
      const response = await savedResponse(JSON.parse(request.body as string)).json(); return Response.json({ ...response, record: { ...response.record, ...changed } });
    }); vi.stubGlobal("fetch", fetch); render(); const before = structuredClone(currentState());
    expect(await submit()).toBe("uncertain"); expect(currentState()).toEqual(before); expect(quickOrder().props.isItemLocked("wings")).toBe(true);
  });

  it("increments entertainment record totals without dispatching food or creating reservations", async () => {
    const fetch = acceptFetch();
    const order: QuickOrderInput = { ...foodOrder, category: "entertainment", key: "mini-golf", quantity: "20", panSize: "", notes: "" };
    expect(await submit(order)).toBe("accepted");
    const body = JSON.parse(fetch.mock.calls[0][1].body as string);
    expect(body.checklist.entertainment["mini-golf"].quantity).toBe("25"); expect(body.syncFoodAddOns).toBe(false);
    expect(body).not.toHaveProperty("syncFoodAddOnKeys"); expect(body).not.toHaveProperty("sourceType");
    expect(currentState().food.wings.quantity).toBe("2"); expect(fetch).toHaveBeenCalledOnce();
  });

  it("keeps fractional-hour entertainment quantities exact", async () => {
    const fetch = acceptFetch();
    expect(await submit({ ...foodOrder, category: "entertainment", key: "bowling", quantity: "1.5", notes: "", panSize: "" })).toBe("accepted");
    expect(JSON.parse(fetch.mock.calls[0][1].body as string).checklist.entertainment.bowling.quantity).toBe("1.5");
  });

  it("does not reprice saved drink cards when a new submission requests a different price", async () => {
    const fetch = acceptFetch(); render();
    currentState().entertainment["prepaid-drink-cards"] = { quantity: "5", manualPrice: "20", selectedRateKey: "" };
    const order: QuickOrderInput = { ...foodOrder, category: "entertainment", key: "prepaid-drink-cards", quantity: "5", manualPrice: "10", panSize: "", notes: "", selectedRateKey: "" };
    expect(await submit(order)).toBe("error"); expect(fetch).not.toHaveBeenCalled();
    expect(currentState().entertainment["prepaid-drink-cards"]).toEqual({ quantity: "5", manualPrice: "20", selectedRateKey: "" });
    expect(quickOrder().props.errorMessage).toMatch(/price|rate/i);
  });

  it("adds more drink cards at the saved price without changing the previous charges", async () => {
    const fetch = acceptFetch(); render();
    currentState().entertainment["prepaid-drink-cards"] = { quantity: "5", manualPrice: "20", selectedRateKey: "" };
    expect(await submit({ ...foodOrder, category: "entertainment", key: "prepaid-drink-cards", quantity: "5", manualPrice: "20", panSize: "", notes: "", selectedRateKey: "" })).toBe("accepted");
    const body = JSON.parse(fetch.mock.calls[0][1].body as string);
    expect(body.checklist.entertainment["prepaid-drink-cards"]).toEqual({ quantity: "10", manualPrice: "20", selectedRateKey: "" });
    expect(body.syncFoodAddOns).toBe(false); expect(body).not.toHaveProperty("syncFoodAddOnKeys");
    expect(quickOrder().props.existingEntertainment["prepaid-drink-cards"]).toEqual({ quantity: "10", manualPrice: "20", selectedRateKey: "" });
  });

  it.each([
    ["0.5", "0.25", "0.75"],
    ["0.1", "0.2", "0.3"],
  ])("preserves exact purchased hours when adding %s + %s", async (previous, added, total) => {
    const fetch = acceptFetch(); render();
    currentState().entertainment.bowling.quantity = previous;
    expect(await submit({ ...foodOrder, category: "entertainment", key: "bowling", quantity: added, notes: "", panSize: "" })).toBe("accepted");
    expect(JSON.parse(fetch.mock.calls[0][1].body as string).checklist.entertainment.bowling.quantity).toBe(total);
  });

  it("shows an actionable saved-record load error instead of leaving silently disabled controls", () => {
    const fetch = acceptFetch(); initialRecords = null;
    const tree = render(); expect(quickOrder().props.disabled).toBe(true); expect(fetch).not.toHaveBeenCalled();
    const alert = findElement(tree, (element) => element.props?.role === "alert" && /load|unavailable/i.test(treeText(element)));
    expect(alert).not.toBeNull();
    const reload = findElement(alert, (element) => element.type === "button" && /reload|try again/i.test(treeText(element)))!;
    expect(reload).not.toBeNull(); reload.props.onClick(); expect(window.location.reload).toHaveBeenCalledOnce();
  });

  it("remounts keypad scope for the selected party and preserves its exact VIP source identity", async () => {
    const fetch = acceptFetch(); const first = quickOrder(); expect(first.key).toBe("77:2026-11-03");
    const button = findElement(render(), (element) => element.type === "button" && findElement(element.props.children, (child) => child.type === "span" && child.props.children === otherEvent.name) !== null)!;
    button.props.onClick(); const selected = quickOrder(); expect(selected.key).toBe("88:2026-11-03");
    expect(await selected.props.onSubmit(foodOrder)).toBe("accepted");
    expect(JSON.parse(fetch.mock.calls[0][1].body as string)).toMatchObject({ eventId: 88, sourceEventId: "vip-redacted-booking", eventDate: event.date });
    expect(currentState(77).food.wings.quantity).toBe("2");
  });

  it.each(["", "0", "-1", "1.5", "11", "NaN", "9007199254740992"])("never sends an invalid platter quantity %s", async (quantity) => {
    const fetch = acceptFetch(); expect(await submit({ ...foodOrder, quantity })).toBe("error"); expect(fetch).not.toHaveBeenCalled();
  });

  it("does not send when saved records are unavailable or after submission", async () => {
    const fetch = acceptFetch(); const records = initialRecords; initialRecords = null;
    expect(await submit()).toBe("error"); initialRecords = records;
    render(); hooks.effects[2]();
    const handler = quickOrder().props.onSubmit; hooks.states[2][77].status = "submitted";
    // An old dialog callback must respect current submitted metadata as well as the visible lock.
    expect(await handler(foodOrder)).toBe("error");
    expect(fetch).not.toHaveBeenCalled();
  });
});
