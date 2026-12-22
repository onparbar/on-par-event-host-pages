"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { useEventContext } from "./EventContext";
import { workspaceAssignedStaff, workspaceReminders, type WorkspaceAction, type WorkspacePayload } from "@/lib/operations/workspace";
import { workspaceTimeline, workspaceTimelinePosition } from "@/lib/operations/workspace-timeline";
import { eventFoodDeliveryState, type EventFoodDelivery } from "@/lib/gotab/delivery";
import { formatEntertainmentIntervalHours } from "@/lib/entertainment/duration";
import { ENTERTAINMENT_UPDATE_CHANNEL } from "@/lib/entertainment/live-updates";
import { subscribeStaffingUpdates } from "@/lib/staffing/live-updates";
import { isStaffWorkspaceRoute } from "@/lib/operations/staff-workspace";

type WorkspaceContextValue = {
  payload: WorkspacePayload | null;
  now: Date;
  state: "loading" | "saved" | "saving" | "error";
  error: string;
  refresh: () => void;
  act: (action: Omit<WorkspaceAction, "expectedUpdatedAt" | "expectedSourceFingerprint" | "employeeName">) => Promise<void>;
};
const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);
export function workspaceClock(value: string | null, includeDate = false) {
  if (!value || !Number.isFinite(Date.parse(value))) return "Time needs review";
  return new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", ...(includeDate ? { month: "short", day: "numeric" } as const : {}), hour: "numeric", minute: "2-digit" }).format(new Date(value));
}

