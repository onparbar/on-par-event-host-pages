"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useEventContext } from "@/app/_components/EventContext";
import AssetImageWithOverlays from "@/app/_components/AssetImageWithOverlays";
import {
  PortalCard,
  PortalPageHeader,
  PortalShell,
  PortalStatusBadge,
  PortalZoomControls,
} from "@/app/_components/PortalShell";
import type { AdminAssetOverlay, AdminState } from "@/lib/admin-types";
import type { DateAsset } from "@/lib/events";
import type {
  FloorPlanDocument,
  FloorPlanEvent,
} from "@/lib/floor-plans/types";
import PublishedFloorPlanMap from "./PublishedFloorPlanMap";
import StaffFloorPlans, { type FloorStaff } from "./StaffFloorPlans";
import { findOperationalFloorPlanEvent } from "@/lib/operations/floor-plan-context";
import { floorPlanEventView } from "@/lib/floor-plans/event-view";
import { ENTERTAINMENT_UPDATE_CHANNEL } from "@/lib/entertainment/live-updates";
import { STAFF_FLOOR_PLAN_INCOMPLETE, STAFF_FLOOR_PLAN_REFRESH_ERROR, type StaffFloorPlanPayload } from "@/lib/floor-plans/staff-publication";
import FloorPlanDayHighlights, { FloorPlanDayHighlightNotice } from "./FloorPlanDayHighlights";
import { addCalendarDays, formatFullDate, todayInEntertainmentTimeZone } from "@/lib/entertainment/time";
import { floorPlanArchiveRefreshDelay } from "@/lib/floor-plans/lifecycle";
import { StaleSaveError } from "@/lib/stale-save";

const FLOOR_PLAN_ZOOM_MIN = 50;
const FLOOR_PLAN_ZOOM_MAX = 200;
const FLOOR_PLAN_ZOOM_STEP = 10;

export type FloorPlanDisplayAsset = DateAsset & {
  archiveReason: "manual" | "past" | null;
  specialPage: boolean;
};

export type FloorPlanLiveState = {
  payload: StaffFloorPlanPayload | null;
  status: "idle" | "syncing" | "success" | "partial" | "error";
  message: string;
};

type FloorPlanWindowSyncResult = {
  eventCount: number;
  floorPlans: {
    startDate: string;
    endDate: string;
    results: Array<{
      status: "generated" | "skipped" | "error";
      eventCount: number;
    }>;
  };
  incomplete?: boolean;
  error?: string;
};

type FloorPlanMonthDraftResult = {
  month: string;
  startDate: string;
  endDate: string;
  results: Array<{ date: string; status: "created" | "updated" | "needs-review" | "skipped" | "error"; eventCount: number; needsSeatingReview?: boolean; planStatus?: string; message?: string }>;
};

export type FloorPlanPublication = {
  plan: FloorPlanDocument;
  payload: StaffFloorPlanPayload | null;
};

/** An old Sync response must never hide a newer saved Admin layout. */
export function latestSavedFloorPlanPayload(published?: StaffFloorPlanPayload | null, cached?: StaffFloorPlanPayload | null) {
  if (!published) return cached ?? null;
  if (!cached || cached.date !== published.date || cached.plan.eventDate !== published.plan.eventDate || cached.plan.id !== published.plan.id) return published;
  if (cached.plan.version !== published.plan.version) return cached.plan.version > published.plan.version ? cached : published;
  const stamp = (payload: StaffFloorPlanPayload) => Math.max(0, ...[payload.plan.updatedAt, payload.bookingRefreshedAt]
    .map((value) => value ? Date.parse(value) : 0).filter(Number.isFinite));
  return stamp(cached) > stamp(published) ? cached : published;
}

export type FloorPlanUpcomingEntry =
  | {
      date: string;
      key: string;
      kind: "static";
      asset: FloorPlanDisplayAsset;
    }
  | {
      date: string;
      key: string;
      kind: "saved";
      publication: FloorPlanPublication;
    }
  | {
      date: string;
      key: string;
      kind: "notes";
      highlights: readonly AdminAssetOverlay[];
    };

/** A staff workspace never substitutes an all-party image or another date. */
export function SelectedEventFloorPlan({ payload, eventId, date, zoom = 100, highlights = [] }: {
  payload: StaffFloorPlanPayload | null;
  eventId: string;
  date: string | null;
  zoom?: number;
  highlights?: readonly AdminAssetOverlay[];
}) {
  const selected = payload && payload.plan.eventDate === date ? findOperationalFloorPlanEvent(payload.plan.events, eventId) : null;
  const view = payload && selected ? floorPlanEventView(payload.plan, payload.entertainmentReservations, selected.id) : null;
  const assigned = selected && (selected.fullBuyout || Boolean(view?.plan.reservations.length) || Boolean(view?.entertainmentReservations.length));
  if (!payload || !assigned) return <PortalCard className="floor-plan-empty-card"><h2>No floor plan assigned</h2><p>No saved floor plan is assigned to this exact event and date. No other party’s seating or whole-day image has been substituted. Ask a manager to assign the plan.</p></PortalCard>;
  return <PublishedFloorPlanMap focusEventId={eventId} payload={payload} zoom={zoom} highlights={highlights} />;
}

