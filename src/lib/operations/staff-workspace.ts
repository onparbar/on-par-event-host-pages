import { isValidEntertainmentDate } from "@/lib/entertainment/time";
import type { OperationalEventSummary } from "./command-center";

export const STAFF_CONTEXT_STORAGE_KEY = "event-host:selected-staff:v1";
export const STAFF_WORKSPACE_NAVIGATION = [
  { href: "/checklists", label: "Checklists" },
  { href: "/contract", label: "Contract" },
  { href: "/set-up", label: "Set Up" },
  { href: "/floor-plans", label: "Floor Plans" },
  { href: "/entertainment-schedules", label: "Entertainment" },
  { href: "/event-host-addons", label: "Add-ons & Refills" },
  { href: "/itineraries", label: "Itineraries" },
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
