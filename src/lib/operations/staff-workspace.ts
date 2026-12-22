import { isValidEntertainmentDate } from "@/lib/entertainment/time";
import type { OperationalEventSummary } from "./command-center";

export const STAFF_CONTEXT_STORAGE_KEY = "event-host:selected-staff:v1";
export const STAFF_OVERVIEW = "/checklists?view=overview";
export const STAFF_WORKSPACE_NAVIGATION = [
  { href: STAFF_OVERVIEW, label: "Overview" },
  { href: "/checklists", label: "Checklist" },
  { href: "/contract", label: "Contract" },
  { href: "/floor-plans", label: "Floor plan" },
  { href: "/set-up", label: "Set up" },
  { href: "/itineraries", label: "Itinerary" },
  { href: "/entertainment-schedules", label: "Entertainment" },
  { href: "/event-host-addons", label: "Add-ons & refills" },
] as const;

export function isStaffWorkspaceRoute(pathname: string) {
  return STAFF_WORKSPACE_NAVIGATION.some(({ href }) => pathname === href);
}

export function eventSelectionHref(date: string) {
  return isValidEntertainmentDate(date) ? `/?date=${date}` : "/";
}

export function staffEventsForDate(events: readonly OperationalEventSummary[], date: string, search: string) {
  const term = search.trim().toLocaleLowerCase("en-US");
  return events.filter(({ event }) => event.date === date && (!term || event.eventName.toLocaleLowerCase("en-US").includes(term)));
}
