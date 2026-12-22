import { cookies } from "next/headers";
import { hasAdminSession } from "@/lib/admin-auth";
import { loadFloorStaff } from "./load-floor-staff";
import { loadAdminState } from "@/lib/admin-state";
import { todayInEntertainmentTimeZone } from "@/lib/entertainment/time";
import { floorPlans, floorPlanSpecialPages } from "@/lib/events";
import { loadLiveFloorPlanPublicationWindow } from "@/lib/floor-plans/service";
import { getFloorPlanStorage } from "@/lib/floor-plans/storage";
import { staffFloorPlanDocument, staffFloorPlanPayload } from "@/lib/floor-plans/staff-publication";
import { floorPlanPublicationDates } from "@/lib/floor-plans/publication";
import { floorPlanHighlightDates, floorPlanHighlightsFromState } from "@/lib/floor-plans/day-highlights";
import FloorPlansClient from "./FloorPlansClient";

export const metadata = {
  title: "Floor Plans | On Par Event Host",
  robots: {
    index: false,
    follow: false,
  },
};

export const dynamic = "force-dynamic";

export default async function FloorPlansPage({ searchParams }: { searchParams: Promise<{ date?: string | string[]; view?: string }> }) {
  const today = todayInEntertainmentTimeZone();
  const params = await searchParams;
  const manage = params.view === "manage" && hasAdminSession(await cookies());
  // The management bulk action is December-only. Staff navigation is independent of it.
  const planningMonth = manage ? "2026-12" : today.slice(0, 7);
  const requestedDate = typeof params.date === "string" ? params.date : null;
  const storage = getFloorPlanStorage();
  const [adminState, publications, savedDates] = await Promise.all([
    loadAdminState(),
    loadLiveFloorPlanPublicationWindow(today, storage, requestedDate, undefined, planningMonth),
    manage ? [] : storage.upcomingDates?.(today).catch(() => null) ?? [],
  ]);
  const visibleDates = new Set([
    ...floorPlanPublicationDates(today, requestedDate, planningMonth),
    ...publications.map(({ plan }) => plan.eventDate),
    ...[...floorPlans, ...floorPlanSpecialPages].map(({ date }) => date),
  ]);
  const highlightsByDate = Object.fromEntries(floorPlanHighlightDates(adminState)
    .filter((date) => visibleDates.has(date))
    .map((date) => [date, floorPlanHighlightsFromState(adminState, date)]));
  return (
    <FloorPlansClient
      staffView={!manage}
      savedDates={savedDates}
      staffing={manage ? {} : await loadFloorStaff(publications.filter(({ payload }) => payload), today)}
      initialState={{
        archivedAssetKeys: adminState.archivedAssetKeys,
        overlaysByAsset: Object.fromEntries([...floorPlans, ...floorPlanSpecialPages].flatMap(({ image }) => {
          const overlays = adminState.overlaysByAsset[image];
          return overlays ? [[image, overlays]] : [];
        })),
      }}
      plans={floorPlans}
      highlightsByDate={highlightsByDate}
      planningMonth={planningMonth}
      publications={publications.map(({ plan, payload }) => {
        const published = payload ? staffFloorPlanPayload(payload) : null;
        return { plan: published?.plan ?? staffFloorPlanDocument(plan), payload: published };
      })}
      specialPages={floorPlanSpecialPages}
      today={today}
    />
  );
}
