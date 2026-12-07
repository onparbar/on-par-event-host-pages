import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { hasAdminSession, requiresStrongAdminSession } from "@/lib/admin-auth";
import { loadAdminState } from "@/lib/admin-state";
import { checklistEventsForPlans } from "@/lib/checklist-events";
import { availableChecklistEvents } from "@/lib/event-lifecycle";
import { loadStaffEventPlans } from "@/lib/operations/staff-events";
import { easternDateValue } from "@/lib/event-lifecycle";
import { isValidEntertainmentDate } from "@/lib/entertainment/time";
import { operationalEventWindow } from "@/lib/operations/command-center";
import { loadStaffingCards, type StaffingCard } from "@/lib/staffing/service";
import ChecklistsClient from "./ChecklistsClient";

export const metadata = {
  title: "Event Checklists | On Par Entertainment",
  robots: {
    index: false,
    follow: false,
  },
};

export const dynamic = "force-dynamic";

export default async function ChecklistsPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string; date?: string }>;
}) {
  const { tab, date: requestedDate } = await searchParams;
  if (tab === "addons") {
    redirect("/event-host-addons");
  }

  const [adminState, eventPlanWindow] = await Promise.all([
    loadAdminState(),
    loadStaffEventPlans(requestedDate && isValidEntertainmentDate(requestedDate) ? requestedDate : easternDateValue(new Date()), {
      exactDate: Boolean(requestedDate && isValidEntertainmentDate(requestedDate)), includeUnsubmitted: true,
    }),
  ]);
  const checklistEvents = checklistEventsForPlans(eventPlanWindow.plans);
  const activeEventIds = requestedDate && isValidEntertainmentDate(requestedDate)
    ? checklistEvents.map((event) => event.id)
    : [...new Set([
      ...availableChecklistEvents(checklistEvents, adminState.archivedEventIds).map((event) => event.id),
      ...(eventPlanWindow.unfinishedEventIds ?? []),
    ])];
  const initialRecords = eventPlanWindow.savedChecklistRecords ?? null;
  const activeIds = new Set(activeEventIds);
  const submitted = new Set(initialRecords?.filter((record) => record.status === "submitted").map((record) => `${record.eventDate}:${record.eventId}`));
  const staffingEvents = initialRecords ? checklistEvents.flatMap((event) => {
    if (!activeIds.has(event.id) || submitted.has(`${event.date}:${event.id}`)) return [];
    const window = operationalEventWindow(event);
    return window ? [{
      eventId: event.source_event_id ?? String(event.id), date: event.date,
      startAt: window.startsAt, endAt: window.endsAt,
    }] : [];
  }) : [];
  const allowPublicAssignments = process.env.EVENT_HOST_PUBLIC_STAFFING_ENABLED === "true";
  const allowAdminPreview = !allowPublicAssignments && staffingEvents.length > 0 && requiresStrongAdminSession() && hasAdminSession(await cookies());
  const staffingCards: Record<string, StaffingCard> = staffingEvents.length && (allowPublicAssignments || allowAdminPreview)
    ? await loadStaffingCards(staffingEvents, allowPublicAssignments ? { allowPublicAssignments: true } : { allowAdminPreview: true }).catch(() => ({})) : {};
  const staffingPrefills = Object.fromEntries(staffingEvents.flatMap((event) => {
    const names = staffingCards[`${event.date}:${event.eventId}`]?.names;
    return names?.length ? [[event.eventId, names]] : [];
  }));

  return (
    <ChecklistsClient
      activeEventIds={activeEventIds}
      events={checklistEvents}
      initialRecords={initialRecords}
      staffingPrefills={staffingPrefills}
      sourceWarning={eventPlanWindow.sourceWarning}
    />
  );
}