export function buildUpcomingFloorPlanEntries(
  assets: readonly FloorPlanDisplayAsset[],
  publications: readonly FloorPlanPublication[],
  highlightsByDate: Readonly<Record<string, readonly AdminAssetOverlay[]>> = {},
): FloorPlanUpcomingEntry[] {
  const saved = publications.filter((publication) => publication.payload);
  const savedDates = new Set(
    saved.map((publication) => publication.plan.eventDate),
  );
  const displayedDates = new Set([...savedDates, ...assets.filter((asset) => !asset.specialPage).map((asset) => asset.date)]);
  return [
    ...assets
      .filter((asset) => !savedDates.has(asset.date))
      .map((asset) => ({
        date: asset.date,
        key: asset.image,
        kind: "static" as const,
        asset,
      })),
    ...saved.map((publication) => ({
      date: publication.plan.eventDate,
      key: `saved:${publication.plan.eventDate}`,
      kind: "saved" as const,
      publication,
    })),
    ...Object.entries(highlightsByDate)
      .filter(([date, highlights]) => highlights.length && !displayedDates.has(date))
      .map(([date, highlights]) => ({ date, key: `notes:${date}`, kind: "notes" as const, highlights })),
  ].sort((left, right) => left.date.localeCompare(right.date));
}

export async function syncFloorPlanFromTripleseat(
  date: string,
  fetchImpl: typeof fetch = fetch,
  staffDayVersion?: number,
) {
  const response = await fetchImpl("/api/floor-plans", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      date, action: "refresh",
      ...(staffDayVersion !== undefined ? { scope: "staff-day", expectedVersion: staffDayVersion } : {}),
    }),
  });
  if (staffDayVersion !== undefined && response.status === 409) {
    throw new StaleSaveError("This floor plan changed. Reload the page before syncing again.");
  }
  const result = (await response.json().catch(() => null)) as
    | StaffFloorPlanPayload
    | null;
  if (!response.ok || !result?.plan || result.date !== date || result.plan.eventDate !== date) {
    throw new Error(STAFF_FLOOR_PLAN_REFRESH_ERROR);
  }
  return result;
}

export async function syncFloorPlanWindowFromTripleseat(
  fetchImpl: typeof fetch = fetch,
) {
  const response = await fetchImpl("/api/event-plans/sync", {
    method: "POST",
  });
  const result = (await response.json().catch(() => null)) as
    | FloorPlanWindowSyncResult
    | null;
  if (!response.ok || !result) {
    throw new Error(STAFF_FLOOR_PLAN_REFRESH_ERROR);
  }
  return result;
}

export async function prepareFloorPlanMonthDrafts(month: string, fetchImpl: typeof fetch = fetch) {
  const response = await fetchImpl("/api/floor-plans/planning-month", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ month }),
  });
  const result = await response.json().catch(() => null) as (FloorPlanMonthDraftResult & { error?: string }) | null;
  if (!response.ok || result?.month !== month || result.startDate !== `${month}-01` || result.endDate !== `${month}-31` || !Array.isArray(result.results) || result.results.length !== 31 || result.results.some((entry) => !entry || !["created", "updated", "needs-review", "skipped", "error"].includes(entry.status) || typeof entry.date !== "string" || !entry.date.startsWith(`${month}-`))) {
    throw new Error("Unable to prepare this month’s floor plans. Existing plans are unchanged.");
  }
  return result;
}

export function organizeFloorPlanAssets(
  plans: DateAsset[],
  specialPages: DateAsset[],
  today: string,
  archivedAssetKeys: string[] = [],
) {
  const manualArchive = new Set(archivedAssetKeys);
  const assets: FloorPlanDisplayAsset[] = [
    ...plans.map((plan) => ({
      ...plan,
      archiveReason: manualArchive.has(plan.image)
        ? ("manual" as const)
        : plan.date < today
          ? ("past" as const)
          : null,
      specialPage: false,
    })),
    ...specialPages.map((plan) => ({
      ...plan,
      archiveReason: manualArchive.has(plan.image)
        ? ("manual" as const)
        : plan.date < today
          ? ("past" as const)
          : null,
      specialPage: true,
    })),
  ];
  const byDateAscending = (left: FloorPlanDisplayAsset, right: FloorPlanDisplayAsset) =>
    left.date.localeCompare(right.date) ||
    Number(left.specialPage) - Number(right.specialPage) ||
    left.image.localeCompare(right.image);
  const upcoming = assets
    .filter((asset) => asset.archiveReason === null)
    .sort(byDateAscending);
  const archived = assets
    .filter((asset) => asset.archiveReason !== null)
    .sort((left, right) => byDateAscending(right, left));

  return {
    upcoming,
    archived,
    defaultAssetKey: upcoming[0]?.image ?? archived[0]?.image ?? null,
  };
}

function dateBlock(date: string) {
  const value = new Date(`${date}T12:00:00Z`);
  return {
    month: new Intl.DateTimeFormat("en-US", {
      month: "short",
      timeZone: "UTC",
    }).format(value),
    day: new Intl.DateTimeFormat("en-US", {
      day: "numeric",
      timeZone: "UTC",
    }).format(value),
  };
}