export function EventWorkspaceProvider({ children }: { children: ReactNode }) {
  const { selectedEvent, requestedEventId, ready } = useEventContext();
  const pathname = usePathname();
  const scope = ready && selectedEvent && isStaffWorkspaceRoute(pathname) && (pathname !== "/floor-plans" || requestedEventId) ? `${selectedEvent.eventId}|${selectedEvent.date}` : null;
  const scopeRef = useRef(scope);
  scopeRef.current = scope;
  const visitRef = useRef({ scope });
  if (visitRef.current.scope !== scope) visitRef.current = { scope };
  const visit = visitRef.current;
  const [snapshot, setSnapshot] = useState<{ scope: string; payload: WorkspacePayload } | null>(null);
  const [state, setState] = useState<WorkspaceContextValue["state"]>("loading");
  const [error, setError] = useState("");
  const [now, setNow] = useState(() => new Date());
  const actionInFlight = useRef<{ visit: typeof visit } | null>(null);
  const refreshInFlight = useRef<{ scope: string; controller: AbortController } | null>(null);
  const requestSequence = useRef(0);
  const pendingStaffingRefresh = useRef<typeof visit | null>(null);
  const payload = snapshot?.scope === scope ? snapshot.payload : null;
  const actor = workspaceAssignedStaff(payload);
  const endpoint = scope && selectedEvent ? `/api/events/${encodeURIComponent(selectedEvent.eventId)}/workspace?date=${encodeURIComponent(selectedEvent.date)}` : null;

  const refresh = useCallback(async (): Promise<void> => {
    if (!endpoint || !scope || visitRef.current !== visit || actionInFlight.current?.visit === visit || !navigator.onLine || document.visibilityState !== "visible" || refreshInFlight.current?.scope === scope) return;
    if (pendingStaffingRefresh.current === visit) pendingStaffingRefresh.current = null;
    refreshInFlight.current?.controller.abort();
    const controller = new AbortController();
    refreshInFlight.current = { scope, controller };
    const sequence = ++requestSequence.current;
    try {
      const response = await fetch(endpoint, { cache: "no-store", signal: controller.signal });
      const body = await response.json();
      if (controller.signal.aborted || visitRef.current !== visit || scopeRef.current !== scope || sequence !== requestSequence.current) return;
      if (!response.ok) throw new Error(body.error || "Unable to load saved event progress.");
      setSnapshot({ scope, payload: body }); setState("saved"); setError((current) => current.startsWith("Another staff") ? current : "");
    } catch (cause) {
      if (!controller.signal.aborted && visitRef.current === visit && scopeRef.current === scope && sequence === requestSequence.current) { setError(cause instanceof Error ? cause.message : "Event progress is unavailable."); setState("error"); }
    } finally {
      if (refreshInFlight.current?.controller === controller) {
        refreshInFlight.current = null;
        if (visitRef.current === visit && pendingStaffingRefresh.current === visit) void refresh();
      }
    }
  }, [endpoint, scope, visit]);

  useEffect(() => {
    setState("loading"); setError("");
    if (!scope) return;
    void refresh();
    const onRefresh = () => { if (document.visibilityState === "visible") void refresh(); };
    const timer = window.setInterval(onRefresh, 15_000);
    const clock = window.setInterval(() => setNow(new Date()), 1_000);
    const onChecklist = () => void refresh();
    const stopStaffingUpdates = subscribeStaffingUpdates(({ eventId, date }) => {
      if (`${eventId}|${date}` === scope && visitRef.current === visit) {
        pendingStaffingRefresh.current = visit;
        void refresh();
      }
    });
    const entertainment = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel(ENTERTAINMENT_UPDATE_CHANNEL);
    entertainment?.addEventListener("message", onChecklist);
    window.addEventListener("event-host:checklist-updated", onChecklist);
    window.addEventListener("focus", onRefresh); window.addEventListener("online", onRefresh);
    document.addEventListener("visibilitychange", onRefresh);
    return () => {
      stopStaffingUpdates();
      if (pendingStaffingRefresh.current === visit) pendingStaffingRefresh.current = null;
      if (refreshInFlight.current?.scope === scope) { refreshInFlight.current.controller.abort(); refreshInFlight.current = null; }
      entertainment?.close(); window.clearInterval(timer); window.clearInterval(clock); window.removeEventListener("event-host:checklist-updated", onChecklist); window.removeEventListener("focus", onRefresh); window.removeEventListener("online", onRefresh); document.removeEventListener("visibilitychange", onRefresh);
    };
  }, [refresh, scope]);

  const act = useCallback(async (action: Omit<WorkspaceAction, "expectedUpdatedAt" | "expectedSourceFingerprint" | "employeeName">) => {
    if (!endpoint || !scope || !payload || visitRef.current !== visit || actionInFlight.current?.visit === visit) return;
    if (!actor) { setError("Assign staff to this event before recording an action."); return; }
    const pendingAction = { visit };
    actionInFlight.current = pendingAction; ++requestSequence.current;
    refreshInFlight.current?.controller.abort(); refreshInFlight.current = null;
    setState("saving"); setError("");
    try {
      const response = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...action, employeeName: actor, expectedUpdatedAt: payload.record?.updatedAt ?? null, expectedSourceFingerprint: payload.sourceFingerprint }) });
      const body = await response.json();
      if (visitRef.current !== visit || actionInFlight.current !== pendingAction) return;
      if (!response.ok) throw new Error(response.status === 409 ? "Another staff member saved an update. Progress has been refreshed; check it and try your action again." : body.error || "Unable to save this action.");
      setSnapshot({ scope, payload: body }); setState("saved");
      window.dispatchEvent(new CustomEvent("event-host:workspace-updated", { detail: { eventId: body.event.id, record: body.record } }));
    } catch (cause) {
      if (visitRef.current === visit && actionInFlight.current === pendingAction) { setState("error"); setError(cause instanceof Error ? cause.message : "Unable to save this action."); }
    } finally {
      if (actionInFlight.current === pendingAction) {
        actionInFlight.current = null;
        if (visitRef.current === visit && pendingStaffingRefresh.current === visit) void refresh();
      }
    }
  }, [endpoint, scope, payload, actor, visit, refresh]);

  // Reload stale revisions without silently replaying a staff action.
  useEffect(() => { if (state === "error" && error.startsWith("Another staff")) void refresh(); }, [state, error, refresh]);
  return <WorkspaceContext.Provider value={{ payload, now, state, error, refresh: () => void refresh(), act }}>{children}</WorkspaceContext.Provider>;
}

export function useEventWorkspace() { return useContext(WorkspaceContext); }

