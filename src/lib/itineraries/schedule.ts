import { formatClock, parseTimeRange } from "@/lib/entertainment/time";
import type { ItineraryAsset } from "@/lib/event-plans/types";
import { itineraryEntertainmentGroups } from "./presentation";

type ScheduleLine = { label: string; detail: string };

function interval(time: string, date: string) {
  // Admin-entered times can be free text or fall in a daylight-saving gap.
  try {
    return parseTimeRange(time, date);
  } catch {
    return null;
  }
}

/** The screen and the guest copy must use the very same edited reservation times. */
export function itinerarySchedule(event: ItineraryAsset) {
  const groups = new Map<string, ScheduleLine[]>();
  const untimed: ScheduleLine[] = [];
  function add(at: string, label: string, detail = "") {
    const lines = groups.get(at) ?? [];
    lines.push({ label, detail });
    groups.set(at, lines);
  }
  const span = interval(event.time, event.date);
  if (span) add(span.startAt, "Event begins", event.rooms.join(", "));
  for (const item of event.entertainment) {
    const range = /mini\s*golf/i.test(item.name) ? null : interval(item.time, event.date);
    if (!range) {
      const [display] = itineraryEntertainmentGroups({ entertainment: [item] });
      untimed.push({ label: display.title, detail: display.detail });
      continue;
    }
    if (range.startAt === span?.startAt && range.endAt === span.endAt &&
      event.rooms.some(room => room.toLowerCase() === item.name.toLowerCase())) continue;
    add(range.startAt, item.name, item.quantity);
    add(range.endAt, item.name + " ends");
  }
  if (span) add(span.endAt, "Event ends");
  const moments = [...groups].sort(([a], [b]) => a.localeCompare(b))
    .map(([at, lines]) => ({ at, time: formatClock(at), lines }));
  return { moments, untimed };
}
