import { isValidEntertainmentDate } from "@/lib/entertainment/time";

export const STAFFING_UPDATE_EVENT = "event-host:staffing-updated";
export const STAFFING_UPDATE_CHANNEL = "event-host-staffing";

export type StaffingUpdate = { eventId: string; date: string; messageId: string };

function staffingUpdate(value: unknown): StaffingUpdate | null {
  if (!value || typeof value !== "object") return null;
  const message = value as Partial<StaffingUpdate>;
  return typeof message.eventId === "string" && message.eventId.length > 0 && message.eventId.length <= 128 &&
    typeof message.date === "string" && isValidEntertainmentDate(message.date) &&
    typeof message.messageId === "string" && message.messageId.length > 0 && message.messageId.length <= 128
    ? { eventId: message.eventId, date: message.date, messageId: message.messageId } : null;
}

/** Notifications contain identity only; subscribers read the current saved team. */
export function broadcastStaffingUpdate(eventId: string, date: string) {
  if (typeof window === "undefined") return;
  const message = staffingUpdate({ eventId, date, messageId: `${Date.now()}-${Math.random().toString(36).slice(2)}` });
  if (!message) return;
  try { window.dispatchEvent(new CustomEvent(STAFFING_UPDATE_EVENT, { detail: message })); } catch {}
  let channel: BroadcastChannel | null = null;
  try {
    if (typeof BroadcastChannel !== "undefined") {
      channel = new BroadcastChannel(STAFFING_UPDATE_CHANNEL);
      channel.postMessage(message);
    }
  } catch {
    // The successful staffing save must not depend on browser channel support.
  } finally {
    try { channel?.close(); } catch {}
  }
}

export function subscribeStaffingUpdates(onUpdate: (message: StaffingUpdate) => void) {
  if (typeof window === "undefined") return () => {};
  const seen = new Set<string>();
  const receive = (value: unknown) => {
    const message = staffingUpdate(value);
    if (!message || seen.has(message.messageId)) return;
    seen.add(message.messageId);
    if (seen.size > 100) seen.delete(seen.values().next().value!);
    onUpdate(message);
  };
  const onWindowUpdate = (event: Event) => receive((event as CustomEvent<unknown>).detail);
  const onChannelUpdate = (event: MessageEvent<unknown>) => receive(event.data);
  window.addEventListener(STAFFING_UPDATE_EVENT, onWindowUpdate);
  let channel: BroadcastChannel | null = null;
  try {
    if (typeof BroadcastChannel !== "undefined") {
      channel = new BroadcastChannel(STAFFING_UPDATE_CHANNEL);
      channel.addEventListener("message", onChannelUpdate);
    }
  } catch {
    // Same-window updates and the existing polling fallback remain available.
  }
  return () => {
    window.removeEventListener(STAFFING_UPDATE_EVENT, onWindowUpdate);
    channel?.removeEventListener("message", onChannelUpdate);
    try { channel?.close(); } catch {}
  };
}
