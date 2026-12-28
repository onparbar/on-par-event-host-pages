import { addCalendarDays, startOfWeek } from "@/lib/entertainment/time";
export { columns, eventReview, type Area, type Filter, type Review } from "@/lib/operations/admin-readiness";
export type Period = "Today" | "Tomorrow" | "This week" | "Next week" | "Month" | "Pick date";

export function reviewWindow(today: string, period: Period, selected = today) {
  const week = startOfWeek(today);
  if (period === "This week" || period === "Next week") {
    const startDate = addCalendarDays(week, period === "Next week" ? 7 : 0);
    return { startDate, endDate: addCalendarDays(startDate, 6) };
  }
  if (period === "Month") {
    const startDate = selected.slice(0, 7) + "-01";
    const next = addCalendarDays(startDate, 31).slice(0, 7) + "-01";
    return { startDate, endDate: addCalendarDays(next, -1) };
  }
  const day = period === "Tomorrow" ? addCalendarDays(today, 1) : period === "Today" ? today : selected;
  return { startDate: day, endDate: day };
}
