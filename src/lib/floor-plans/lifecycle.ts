import type { FloorPlanStatus } from "./types";
import { addCalendarDays, todayInEntertainmentTimeZone, zonedDateTimeToIso } from "@/lib/entertainment/time";

/** Calendar midnight in Eastern time, including 23/25-hour DST days. */
export function floorPlanArchiveRefreshDelay(now = new Date()) {
  const nextDate = addCalendarDays(todayInEntertainmentTimeZone(now), 1);
  return Date.parse(zonedDateTimeToIso(nextDate, 0, 0)) - now.getTime();
}

export function floorPlanStatusAfterSourceChange(
  status: FloorPlanStatus,
  changed: boolean,
) {
  return changed && status === "Approved" ? "Updated After Approval" : status;
}