export function EventWorkspaceReminders() {
  const workspace = useEventWorkspace();
  const [sound, setSound] = useState(false);
  const audio = useRef<AudioContext | null>(null);
  const sounded = useRef(new Set<string>());
  const due = workspace?.payload ? workspaceReminders(workspace.payload, workspace.now).filter((item) => item.state !== "upcoming") : [];
  const dueKey = due.filter((item) => !item.acknowledged).map((item) => `${workspace?.payload?.event.id}:${item.id}`).join("|");
  useEffect(() => {
    if (!sound || !audio.current || !dueKey || sounded.current.has(dueKey)) return;
    sounded.current.add(dueKey);
    const oscillator = audio.current.createOscillator(); const gain = audio.current.createGain();
    oscillator.frequency.value = 660; gain.gain.value = 0.06; oscillator.connect(gain); gain.connect(audio.current.destination);
    oscillator.start(); oscillator.stop(audio.current.currentTime + 0.18);
  }, [sound, dueKey]);
  if (!workspace?.payload) return workspace?.error ? <p role="alert">{workspace.error} <button onClick={workspace.refresh} type="button">Retry progress</button></p> : null;
  const { payload, state, error } = workspace;
  const disabled = state === "saving" || !workspaceAssignedStaff(payload) || payload.record?.status === "submitted";
  return <section className="event-workspace-reminders" aria-label="Event reminders">
    {state === "saving" && <span role="status">Saving reminder…</span>}
    <details className="staff-reminder-settings">
    <summary>{due.length ? `${due.length} event reminder${due.length === 1 ? "" : "s"}` : "Event reminders"}</summary>
    <button type="button" aria-pressed={sound} onClick={() => { if (!sound) { audio.current ??= new AudioContext(); void audio.current.resume(); } setSound(!sound); }}>{sound ? "Mute sound" : "Enable sound"}</button>
    <small>In-app alerts while this event is open. All times Eastern.</small>
    {!due.length && <p>No reminders due.</p>}
    </details>
    {error ? <p role="alert">{error} <button onClick={workspace.refresh} type="button">Refresh</button></p> : null}
    {due.map((reminder) => {
      const activity = payload.activities.find((item) => item.id === reminder.activityId);
      const evidence = payload.record?.taskEvidence?.[reminder.id];
      const duration = activity && !activity.untimed && activity.startAt && activity.endAt ? formatEntertainmentIntervalHours(activity.startAt, activity.endAt) : "";
      return <article className="workspace-reminder" data-attention={!reminder.acknowledged} key={reminder.id}>
        <strong>{reminder.stage === "food" ? `Food Reminder — ${payload.event.name}` : `${activity?.label} — ${reminder.stage === "before" ? "starts soon" : "due now"}`}</strong>
        <p>{reminder.stage === "food" ? `This party starts at ${workspaceClock(payload.eventStartAt)}. Please get the food out and ready for the event.` : `${payload.event.name} · ${activity?.resourceNames.join(", ") || payload.event.rooms.join(", ")} · starts ${workspaceClock(activity?.startAt ?? null, true)}`}</p>
        {duration ? <p>Duration: {duration}</p> : null}
        <small>{reminder.acknowledged ? `Acknowledged by ${evidence?.employeeName ?? "staff"} at ${workspaceClock(evidence?.completedAt ?? null, true)}. The task is still open.` : `Due ${workspaceClock(reminder.dueAt, true)}`}</small>
        <div className="workspace-action-row">
          {!reminder.acknowledged ? <button disabled={disabled} onClick={() => void workspace.act({ action: "ACK_REMINDER", reminderId: reminder.id })} type="button">Acknowledge</button> : null}
          <button disabled={disabled} onClick={() => void workspace.act(reminder.stage === "food" ? { action: "FOOD_OUT" } : { action: "START_ACTIVITY", activityId: reminder.activityId! })} type="button">{reminder.stage === "food" ? "Food Is Out" : "Mark Started"}</button>
        </div>
      </article>;
    })}
  </section>;
}

export function EventWorkspaceTimeline() {
  const workspace = useEventWorkspace();
  const entries = useMemo(() => workspace?.payload ? workspaceTimeline(workspace.payload) : [], [workspace?.payload]);
  if (!workspace?.payload) return null;
  const position = workspaceTimelinePosition(entries, workspace.now);
  return <section className="event-workspace-panel workspace-timeline" aria-label="Event operating itinerary"><h2>Event operating timeline</h2><p>Assigned staff: {workspaceAssignedStaff(workspace.payload) || "Not assigned"} · POC: {workspace.payload.record?.poc || "Not assigned"}</p>
    <ol>{entries.map((item) => <li key={item.id} data-position={item.id === position.current ? "current" : item.id === position.next ? "next" : ""}><time>{item.at ? workspaceClock(item.at, true) : "Untimed"}</time><div><strong>{item.label} {item.completed ? "✓" : ""}</strong>{item.id === position.current ? <span>Current</span> : item.id === position.next ? <span>Next</span> : null}<p>{item.location || "Location needs review"}</p><small>{item.instruction}</small></div></li>)}</ol>
  </section>;
}

export function FoodRequestsDisclosure({ foodCount, deliveries, error = "", children }: { foodCount: number; deliveries: readonly EventFoodDelivery[] | null; error?: string; children: ReactNode }) {
  const pending = deliveries?.filter((delivery) => eventFoodDeliveryState(delivery).tone === "pending").length ?? 0;
  const attention = deliveries?.filter((delivery) => delivery.status !== "CANCELLED" && (eventFoodDeliveryState(delivery).tone === "warning" || delivery.error)).length ?? 0;
  return <details className="event-workspace-panel workspace-food-disclosure" aria-label="Food inclusions and request history">
    <summary>
      <h2>Contract food — already included</h2>
      <span className="workspace-food-disclosure-counts">{foodCount} contract food item{foodCount === 1 ? "" : "s"} · {deliveries === null ? "Loading saved requests…" : `${deliveries.length} saved request${deliveries.length === 1 ? "" : "s"}`}</span>
      <span className="workspace-food-disclosure-statuses">
        {pending ? <span className="workspace-food-disclosure-badge" role="status">{pending} pending</span> : null}
        {attention ? <span className="workspace-food-disclosure-badge" role="status">{attention} need attention</span> : null}
        {error ? <span className="workspace-food-disclosure-badge" role="alert">Request history unavailable</span> : null}
      </span>
    </summary>
    <div className="workspace-food-disclosure-content">{children}</div>
  </details>;
}