function eventTime(event: FloorPlanEvent) {
  if (!event.startAt || !event.endAt) return "Time not confirmed";
  const formatter = new Intl.DateTimeFormat("en-US", {
    hour: "numeric",
    minute: "2-digit",
    timeZone: "America/New_York",
  });
  return `${formatter.format(new Date(event.startAt))} – ${formatter.format(new Date(event.endAt))}`;
}

function syncTime(value: string | null) {
  if (!value) return "Not synced yet";
  return `Last synced ${new Intl.DateTimeFormat("en-US", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "America/New_York",
  }).format(new Date(value))}`;
}

export function FloorPlanCard({
  asset,
  isOpen,
  liveState,
  onOpenChange,
  onSync,
  overlays,
  zoom = 100,
  highlights = [],
}: {
  asset: FloorPlanDisplayAsset;
  isOpen: boolean;
  liveState?: FloorPlanLiveState;
  onOpenChange: (open: boolean) => void;
  onSync: () => void;
  overlays: AdminAssetOverlay[];
  zoom?: number;
  highlights?: readonly AdminAssetOverlay[];
}) {
  const date = dateBlock(asset.date);
  const mapHighlights = asset.specialPage ? [] : highlights;
  const liveEvents = liveState?.payload?.plan.events ?? null;
  const displayedEvents = liveEvents?.map((event) => event.name) ?? asset.events;
  const badge = asset.specialPage
    ? "Special page"
    : asset.archiveReason === "manual"
      ? "Archived"
      : asset.archiveReason === "past"
        ? "Past event"
        : "Upcoming";

  return (
    <PortalCard className="floor-plan-display-card">
      <details
        onToggle={(event) => onOpenChange(event.currentTarget.open)}
        open={isOpen}
      >
        <summary className="floor-plan-card-summary">
          <span className="floor-plan-date-block">
            <small>{date.month}</small>
            <strong>{date.day}</strong>
          </span>
          <span className="floor-plan-card-heading">
            <strong>{asset.label}</strong>
            <span>{displayedEvents.join(" · ") || "No event name listed"}</span>
          </span>
          <PortalStatusBadge
            tone={asset.archiveReason ? "neutral" : "success"}
          >
            {badge}
          </PortalStatusBadge>
          <span className="floor-plan-expand-label">
            <span className="when-closed">View plan</span>
            <span className="when-open">Close plan</span>
            <span aria-hidden="true" className="floor-plan-chevron">⌄</span>
          </span>
        </summary>
        {isOpen ? (
          <div className="floor-plan-card-body">
            {asset.specialPage ? (
              <p className="floor-plan-special-note">
                This published special page is kept separate from the main event floor map.
              </p>
            ) : (
              <>
                <div className="floor-plan-live-sync-bar">
                  <div>
                    <strong>Tripleseat live details</strong>
                    <span aria-live="polite">
                      {liveState?.status === "syncing"
                        ? "Refreshing event details from Tripleseat…"
                        : liveState?.message || "Refresh event names, times, guest counts, and reserved sections."}
                    </span>
                  </div>
                  <button
                    className="floor-plan-live-sync-button"
                    disabled={liveState?.status === "syncing"}
                    onClick={onSync}
                    type="button"
                  >
                    {liveState?.status === "syncing"
                      ? "Syncing…"
                      : "Sync live from Tripleseat"}
                  </button>
                </div>
                {liveEvents?.length ? (
                  <div className="floor-plan-event-row" aria-label="Live Tripleseat events">
                    {liveEvents.map((event) => (
                      <article
                        className="floor-plan-event-chip"
                        key={event.id}
                        style={{ "--event-color": event.color } as React.CSSProperties}
                      >
                        <strong>{event.name}</strong>
                        <span>{event.guestCount} guests · {eventTime(event)}</span>
                        <span>{event.source.rooms.join(", ") || "Reserved section not confirmed"}</span>
                      </article>
                    ))}
                  </div>
                ) : null}
              </>
            )}
            <div className="floor-plan-image-frame">
              {mapHighlights.length ? <FloorPlanDayHighlightNotice /> : null}
              {!asset.specialPage ? (
                <p className="floor-plan-special-note">
                  This static image shows the whole day. Individual-event filtering is available on saved editable Event Host plans.
                </p>
              ) : null}
              <div
                className="floor-plan-zoom-stage"
                style={{ width: `${zoom}%` }}
              >
                <div className="asset-image-stage">
                  <AssetImageWithOverlays
                    alt={`Floor plan for ${asset.label}`}
                    image={asset.image}
                    overlays={overlays}
                  />
                  <FloorPlanDayHighlights highlights={mapHighlights} />
                </div>
              </div>
            </div>
          </div>
        ) : null}
      </details>
    </PortalCard>
  );
}

