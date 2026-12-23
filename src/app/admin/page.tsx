import { cookies } from "next/headers";
import AdminAccessGate from "./AdminAccessGate";
import AdminClient from "./AdminClient";
import { hasAdminSession } from "@/lib/admin-auth";
import { loadAdminStateSnapshot, loadChecklistRecords } from "@/lib/admin-state";
import { emptyAdminState } from "@/lib/admin-types";
import { checklistEvents } from "@/lib/checklist-events";
import {
  entertainmentSchedules,
  floorPlans,
  floorPlanSpecialPages,
  itineraries,
} from "@/lib/events";
import { loadAdminOperations } from "@/lib/admin-operations-loader";
import { loadHistoricalEventPlans } from "@/lib/event-plans/sync";
import { getEventPlanStorage } from "@/lib/event-plans/storage";
import { addCalendarDays, startOfWeek } from "@/lib/entertainment/time";
import { VipPrepClient } from "@/lib/vip-prep/client";
import { releaseStatus } from "@/lib/operations/release-status";

export const metadata = {
  title: "Admin | On Par Event Host",
};

export const dynamic = "force-dynamic";

async function loadLocalPreviewFallback<T>(
  load: () => Promise<T>,
  fallback: T,
) {
  try {
    return await load();
  } catch (error) {
    if (process.env.NODE_ENV === "production") {
      throw error;
    }
    return fallback;
  }
}

function easternToday() {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());

  const values = Object.fromEntries(parts.filter((part) => part.type !== "literal").map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

export default async function AdminPage() {
  const cookieStore = await cookies();

  if (!hasAdminSession(cookieStore)) {
    return <AdminAccessGate />;
  }

  const today = easternToday();
  const startDate = startOfWeek(today);
  const [initialSnapshot, records, operations, historicalEventPlans, sync] = await Promise.all([
    loadLocalPreviewFallback(loadAdminStateSnapshot, { state: emptyAdminState(), updatedAt: null }),
    loadLocalPreviewFallback(loadChecklistRecords, []),
    loadAdminOperations(new Date(), { startDate, endDate: addCalendarDays(startDate, 6) }),
    loadHistoricalEventPlans(today),
    getEventPlanStorage().getSyncState().catch(() => null),
  ]);
  const staticItinerariesById = new Map(
    itineraries.map((item) => [item.id, item]),
  );
  const archivedItineraries = historicalEventPlans
    .filter((item) => item.date < today)
    .map((item) => ({
      ...item,
      ...(staticItinerariesById.get(item.id)?.pdf
        ? { pdf: staticItinerariesById.get(item.id)?.pdf }
        : {}),
    }))
    .sort((left, right) => right.date.localeCompare(left.date));
  const checklistEventSummaries = checklistEvents.map(({ id, name, date, time, guest_count, rooms, poc }) =>
    ({ id, name, date, time, guest_count, rooms, poc }));
  const status = releaseStatus();
  const lastSync = (value?: string | null) => value && Number.isFinite(Date.parse(value))
    ? "Last sync " + new Date(value).toLocaleString("en-US", {
        month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/New_York",
      }) + " ET"
    : "No sync recorded";
  const connections = [
    { name: "Tripleseat", detail: "Events & contracts", status: sync?.status === "error" ? "Sync failed" : lastSync(sync?.lastSuccessfulSyncAt) },
    { name: "7shifts", detail: "Published schedule", status: lastSync(operations.staffingSyncedAt) },
    { name: "Google Sheets", detail: "Weekly assignments", status: "Sync status unavailable" },
    { name: "On Par Bookings", detail: "VIP reservations", status: new VipPrepClient().configured ? "Configured" : "Not configured" },
    { name: "GoTab KDS", detail: "Kitchen tickets", status: "Mode: " + status.gotab.mode },
  ];
  return (
    <AdminClient
      connections={connections}
      checklistEventSummaries={checklistEventSummaries}
      archivedItineraries={archivedItineraries}
      entertainmentSchedules={entertainmentSchedules}
      floorPlans={[...floorPlans, ...floorPlanSpecialPages]}
      initialState={initialSnapshot.state}
      initialUpdatedAt={initialSnapshot.updatedAt}
      localPreview={process.env.NODE_ENV !== "production"}
      operations={operations}
      records={records}
      today={today}
    />
  );
}