export function EventWorkspaceRequests() {
  const workspace = useEventWorkspace();
  const [history, setHistory] = useState<{ eventId: number; deliveries: EventFoodDelivery[] } | null>(null);
  const [error, setError] = useState("");
  const historySequence = useRef(0);
  const id = workspace?.payload?.event.id;
  const kitchenId = workspace?.payload?.kitchenEventId;
  useEffect(() => {
    if (!id || !kitchenId) return;
    let active = true;
    let controller: AbortController | null = null;
    setError("");
    const load = async () => {
      if (!active || controller || !navigator.onLine || document.visibilityState !== "visible") return;
      const requestController = new AbortController(); controller = requestController;
      const sequence = ++historySequence.current; try {
      const response = await fetch(`/api/kitchen/events/${encodeURIComponent(kitchenId)}/food-delivery`, { cache: "no-store", signal: requestController.signal });
      const body = await response.json(); if (!active || requestController.signal.aborted || sequence !== historySequence.current) return;
      if (!response.ok) throw new Error(body.error || "Request history unavailable.");
      setHistory({ eventId: id, deliveries: body.deliveries }); setError("");
    } catch (cause) { if (active && !requestController.signal.aborted && sequence === historySequence.current) setError(cause instanceof Error ? cause.message : "Request history unavailable."); }
    finally { if (controller === requestController) controller = null; } };
    void load(); const timer = window.setInterval(() => void load(), 15_000);
    window.addEventListener("focus", load); window.addEventListener("online", load); document.addEventListener("visibilitychange", load);
    return () => { active = false; controller?.abort(); window.clearInterval(timer); window.removeEventListener("focus", load); window.removeEventListener("online", load); document.removeEventListener("visibilitychange", load); };
  }, [id, kitchenId]);
  if (!workspace?.payload) return null;
  const { payload } = workspace;
  const requests = history?.eventId === id ? history?.deliveries : null;
  const recent = requests?.slice().sort((a, b) =>
    Date.parse(b.requestedAt || b.updatedAt) - Date.parse(a.requestedAt || a.updatedAt));
  return <>
    <section className="event-workspace-panel workspace-recent" aria-label="Recent requests">
      <h3>Recent requests</h3>
      {error && <p role="alert">{error}</p>}
      {!error && !recent && <p role="status">Loading saved requests…</p>}
      {!error && recent?.length === 0 && <p>No requests yet.</p>}
      {recent?.map((delivery) => {
        const fulfilled = payload.record?.taskEvidence?.[`workspace:request:${delivery.requestId}:fulfilled`];
        const result = eventFoodDeliveryState(delivery);
        return <article key={delivery.requestId}>
          <div>
            <strong>{delivery.quantity} × {delivery.foodName} {delivery.panSize}</strong>
            <small>{delivery.requesterName || "Requester not recorded"} · {delivery.requestedAt ? workspaceClock(delivery.requestedAt, true) : "Request time not recorded"}</small>
            <span>{result.label}{delivery.orderReference && ` · Order: ${delivery.orderReference}`}</span>
            {delivery.notes && <p>{delivery.notes}</p>}
            {delivery.error && <p role="alert">{delivery.error}</p>}
          </div>
          {fulfilled ? <small>Fulfilled by {fulfilled.employeeName} · {workspaceClock(fulfilled.completedAt, true)}</small>
            : result.accepted && <button type="button"
                disabled={!!error || workspace.state !== "saved" || !workspaceAssignedStaff(payload) || payload.cancelled || payload.record?.status === "submitted"}
                onClick={() => void workspace.act({ action: "FULFILL_REQUEST", requestId: delivery.requestId })}>
                Mark Fulfilled
              </button>}
        </article>;
      })}
    </section>
    <FoodRequestsDisclosure foodCount={payload.event.food.length} deliveries={requests ?? null} error={error}>
      <ul>{payload.event.food.map((item, index) => <li key={index}>{item}</li>)}</ul>
      <p>Opening this tab does not order the included food. VIP booked food awaits explicit customer arrival confirmation.</p>
    </FoodRequestsDisclosure>
  </>;
}