export function PublishedFloorPlanCard({
  publication,
  isOpen,
  liveState: cachedLiveState,
  onOpenChange,
  onSync,
  zoom = 100,
  showPlanningStatus = false,
  highlights = [],
}: {
  publication: FloorPlanPublication;
  isOpen: boolean;
  liveState?: FloorPlanLiveState;
  onOpenChange: (open: boolean) => void;
  onSync: () => void;
  zoom?: number;
  showPlanningStatus?: boolean;
  highlights?: readonly AdminAssetOverlay[];
}) {
  const payload = latestSavedFloorPlanPayload(publication.payload, cachedLiveState?.payload);
  const liveState = cachedLiveState?.payload && payload !== cachedLiveState.payload && cachedLiveState.status !== "syncing"
    ? undefined : cachedLiveState;
  const plan = payload?.plan ?? publication.plan;
  if (!payload) return null;
  const approved = plan.status === "Approved" && !payload.incomplete;
  const bookingOnlyProjection = plan.version === 0 && plan.events.every((event) => event.tripleseatEventId.startsWith("vip-"));
  const bookingRefresh = payload.bookingRefreshedAt ?? null;
  const date = dateBlock(plan.eventDate);
  const label = new Intl.DateTimeFormat("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${plan.eventDate}T12:00:00Z`));

  return (
    <PortalCard className="floor-plan-display-card">
      <details
        onToggle={(event) => onOpenChange(event.currentTarget.open)}
        open={isOpen}
      >
        <summary className="floor-plan-card-summary">
          <span className="floor-plan-date-block">
            <small>{date.month}</small>
            <strong>{date.day}</strong>
          </span>
          <span className="floor-plan-card-heading">
            <strong>{label}</strong>
            <span>{plan.events.map((event) => event.name).join(" · ")}</span>
          </span>
          <PortalStatusBadge tone={approved ? "success" : "warning"}>
            {approved ? "Approved" : bookingOnlyProjection && !payload.incomplete ? "On Par Bookings" : payload.incomplete || showPlanningStatus ? "Not finalized" : "Saved edits"}
          </PortalStatusBadge>
          <span className="floor-plan-expand-label">
            <span className="when-closed">View plan</span>
            <span className="when-open">Close plan</span>
            <span aria-hidden="true" className="floor-plan-chevron">⌄</span>
          </span>
        </summary>
        {isOpen ? (
          <div className="floor-plan-card-body">
            <div className="floor-plan-live-sync-bar">
              <div>
                <strong>{bookingOnlyProjection ? "On Par Bookings reservation plan" : `${approved ? "Approved" : "Saved"} Event Host floor plan`}</strong>
                {bookingRefresh ? <span>On Par Bookings · {syncTime(bookingRefresh)}</span> : null}
                <span aria-live="polite">
                  {liveState?.status === "syncing"
                    ? "Refreshing On Par Bookings and Tripleseat…"
                    : liveState?.message || `Tripleseat · ${syncTime(plan.lastTripleseatSyncAt)}`}
                </span>
              </div>
              <div className="floor-plan-live-sync-actions">
                <a
                  className="floor-plan-edit-button"
                  href={`/admin/floor-plans?date=${encodeURIComponent(plan.eventDate)}`}
                >
                  Edit in Admin
                </a>
                <button
                  className="floor-plan-live-sync-button"
                  disabled={liveState?.status === "syncing"}
                  onClick={onSync}
                  type="button"
                >
                  {liveState?.status === "syncing"
                    ? "Syncing…"
                    : "Sync On Par + Tripleseat"}
                </button>
              </div>
            </div>
            <PublishedFloorPlanMap payload={payload} zoom={zoom} highlights={highlights} />
          </div>
        ) : null}
      </details>
    </PortalCard>
  );
}

export function FloorPlanDayNotesCard({ date, highlights, isOpen, onOpenChange, zoom = 100 }: {
  date: string;
  highlights: readonly AdminAssetOverlay[];
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  zoom?: number;
}) {
  const block = dateBlock(date);
  return (
    <PortalCard className="floor-plan-display-card">
      <details onToggle={(event) => onOpenChange(event.currentTarget.open)} open={isOpen}>
        <summary className="floor-plan-card-summary">
          <span className="floor-plan-date-block"><small>{block.month}</small><strong>{block.day}</strong></span>
          <span className="floor-plan-card-heading"><strong>{formatFullDate(date)}</strong><span>{highlights.map((highlight) => highlight.text).join(" · ")}</span></span>
          <PortalStatusBadge>Date-wide notes</PortalStatusBadge>
          <span className="floor-plan-expand-label"><span className="when-closed">View notes</span><span className="when-open">Close notes</span><span aria-hidden="true" className="floor-plan-chevron">⌄</span></span>
        </summary>
        {isOpen ? <div className="floor-plan-card-body">
          <FloorPlanDayHighlightNotice />
          <p>No party seating or entertainment assignments are shown on this notes-only map.</p>
          <div className="published-floor-plan-map">
            <div className="floor-plan-map-canvas" style={{ minWidth: `${9.8 * zoom}px`, width: `${zoom}%` }}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img alt={`Date-wide floor map notes for ${formatFullDate(date)}`} draggable={false} src="/floor-plans/blank-floor-map.png" />
              <div className="floor-plan-map-date"><strong>{formatFullDate(date)}</strong><span>Date-wide notes only</span></div>
              <div className="floor-plan-area-layer published-floor-plan-area-layer"><FloorPlanDayHighlights highlights={highlights} /></div>
            </div>
          </div>
        </div> : null}
      </details>
    </PortalCard>
  );
}

export function PendingFloorPlanCard({
  plan,
}: {
  plan: FloorPlanDocument;
}) {
  const date = dateBlock(plan.eventDate);
  const label = new Intl.DateTimeFormat("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${plan.eventDate}T12:00:00Z`));

  return (
    <PortalCard className="floor-plan-pending-card">
      <div className="floor-plan-card-summary">
        <span className="floor-plan-date-block">
          <small>{date.month}</small>
          <strong>{date.day}</strong>
        </span>
        <span className="floor-plan-card-heading">
          <strong>{label}</strong>
          <span>{plan.events.map((event) => event.name).join(" · ")}</span>
        </span>
        <PortalStatusBadge tone="neutral">Not finalized</PortalStatusBadge>
        <a
          className="button-link floor-plan-review-link"
          href={`/admin/floor-plans?date=${encodeURIComponent(plan.eventDate)}`}
        >
          Open in Admin
        </a>
      </div>
    </PortalCard>
  );
}

export function AwaitingApprovalSection({
  plans,
}: {
  plans: readonly FloorPlanDocument[];
}) {
  if (!plans.length) return null;

  const sortedPlans = [...plans].sort((left, right) =>
    left.eventDate.localeCompare(right.eventDate),
  );

  return (
    <details className="floor-plan-archive floor-plan-awaiting-approval">
      <summary>
        <span>
          <strong>Floor plans not finalized</strong>
        </span>
        <span className="floor-plan-awaiting-summary-meta">
          <span className="floor-plan-archive-count">
            {sortedPlans.length} plan{sortedPlans.length === 1 ? "" : "s"}
          </span>
          <span aria-hidden="true" className="floor-plan-awaiting-chevron">⌄</span>
        </span>
      </summary>
      <div className="floor-plan-awaiting-body">
        <p>{STAFF_FLOOR_PLAN_INCOMPLETE}</p>
        <div className="floor-plan-display-list">
          {sortedPlans.map((plan) => (
            <PendingFloorPlanCard key={plan.id} plan={plan} />
          ))}
        </div>
      </div>
    </details>
  );
}

export default function FloorPlansClient({
  staffView,
  savedDates = [],
  staffing = {},
  initialState,
  plans,
  publications,
  specialPages,
  today: serverToday,
  planningMonth = "2026-12",
  highlightsByDate = {},
}: {
  initialState: Pick<AdminState, "archivedAssetKeys" | "overlaysByAsset">;
  staffView?: boolean;
  savedDates?: string[] | null;
  staffing?: FloorStaff;
  plans: DateAsset[];
  publications: FloorPlanPublication[];
  specialPages: DateAsset[];
  today: string;
  planningMonth?: string;
  highlightsByDate?: Readonly<Record<string, readonly AdminAssetOverlay[]>>;
}) {
  const router = useRouter();
  const eventContext = useEventContext();
  const [today, setToday] = useState(serverToday);
  const organized = useMemo(
    () =>
      organizeFloorPlanAssets(
        plans,
        specialPages,
        today,
        initialState.archivedAssetKeys,
      ),
    [initialState.archivedAssetKeys, plans, specialPages, today],
  );
  const savedPublications = useMemo(
    () => publications.filter(
      (publication) => publication.payload,
    ),
    [publications],
  );
  const pendingPublications = useMemo(
    () => publications.filter(
      (publication) =>
        publication.plan.eventDate >= today && (publication.plan.status !== "Approved" || !publication.payload),
    ),
    [publications, today],
  );
  const allUpcoming = useMemo(
    () => buildUpcomingFloorPlanEntries(organized.upcoming, savedPublications.filter(({ plan }) => plan.eventDate >= today), Object.fromEntries(
      Object.entries(highlightsByDate).filter(([date]) => date >= today),
    )),
    [organized.upcoming, savedPublications, highlightsByDate, today],
  );
  const archived = useMemo(
    () => buildUpcomingFloorPlanEntries(
      organized.archived.filter((asset) => !savedPublications.some(({ plan }) => plan.eventDate >= today && plan.eventDate === asset.date)),
      savedPublications.filter(({ plan }) => plan.eventDate < today),
      Object.fromEntries(Object.entries(highlightsByDate).filter(([date]) => date < today)),
    ).sort((left, right) => right.date.localeCompare(left.date)),
    [organized.archived, savedPublications, highlightsByDate, today],
  );
  const archivedPending = publications.filter(({ plan, payload }) => plan.eventDate < today && !payload && !archived.some((entry) => entry.date === plan.eventDate && entry.kind !== "notes"));
  const monthPrefix = `${planningMonth}-`;
  const december = allUpcoming.filter((entry) => entry.date.startsWith(monthPrefix));
  const upcoming = allUpcoming.filter((entry) => !entry.date.startsWith(monthPrefix));
  const decemberPending = pendingPublications.filter((publication) => publication.plan.eventDate.startsWith(monthPrefix) && !publication.payload);
  const monthLabel = new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${planningMonth}-01T12:00:00Z`));
  const monthName = new Intl.DateTimeFormat("en-US", { month: "long", timeZone: "UTC" }).format(new Date(`${planningMonth}-01T12:00:00Z`));
  const focusedDate = eventContext.requestedDate ?? eventContext.selectedEvent?.date ?? null;
  const [openAssetKey, setOpenAssetKey] = useState<string | null>(
    [...allUpcoming, ...archived].find((entry) => entry.date === focusedDate)?.key ?? upcoming[0]?.key ?? null,
  );
  const [liveByDate, setLiveByDate] = useState<Record<string, FloorPlanLiveState>>({});
  const [windowSyncState, setWindowSyncState] = useState<{
    status: "idle" | "syncing" | "success" | "error";
    message: string;
  }>({ status: "idle", message: "" });
  const [planZoom, setPlanZoom] = useState(100);
  const [monthDraftState, setMonthDraftState] = useState<{ status: "idle" | "preparing" | "success" | "error"; message: string }>({ status: "idle", message: "" });
  const focusedWorkspace = Boolean(eventContext.requestedEventId);
  const focusedPayload = focusedDate ? latestSavedFloorPlanPayload(savedPublications.find((publication) => publication.plan.eventDate === focusedDate)?.payload, liveByDate[focusedDate]?.payload) : null;

  useEffect(() => {
    const date = eventContext.requestedDate ?? eventContext.selectedEvent?.date;
    if (!eventContext.ready || !date) return;
    setOpenAssetKey([...allUpcoming, ...archived].find((entry) => entry.date === date)?.key ?? null);
  }, [eventContext.ready, eventContext.requestedDate, eventContext.selectedEvent?.date, allUpcoming, archived]);

  useEffect(() => {
    setToday((current) => current > serverToday ? current : serverToday);
  }, [serverToday]);

  useEffect(() => {
    let timer: number;
    const refreshDate = () => {
      const now = new Date();
      if (document.visibilityState === "visible") {
        const currentDate = todayInEntertainmentTimeZone(now);
        setToday((current) => current > currentDate ? current : currentDate);
        if (currentDate > serverToday && navigator.onLine) router.refresh();
      }
      window.clearTimeout(timer);
      timer = window.setTimeout(refreshDate, floorPlanArchiveRefreshDelay(now));
    };
    refreshDate();
    const refreshSavedPlans = () => {
      refreshDate();
      if (document.visibilityState === "visible" && navigator.onLine && todayInEntertainmentTimeZone(new Date()) <= serverToday) router.refresh();
    };
    window.addEventListener("focus", refreshSavedPlans);
    window.addEventListener("online", refreshSavedPlans);
    document.addEventListener("visibilitychange", refreshSavedPlans);
    return () => { window.clearTimeout(timer); window.removeEventListener("focus", refreshSavedPlans); window.removeEventListener("online", refreshSavedPlans); document.removeEventListener("visibilitychange", refreshSavedPlans); };
  }, [router, serverToday]);

  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const channel = new BroadcastChannel("event-host-floor-plans");
    const entertainment = new BroadcastChannel(ENTERTAINMENT_UPDATE_CHANNEL);
    channel.addEventListener("message", () => router.refresh());
    entertainment.addEventListener("message", () => router.refresh());
    return () => { channel.close(); entertainment.close(); };
  }, [router]);

  async function handleLiveSync(date: string, staffDayVersion?: number) {
    setLiveByDate((current) => ({
      ...current,
      [date]: {
        payload: current[date]?.payload ?? null,
        status: "syncing",
        message: "",
      },
    }));
    try {
      const payload = await syncFloorPlanFromTripleseat(date, fetch, staffDayVersion);
      if (staffDayVersion !== undefined) router.refresh();
      setLiveByDate((current) => ({
        ...current,
        [date]: {
          payload,
          status: "success",
          message: staffDayVersion !== undefined ? "Tripleseat synced." : payload.incomplete ? "" : "Floor plan refreshed.",
        },
      }));
    } catch (error) {
      setLiveByDate((current) => ({
        ...current,
        [date]: {
          payload: current[date]?.payload ?? null,
          status: "error",
          message: error instanceof StaleSaveError ? error.message : STAFF_FLOOR_PLAN_REFRESH_ERROR,
        },
      }));
    }
  }

  async function handleWindowSync() {
    setWindowSyncState({ status: "syncing", message: "" });
    try {
      const result = await syncFloorPlanWindowFromTripleseat();
      const generatedPlanCount = result.floorPlans.results.filter(
        (entry) => entry.status === "generated" && entry.eventCount > 0,
      ).length;
      setWindowSyncState({
        status: "success",
        message:
          result.incomplete ? STAFF_FLOOR_PLAN_INCOMPLETE :
          `${result.eventCount} event${result.eventCount === 1 ? "" : "s"} synced · ${generatedPlanCount} floor plan${generatedPlanCount === 1 ? "" : "s"} refreshed`,
      });
    } catch (error) {
      setWindowSyncState({
        status: "error",
        message: STAFF_FLOOR_PLAN_REFRESH_ERROR,
      });
    } finally {
      // The page reads On Par Bookings independently even when Tripleseat fails.
      router.refresh();
    }
  }

  async function handlePrepareMonthDrafts() {
    if (monthDraftState.status === "preparing") return;
    setMonthDraftState({ status: "preparing", message: "Reading booked contracts and checking December drafts…" });
    try {
      const result = await prepareFloorPlanMonthDrafts(planningMonth);
      const created = result.results.filter((entry) => entry.status === "created").length;
      const updated = result.results.filter((entry) => entry.status === "updated").length;
      const skipped = result.results.filter((entry) => entry.status === "skipped").length;
      const errors = result.results.filter((entry) => entry.status === "error").length;
      const reviewDates = result.results.filter((entry) => entry.status === "needs-review" || entry.needsSeatingReview).map((entry) => entry.date);
      const summary = [`${created} draft${created === 1 ? "" : "s"} created`, ...(updated ? [`${updated} draft${updated === 1 ? "" : "s"} updated`] : []), `${skipped} date${skipped === 1 ? "" : "s"} skipped`].join(" · ");
      setMonthDraftState({ status: errors || reviewDates.length ? "error" : "success", message: errors ? STAFF_FLOOR_PLAN_INCOMPLETE : `${summary}. ${updated ? "Existing assignments were preserved." : "Existing saved plans were preserved."}${reviewDates.length ? ` Seating needs review: ${reviewDates.join("; ")}.` : ""}` });
      router.refresh();
    } catch (error) {
      setMonthDraftState({ status: "error", message: "Unable to prepare this month’s floor plans. Existing plans are unchanged." });
    }
  }

  function renderPlan(asset: FloorPlanDisplayAsset) {
    return (
      <FloorPlanCard
        asset={asset}
        isOpen={openAssetKey === asset.image}
        key={`${asset.specialPage ? "special" : "plan"}-${asset.image}`}
        liveState={liveByDate[asset.date]}
        onOpenChange={(open) => {
          setOpenAssetKey((current) =>
            open ? asset.image : current === asset.image ? null : current,
          );
        }}
        onSync={() => void handleLiveSync(asset.date)}
        overlays={initialState.overlaysByAsset[asset.image] ?? []}
        highlights={highlightsByDate[asset.date] ?? []}
        zoom={planZoom}
      />
    );
  }

  function renderUpcomingPlan(entry: (typeof upcoming)[number]) {
    if (entry.kind === "static") return renderPlan(entry.asset);
    const onOpenChange = (open: boolean) => setOpenAssetKey((current) => open ? entry.key : current === entry.key ? null : current);
    if (entry.kind === "notes") return <FloorPlanDayNotesCard date={entry.date} highlights={entry.highlights} isOpen={openAssetKey === entry.key} key={entry.key} onOpenChange={onOpenChange} zoom={planZoom} />;
    return (
      <PublishedFloorPlanCard
        isOpen={openAssetKey === entry.key}
        key={entry.key}
        liveState={liveByDate[entry.date]}
        onOpenChange={onOpenChange}
        onSync={() => void handleLiveSync(entry.date)}
        publication={entry.publication}
        showPlanningStatus={entry.date.startsWith(monthPrefix)}
        highlights={highlightsByDate[entry.date] ?? []}
        zoom={planZoom}
      />
    );
  }

  if (staffView && !focusedWorkspace) {
    return <StaffFloorPlans
      today={today}
      liveByDate={liveByDate}
      onSync={handleLiveSync}
      savedDates={savedDates}
      requestedDate={eventContext.requestedDate}
      upcoming={allUpcoming}
      archived={archived}
      pending={publications.filter(({ payload }) => !payload)}
      overlays={initialState.overlaysByAsset}
      highlights={highlightsByDate}
      staffing={staffing}
    />;
  }

  return (
    <PortalShell
      actions={
        <PortalZoomControls
          label="Floor plan zoom"
          maximum={FLOOR_PLAN_ZOOM_MAX}
          minimum={FLOOR_PLAN_ZOOM_MIN}
          onChange={setPlanZoom}
          resetValue={100}
          step={FLOOR_PLAN_ZOOM_STEP}
          value={planZoom}
        />
      }
      allowFullscreen
      mainClassName="floor-plan-page"
      sectionSubtitle="Event Host"
      sectionTitle="Floor Plans"
    >
      {focusedWorkspace ? <>
        <PortalPageHeader description="Reserved seating and entertainment for your selected event only. Use Switch Event in the header to choose another party." eyebrow="My event workspace" title="Floor Plan" />
        <p className="floor-plan-buffer-notice">Seating is reserved 1 hour before and 0.5 hour after the event. Entertainment uses booked times only, with no buffer.</p>
        {!eventContext.ready ? <p role="status">Loading the selected event floor plan…</p> : <SelectedEventFloorPlan date={focusedDate} eventId={eventContext.requestedEventId!} payload={focusedPayload} zoom={planZoom} highlights={focusedDate ? highlightsByDate[focusedDate] ?? [] : []} />}
      </> : <>
      <PortalPageHeader
        aside={
          <div className="portal-status-row">
            <button
              className="floor-plan-live-sync-button"
              disabled={windowSyncState.status === "syncing"}
              onClick={() => void handleWindowSync()}
              type="button"
            >
              {windowSyncState.status === "syncing"
                ? "Syncing…"
                : "Sync On Par + Tripleseat"}
            </button>
            {windowSyncState.message ? (
              <PortalStatusBadge
                tone={windowSyncState.status === "success" ? "success" : "warning"}
              >
                {windowSyncState.message}
              </PortalStatusBadge>
            ) : null}
            <PortalStatusBadge tone="success">
              {upcoming.length} upcoming
            </PortalStatusBadge>
            {pendingPublications.length ? (
              <PortalStatusBadge tone="warning">
                {pendingPublications.length} not finalized
              </PortalStatusBadge>
            ) : null}
            <PortalStatusBadge>
              {archived.length + archivedPending.length} archived loaded
            </PortalStatusBadge>
            <PortalStatusBadge>View only</PortalStatusBadge>
          </div>
        }
        description="Each date starts with all parties. Click an event name on its map to see only that party, or choose Show all events to restore the day."
        eyebrow="Event Operations"
        title="Floor Plans"
      />

      <section aria-labelledby="upcoming-floor-plans" className="floor-plan-group">
        <p className="floor-plan-buffer-notice">Seating is reserved 1 hour before and 0.5 hour after the event. Entertainment uses its booked times only, with no buffer. Displayed event times stay unchanged.</p>
        <div className="floor-plan-group-heading">
          <div>
            <span className="portal-eyebrow">Current workspace</span>
            <h2 id="upcoming-floor-plans">Upcoming floor plans</h2>
          </div>
          <p>Plans are ordered by the next event date.</p>
        </div>
        {upcoming.length ? (
          <div className="floor-plan-display-list">
            {upcoming.map(renderUpcomingPlan)}
          </div>
        ) : (
          <PortalCard className="floor-plan-empty-card">
            {december.length || decemberPending.length ? `${monthLabel} plans are in the separate folder below.` : "No upcoming floor plans are available yet. Past plans are retained in the archive below."}
          </PortalCard>
        )}
      </section>

      <details
        className="floor-plan-archive floor-plan-planning-month"
        open={Boolean(focusedDate && focusedDate >= today && focusedDate.startsWith(monthPrefix))}
      >
        <summary>
          <span>
            <span className="portal-eyebrow">Advance planning</span>
            <strong>{monthLabel} floor plans</strong>
          </span>
          <span className="floor-plan-archive-count">{december.length + decemberPending.length} plan{december.length + decemberPending.length === 1 ? "" : "s"}</span>
        </summary>
        <div className="floor-plan-display-list">
          <p>{monthLabel} plans stay separate from upcoming events. Confirm any unfinished plan with a manager before use.</p>
          <div className="floor-plan-live-sync-bar">
            <div><strong>Prepare December drafts</strong><span>Creates missing drafts. With Admin access, it also fills missing seating on eligible drafts without moving existing assignments or changing entertainment and approvals.</span></div>
            <button className="floor-plan-live-sync-button" disabled={monthDraftState.status === "preparing"} onClick={() => void handlePrepareMonthDrafts()} type="button">{monthDraftState.status === "preparing" ? `Preparing ${monthName} drafts…` : `Prepare ${monthName} drafts`}</button>
          </div>
          {monthDraftState.message ? <p className={`floor-plan-live-sync-message${monthDraftState.status === "error" ? " is-error" : ""}`} role="status" aria-live="polite">{monthDraftState.message}</p> : null}
          {december.map(renderUpcomingPlan)}
          {decemberPending.map((publication) => <PendingFloorPlanCard key={publication.plan.id} plan={publication.plan} />)}
          {!december.length && !decemberPending.length ? <PortalCard className="floor-plan-empty-card">No {monthLabel} floor plans have been prepared yet.</PortalCard> : null}
        </div>
      </details>

      <details
        className="floor-plan-archive"
        open={Boolean(eventContext.requestedDate && eventContext.requestedDate < today)}
      >
        <summary>
          <span>
            <span className="portal-eyebrow">Past events</span>
            <strong>Floor-plan archive</strong>
          </span>
          <span className="floor-plan-archive-count">
            {archived.length + archivedPending.length} loaded plan{archived.length + archivedPending.length === 1 ? "" : "s"}
          </span>
        </summary>
        <div className="floor-plan-display-list">
          <p>Past dates move here automatically at midnight Eastern. Saved layouts, notes, and edits are retained. This folder lists loaded plans; choose an older date to open its saved plan.</p>
          <form action="/floor-plans" method="get" className="floor-plan-live-sync-bar">
            <label>Archived floor-plan date <input aria-label="Archived floor-plan date" type="date" name="date" max={addCalendarDays(today, -1)} defaultValue={eventContext.requestedDate && eventContext.requestedDate < today ? eventContext.requestedDate : addCalendarDays(today, -1)} required /></label>
            <button className="floor-plan-live-sync-button" type="submit">Open archived date</button>
          </form>
          {[
            ...archived.map((entry) => ({ date: entry.date, view: renderUpcomingPlan(entry) })),
            ...archivedPending.map(({ plan }) => ({ date: plan.eventDate, view: <PendingFloorPlanCard key={plan.id} plan={plan} /> })),
          ].sort((left, right) => right.date.localeCompare(left.date)).map(({ view }) => view)}
          {!archived.length && !archivedPending.length ? <PortalCard className="floor-plan-empty-card">No past floor plans are loaded. Choose a past date to open a saved plan.</PortalCard> : null}
        </div>
      </details>

      <AwaitingApprovalSection
        plans={pendingPublications.filter((publication) => !publication.plan.eventDate.startsWith(monthPrefix)).map((publication) => publication.plan)}
      />
      </>}
    </PortalShell>
  );
}
