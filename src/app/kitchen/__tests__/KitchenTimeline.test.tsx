import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MOCK_KITCHEN_EVENTS } from "@/lib/kitchen/fixtures";
import { generateKitchenChecklist } from "@/lib/kitchen/rules";
import type { KitchenSourceEvent } from "@/lib/kitchen/types";
import { KitchenTimeline, kitchenTimelineState } from "../KitchenTimeline";

function sheet(changes: Partial<KitchenSourceEvent> = {}) {
  return generateKitchenChecklist({
    ...MOCK_KITCHEN_EVENTS[2], guestCount: 40, localDate: "2027-01-05",
    startTime: "18:00", endTime: "20:00", ...changes,
  });
}

describe("Kitchen service timeline (Eastern)", () => {
  it("shows the calculated times for a 40-guest appetizer bar", () => {
    const timeline = kitchenTimelineState(sheet(), new Date("2027-01-05T22:20:00Z"));
    expect(timeline.steps.map(s => s.time)).toEqual(["5:15 PM", "5:30 PM", "5:45 PM", "6:00 PM"]);
    expect(timeline.steps.filter(s => s.current).map(s => s.label)).toEqual(["Drop appetizers"]);
    expect(timeline.value).toBe("10 min");
  });

  it.each([
    ["2026-12-23T16:00:00Z", "Jan 5", "Earliest prep"],
    ["2027-01-05T22:29:59Z", "1 min", "Drop appetizers"],
    ["2027-01-05T22:30:59Z", "Now", "Drop appetizers"],
    ["2027-01-05T22:31:00Z", "14 min", "Ready by"],
    ["2027-01-05T22:59:00Z", "1 min", "Event starts"],
    ["2027-01-05T23:01:00Z", "In progress", "Ends at 8:00 PM"],
    ["2027-01-06T01:00:00Z", "Ended", "8:00 PM"],
  ])("selects the next milestone or status at %s", (instant, value, label) => {
    expect(kitchenTimelineState(sheet(), new Date(instant))).toMatchObject({ value, label });
  });

  it("omits drop for a taco bar and never substitutes a default for conflicting instructions", () => {
    const html = renderToStaticMarkup(<KitchenTimeline checklist={generateKitchenChecklist(MOCK_KITCHEN_EVENTS[0])} />);
    expect(html).toContain("Preparation timeline");
    expect(html).not.toContain("Drop appetizers");
    const review = sheet({ specialNotes: ["Drop appetizers at 5:20 PM", "Drop appetizers at 5:10 PM"] });
    const timeline = kitchenTimelineState(review, new Date("2027-01-05T22:20:00Z"));
    expect(timeline.steps[1]).toMatchObject({ label: "Drop appetizers", time: "Needs review", current: false });
    expect(timeline.label).toBe("Ready by");
  });

  it("honors contract drop times after the event starts", () => {
    const later = sheet({ specialNotes: ["Drop appetizers 20 minutes after event start"] });
    expect(kitchenTimelineState(later, new Date("2027-01-05T22:55:00Z")).label).toBe("Event starts");
    expect(kitchenTimelineState(later, new Date("2027-01-05T23:10:00Z")))
      .toMatchObject({ label: "Drop appetizers", value: "10 min" });
  });

  it("shows another day's date for prep and overnight ends", () => {
    const early = sheet({ startTime: "00:10", endTime: "02:00" });
    const timeline = kitchenTimelineState(early, new Date("2027-01-05T04:30:00Z"));
    expect(timeline.steps[1].time).toBe("Jan 4 · 11:40 PM");
    expect(timeline.value).toBe("10 min");
    expect(kitchenTimelineState(sheet({ endTime: "00:30" }), new Date("2027-01-06T05:15:00Z")))
      .toMatchObject({ value: "In progress", label: "Ends at Jan 6 · 12:30 AM" });
  });

  it("uses actual elapsed minutes across daylight saving time and holds unknown starts for review", () => {
    const spring = sheet({ localDate: "2027-03-14", startTime: "03:10", endTime: "05:00" });
    expect(kitchenTimelineState(spring, new Date("2027-03-14T06:59:00Z")))
      .toMatchObject({ value: "11 min", label: "Event starts" });
    for (const startTime of [null, "invalid", "01:45"]) {
      const fall = sheet({ localDate: "2027-11-07", startTime });
      expect(kitchenTimelineState(fall, new Date("2027-11-07T05:00:00Z")).value).toBe("Needs review");
    }
  });
});
