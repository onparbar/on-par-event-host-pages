import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { hasAdminSession, requiresStrongAdminSession } from "@/lib/admin-auth";
import { loadAdminState } from "@/lib/admin-state";
import { checklistEventsForPlans } from "@/lib/checklist-events";
import { availableChecklistEvents } from "@/lib/event-lifecycle";
import { loadStaffEventPlans } from "@/lib/operations/staff-events";
import { loadStaffContract } from "@/lib/operations/staff-contract";
import { loadStaffFloorReadiness } from "@/lib/operations/staff-floor-readiness";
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
  searchParams: Promise<{ tab?: string; date?: string; eventId?: string; view?: string }>;
}) {
  const { tab, date: requestedDate, eventId, view } = await searchParams;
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
  const selected = eventId && checklistEvents.find((event) => event.date === requestedDate &&
    (event.source_event_id ?? String(event.id)) === eventId && activeIds.has(event.id) && !submitted.has(`${event.date}:${event.id}`));
  const [staffingCards, floor, contract] = await Promise.all([
    staffingEvents.length && (allowPublicAssignments || allowAdminPreview)
      ? loadStaffingCards(staffingEvents, allowPublicAssignments ? { allowPublicAssignments: true } : { allowAdminPreview: true })
        .catch((): Record<string, StaffingCard> => ({})) : {} as Record<string, StaffingCard>,
    selected && eventId ? loadStaffFloorReadiness(selected.date, [{ eventId, guestCount: selected.guest_count }])
      .then((plans) => plans[eventId]).catch(() => undefined) : undefined,
    selected && eventId && view === "overview" ? loadStaffContract(eventId, selected.date).catch(() => null) : null,
  ]);
  const staffingPrefills = Object.fromEntries(staffingEvents.flatMap((event) => {
    const names = staffingCards[`${event.date}:${event.eventId}`]?.names;
    return names?.length ? [[event.eventId, names]] : [];
  }));

  return (
    <ChecklistsClient
      activeEventIds={activeEventIds}
      events={checklistEvents}
      initialRecords={initialRecords}
      workspace={view === "overview" ? "overview" : "checklist"}
      selectedDetails={selected && eventId ? {
        eventId, date: selected.date, floor,
        partyContact: contract?.originalDocument?.poc?.name,
        food: contract?.foodPackages,
        entertainment: contract?.entertainment.map((item) => item.name),
        needsReview: contract?.needsReview,
      } : undefined}
      staffingPrefills={staffingPrefills}
      sourceWarning={eventPlanWindow.sourceWarning}
    />
  );
}
