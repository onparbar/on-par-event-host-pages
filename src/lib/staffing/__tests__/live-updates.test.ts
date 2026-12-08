import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { broadcastStaffingUpdate, STAFFING_UPDATE_CHANNEL, STAFFING_UPDATE_EVENT, subscribeStaffingUpdates } from "../live-updates";

let browser: EventTarget;
let channels: TestChannel[];
class TestChannel extends EventTarget {
  postMessage = vi.fn();
  close = vi.fn();
  constructor(readonly name: string) { super(); channels.push(this); }
}
const message = { eventId: "501", date: "2026-12-08", messageId: "saved-1" };

beforeEach(() => {
  browser = new EventTarget(); channels = [];
  vi.stubGlobal("window", browser); vi.stubGlobal("BroadcastChannel", TestChannel);
});
afterEach(() => vi.unstubAllGlobals());

describe("staffing live update notifications", () => {
  it("sends only exact event/date and a message ID on both transports, then closes the producer", () => {
    const received = vi.fn(); browser.addEventListener(STAFFING_UPDATE_EVENT, (event) => received((event as CustomEvent).detail));
    broadcastStaffingUpdate(message.eventId, message.date);
    expect(received).toHaveBeenCalledOnce();
    expect(received.mock.calls[0][0]).toEqual({ eventId: message.eventId, date: message.date, messageId: expect.any(String) });
    expect(channels[0].name).toBe(STAFFING_UPDATE_CHANNEL);
    expect(channels[0].postMessage).toHaveBeenCalledExactlyOnceWith(received.mock.calls[0][0]);
    expect(channels[0].close).toHaveBeenCalledOnce();
  });

  it("deduplicates same-window and channel delivery and strips any extra data", () => {
    const received = vi.fn(); const stop = subscribeStaffingUpdates(received);
    browser.dispatchEvent(new CustomEvent(STAFFING_UPDATE_EVENT, { detail: message }));
    channels[0].dispatchEvent(new MessageEvent("message", { data: message }));
    channels[0].dispatchEvent(new MessageEvent("message", { data: { ...message, messageId: "saved-2", employeeNames: ["Do not send"] } }));
    expect(received.mock.calls).toEqual([[message], [{ ...message, messageId: "saved-2" }]]);
    stop();
  });

  it("ignores invalid messages instead of issuing a refresh", () => {
    const received = vi.fn(); const stop = subscribeStaffingUpdates(received);
    for (const data of [null, {}, { ...message, eventId: "" }, { ...message, eventId: 501 },
      { ...message, date: "2026-02-30" }, { ...message, messageId: "" }]) {
      browser.dispatchEvent(new CustomEvent(STAFFING_UPDATE_EVENT, { detail: data }));
      channels[0].dispatchEvent(new MessageEvent("message", { data }));
    }
    expect(received).not.toHaveBeenCalled(); stop();
  });

  it("removes both listeners and closes its channel on cleanup", () => {
    const received = vi.fn(); const stop = subscribeStaffingUpdates(received);
    stop(); browser.dispatchEvent(new CustomEvent(STAFFING_UPDATE_EVENT, { detail: message }));
    channels[0].dispatchEvent(new MessageEvent("message", { data: message }));
    expect(received).not.toHaveBeenCalled(); expect(channels[0].close).toHaveBeenCalledOnce();
  });

  it.each(["missing", "blocked"])("retains same-window delivery when BroadcastChannel is %s", (support) => {
    vi.stubGlobal("BroadcastChannel", support === "missing" ? undefined : class { constructor() { throw new Error("blocked"); } });
    const received = vi.fn(); const stop = subscribeStaffingUpdates(received);
    expect(() => broadcastStaffingUpdate(message.eventId, message.date)).not.toThrow();
    expect(received).toHaveBeenCalledOnce(); expect(() => stop()).not.toThrow();
  });

  it("never makes a successful save fail because channel posting or closing failed", () => {
    vi.stubGlobal("BroadcastChannel", class { postMessage() { throw new Error("unavailable"); } close() { throw new Error("closed"); } });
    expect(() => broadcastStaffingUpdate(message.eventId, message.date)).not.toThrow();
  });

  it("has no browser side effects during server rendering", () => {
    vi.stubGlobal("window", undefined);
    expect(() => broadcastStaffingUpdate(message.eventId, message.date)).not.toThrow();
    expect(() => subscribeStaffingUpdates(vi.fn())()).not.toThrow(); expect(channels).toHaveLength(0);
  });
});
