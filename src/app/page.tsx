import { cookies } from "next/headers";
import { PortalShell } from "@/app/_components/PortalShell";
import { loadAdminState } from "@/lib/admin-state";
import { hasAdminSession, requiresStrongAdminSession } from "@/lib/admin-auth";
import { easternDateValue } from "@/lib/event-lifecycle";
import { addCalendarDays, isValidEntertainmentDate } from "@/lib/entertainment/time";
import { listChecklistRecords } from "@/lib/checklist-storage";
import { buildOperationalEventSummaries } from "@/lib/operations/command-center";
import { EventCommandCenter } from "@/app/_components/EventCommandCenter";
import { loadStaffEventPlans } from "@/lib/operations/staff-events";
import { loadStaffFloorReadiness } from "@/lib/operations/staff-floor-readiness";
import { loadStaffingCards, type StaffingCard } from "@/lib/staffing/service";

export const dynamic = "force-dynamic";

export default async function HomePage({ searchParams }: { searchParams: Promise<{ date?: string }> }) {
  const now = new Date();
  const { date: requestedDate } = await searchParams;
  const today = easternDateValue(now);
  const through = addCalendarDays(today, 6);
  const date = typeof requestedDate === "string" && isValidEntertainmentDate(requestedDate) ? requestedDate : today;
  const outsideWeek = date < today || date > through;
  const [adminState, eventPlanWindow, checklistRecords, selectedDay] = await Promise.all([
    loadAdminState(),
    loadStaffEventPlans(today, { includeUpcomingVip: true, throughDate: through }),
    listChecklistRecords().catch(() => null),
    outsideWeek ? loadStaffEventPlans(date, { exactDate: true }) : null,
  ]);
  const plans = [
    ...eventPlanWindow.plans.filter((plan) => plan.date >= today && plan.date <= through),
    ...(selectedDay?.plans.filter((plan) => plan.date === date) ?? []),
  ].filter((plan) => !plan.source_event_id?.startsWith("vip-"));
  const operationalEvents = buildOperationalEventSummaries(
    plans.filter((event) => !adminState.archivedEventIds.includes(event.id)),
    checklistRecords,
    eventPlanWindow.sync,
  ).map(({ attention, hostAssigned: _checklistHost, ...card }) => ({
    ...card,
    // Never send internal source/review reasons to the home screen.
    reviewHint: attention.length ? attention.includes("Contract needs review")
      ? "Check the contract with a manager." : "Confirm event details with a manager." : null,
  }));
  const selectedEvents = operationalEvents.filter(({ event }) => event.date === date);
  const staffingEvents = selectedEvents.flatMap(({ event, startsAt, endsAt }) =>
    event.date >= today
      ? [{ eventId: event.eventId, date: event.date, startAt: startsAt, endAt: endsAt }] : []);
  const allowPublicAssignments = process.env.EVENT_HOST_PUBLIC_STAFFING_ENABLED === "true";
  const staffingEnabled = allowPublicAssignments || requiresStrongAdminSession();
  const staffingByEvent: Record<string, StaffingCard> = staffingEnabled ? Object.fromEntries(selectedEvents
    .map(({ event }) => [`${event.date}:${event.eventId}`, { names: [], status: "unverified" as const }])) : {};
  const [floorReadiness, staffing] = await Promise.all([
    selectedEvents.length ? loadStaffFloorReadiness(date, selectedEvents.map(({ event }) => ({
      eventId: event.eventId, guestCount: event.guestCount,
    }))) : {},
    staffingEnabled && staffingEvents.length ? loadStaffingCards(staffingEvents, {
      now, ...(allowPublicAssignments ? { allowPublicAssignments: true } : hasAdminSession(await cookies()) ? { allowAdminPreview: true } : { allowPublicStatus: true }),
    }).catch(() => ({})) : {},
  ]);
  Object.assign(staffingByEvent, staffing);

  return (
    <PortalShell
      mainClassName="page portal-home-page"
      sectionSubtitle="Unified operations portal"
      sectionTitle="Event Host"
    >
      <EventCommandCenter
        floorReadiness={floorReadiness}
        staffingByEvent={staffingByEvent}
        events={operationalEvents}
        initialNow={now.toISOString()}
        sourceWarning={[...new Set([eventPlanWindow.sourceWarning, selectedDay?.sourceWarning].filter(Boolean))].join(" ")}
      />
    </PortalShell>
  );
}
