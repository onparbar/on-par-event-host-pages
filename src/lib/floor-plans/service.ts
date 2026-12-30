import {
  EntertainmentSyncError,
  getEntertainmentDay,
  syncEntertainmentDay,
  updateEntertainmentReservation,
  requiresTripleseatReconnect,
} from "@/lib/entertainment/sync";
import { validEntertainmentInterval } from "@/lib/entertainment/domain";
import { readSavedEntertainmentDay } from "@/lib/entertainment/saved-day";
import {
  deterministicEventColor,
  isHexColor,
} from "@/lib/entertainment/resources";
import {
  addCalendarDays,
  formatClock,
  parseTimeRange,
  isValidEntertainmentDate,
  todayInEntertainmentTimeZone,
} from "@/lib/entertainment/time";
import { TRIPLESEAT_RECONNECT_WARNING, type EntertainmentReservation, type SourceRefreshResult } from "@/lib/entertainment/types";
import { buildEventPlan } from "@/lib/event-plans/domain";
import { getEventPlanStorage, type EventPlanStorage, type EventPlanWindow, type StoredEventPlan } from "@/lib/event-plans/storage";
import { syncEventPlanWindow, syncSingleEventPlan, type EventPlanSyncOptions } from "@/lib/event-plans/sync";
import type {
  EventPlan,
  TripleseatEventPlanSource,
} from "@/lib/event-plans/types";
import {
  VipPrepClient,
  isActiveVipPrepReservation,
  type VipPrepReservation,
  vipPrepExternalId,
  numericVipEventId,
} from "@/lib/vip-prep/client";
import { inactiveVipIsNewer, KNOWN_INACTIVE_VIP_WARNING, knownInactiveVipBookings } from "@/lib/vip-prep/known-inactive";
import { isDecemberOwnerHoldVip } from "@/lib/vip-prep/owner-holds";
import {
  confirmedContractDatesInWindow,
  confirmedContractEventPlans,
  confirmedContractEventPlanSourcesForDate,
  eventMatchesConfirmedContract,
  sourceIsAtLeastAsNew,
} from "@/lib/confirmed-contract-events";
import { resolveAreaAlias } from "./configuration/aliases";
import { AREA_PREFERENCES, selectEntertainmentResources } from "./configuration/adjacency";
import {
  distinctFloorPlanEventColor,
  ensureDistinctFloorPlanEventColors,
  floorPlanEventColorsAreDistinct,
} from "./configuration/colors";
import { floorPlanSeatingAreaEligible, getFloorPlanArea, requiredFoodTableCount } from "./configuration/areas";
import { detectFloorPlanConflicts, timeRangesOverlap } from "./conflicts";
import {
  entertainmentReservationMatchesFloorPlanEvent,
  floorPlanEventSourceIds,
} from "./identity";
import {
  resolveFloorPlanSourceRows,
  type FloorPlanSourceRow,
} from "./source-resolution";
import {
  generateFloorPlanReservations,
  generateFloorPlanReservationProposal,
  reservationAllowedForFloorPlanEvent,
  reservationForCurrentFloorPlanEvent,
  isVipOnlyFloorPlanEvent,
} from "./generator";
import { reservationTimingSource, sameReservationInterval } from "./reservation-state";
import { floorPlanPlanningMonthRange, floorPlanPublicationDates } from "./publication";
import { seatingCoverageMessage, summarizeEventSeating } from "./seating-summary";
import { floorPlanStatusAfterSourceChange } from "./lifecycle";
import { isDecemberOwnerHoldFloorPlanEvent, isProtectedFloorPlanAssignment, projectDecemberOwnerHoldFloorPlanVisibility, withoutDecemberOwnerHoldFloorPlanEvents } from "./owner-holds";
import { floorPlanStorageAtVersion, getFloorPlanStorage, type FloorPlanStorage } from "./storage";
import { StaleSaveError } from "@/lib/stale-save";
import {
  FLOOR_PLAN_RULE_VERSION,
  type FloorPlanDayPayload,
  type FloorPlanDocument,
  type FloorPlanEvent,
  type FloorPlanGenerationMode,
  type FloorPlanReservation,
  type FloorPlanRevision,
  type FloorPlanStatus,
  type FloorPlanSourceChange,
} from "./types";
import { hasBlockingValidationFailures, validateFloorPlan } from "./validator";

type UnknownRecord = Record<string, unknown>;

function asRecord(value: unknown): UnknownRecord | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as UnknownRecord)
    : null;
}

function sourceValue(row: UnknownRecord | null, key: string) {
  const value = row?.[key];
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function sourceBoolean(row: UnknownRecord | null, key: string) {
  return row?.[key] === true;
}

function sourceRooms(row: UnknownRecord | null, fallback: readonly string[]) {
  return Array.isArray(row?.rooms)
    ? row!.rooms.filter((value): value is string => typeof value === "string")
    : [...fallback];
}

function sourceStrings(row: UnknownRecord | null, key: string) {
  return Array.isArray(row?.[key])
    ? row![key].filter((value): value is string => typeof value === "string")
    : [];
}

function timeRange(plan: EventPlan, source: UnknownRecord | null) {
  const startAt = sourceValue(source, "eventStartAt");
  const endAt = sourceValue(source, "eventEndAt");
  if (startAt && endAt && Date.parse(endAt) > Date.parse(startAt)) {
    return { startAt, endAt };
  }
  return parseTimeRange(plan.time, plan.date) ?? { startAt: null, endAt: null };
}

function normalizedFloorPlanEvent(
  floorPlanId: string,
  plan: EventPlan,
  sourceSnapshot: UnknownRecord | null,
  index: number,
  usedColors: readonly string[],
  sourceEventId = String(plan.id),
): FloorPlanEvent {
  const rooms = sourceRooms(sourceSnapshot, plan.rooms);
  const contractedAreaIds = [...new Set(rooms.flatMap((room) => resolveAreaAlias(room) ?? []))];
  const unresolvedAreaNames = rooms.filter((room) => !resolveAreaAlias(room));
  const range = timeRange(plan, sourceSnapshot);
  const status = sourceValue(sourceSnapshot, "status") ?? "Definite";
  const fullBuyout =
    sourceBoolean(sourceSnapshot, "fullBuyout") ||
    contractedAreaIds.includes("facility") ||
    /full\s+(?:building|facility)?\s*buyout/i.test(status);
  const sourceEventIds = [
    ...new Set([
      sourceEventId,
      ...sourceStrings(sourceSnapshot, "sourceEventIds"),
    ]),
  ];
  const verifiedSourceEventIds = sourceStrings(sourceSnapshot, "verifiedSourceEventIds");
  const onParBookingAreaIds = sourceStrings(
    sourceSnapshot,
    "onParBookingRooms",
  ).flatMap((room) => resolveAreaAlias(room) ?? []);
  return {
    id: `floor-plan-event-${sourceEventId.startsWith("vip-") ? sourceEventId : plan.id}`,
    floorPlanId,
    tripleseatEventId: sourceEventId,
    name: plan.name,
    status,
    guestCount: plan.guest_count,
    startAt: range.startAt,
    endAt: range.endAt,
    contractedAreaIds,
    unresolvedAreaNames,
    color: distinctFloorPlanEventColor(
      isHexColor(plan.color) ? plan.color : null,
      index,
      usedColors,
    ),
    beoLastModifiedAt:
      sourceValue(sourceSnapshot, "sourceUpdatedAt") ??
      plan.source_updated_at ??
      null,
    fullBuyout,
    source: {
      rooms,
      ...(sourceEventIds.length > 1 ? { sourceEventIds } : {}),
      ...(verifiedSourceEventIds.length ? { verifiedSourceEventIds } : {}),
      ...(sourceSnapshot?.onParBooking && asRecord(sourceSnapshot.onParBooking) ? { onParBooking: sourceSnapshot.onParBooking as NonNullable<FloorPlanEvent["source"]["onParBooking"]> } : {}),
      ...(onParBookingAreaIds.length > 0 ? { onParBookingAreaIds } : {}),
      ...(typeof sourceSnapshot?.vipExtraCount === "number" ? { vipExtraCount: sourceSnapshot.vipExtraCount } : {}),
      food: [...plan.food],
      entertainment: plan.entertainment.map((item) => ({ ...item })),
      operationalNotes: (plan.operational_notes ?? []).map((note) => ({
        sourceId: note.sourceId,
        sourceUpdatedAt: note.sourceUpdatedAt,
        text: note.text,
      })),
      reviewReasons: [...(plan.review_reasons ?? [])],
    },
  };
}

function vipEventPlan(reservation: VipPrepReservation): EventPlan {
  const externalId = vipPrepExternalId(reservation);
  const date = new Date(`${reservation.operatingDate}T12:00:00Z`);
  return {
    id: numericVipEventId(externalId),
    name: reservation.eventName,
    date: reservation.operatingDate,
    day: new Intl.DateTimeFormat("en-US", { weekday: "long", timeZone: "UTC" }).format(date),
    time: `${formatClock(reservation.startAt)} - ${formatClock(reservation.endAt)}`,
    guest_count: reservation.partySize,
    rooms: [reservation.resource.name],
    color: deterministicEventColor(externalId),
    food: reservation.foodPrep.map((item) => `${item.quantity} ${item.label}`),
    drink_options: [],
    entertainment: [],
    verification_status: "Paid VIP reservation imported from the read-only VIP Prep API.",
    needs_review: false,
    review_reasons: [],
    tripleseat_booking_id: reservation.confirmationCode,
    source_updated_at: reservation.updatedAt,
    synced_at: new Date().toISOString(),
  };
}

type FloorPlanReadOptions = { vipPrepClient?: Pick<VipPrepClient, "configured" | "fetchRange">; readOnly?: boolean; refreshedTripleseatAt?: string; includeRevisions?: boolean; eventPlanStorage?: Pick<EventPlanStorage, "plansForWindow" | "getSyncState"> };

async function sourceEventsForDate(date: string, options: FloorPlanReadOptions = {}) {
  const eventPlanStorage = options.eventPlanStorage ?? getEventPlanStorage();
  const vipPrepClient = options.vipPrepClient ?? new VipPrepClient();
  let stored: Awaited<ReturnType<typeof eventPlanStorage.plansForWindow>> = [];
  let sourceWindowWasSynchronized = false;
  let lastSuccessfulSyncAt: string | null = null;
  let synchronizedWindow: { startDate: string; endDate: string } | null = null;
  const warnings: string[] = [];
  try {
    const [rows, syncState] = await Promise.all([
      eventPlanStorage.plansForWindow({ startDate: date, endDate: date }),
      eventPlanStorage.getSyncState(),
    ]);
    stored = rows;
    lastSuccessfulSyncAt = syncState?.lastSuccessfulSyncAt ?? null;
    sourceWindowWasSynchronized = Boolean(
      syncState?.status === "success" &&
      syncState.windowStart <= date &&
      syncState.windowEnd >= date,
    );
    synchronizedWindow = syncState
      ? {
          startDate: syncState.windowStart,
          endDate: syncState.windowEnd,
        }
      : null;
  } catch {
    if (options.refreshedTripleseatAt) throw new Error("The refreshed Tripleseat event plans could not be loaded.");
    warnings.push("Tripleseat source could not be loaded; its saved floor-plan assignments are retained.");
  }
  if (options.refreshedTripleseatAt) {
    sourceWindowWasSynchronized = true;
    lastSuccessfulSyncAt = options.refreshedTripleseatAt;
    synchronizedWindow = { startDate: date, endDate: date };
  }
  const tripleseatRows: FloorPlanSourceRow[] = stored.length
    ? stored.map((row) => ({
        plan: buildEventPlan(
          structuredClone(row.sourceSnapshot) as unknown as TripleseatEventPlanSource,
          [],
        ),
        source: asRecord(row.sourceSnapshot),
        sourceEventId: row.eventId,
      }))
    : [];
  let vipPayload: Awaited<ReturnType<VipPrepClient["fetchRange"]>> | null = null;
  let knownInactiveVipIds = new Set<string>();
  let knownInactiveVipObservations = new Map<string, string>();
  if (vipPrepClient.configured) {
    try { vipPayload = await vipPrepClient.fetchRange(date, date); }
    catch {
      warnings.push("On Par Bookings is unavailable; its last saved VIP floor-plan assignments remain visible unless known inactive.");
      const inactive = await knownInactiveVipBookings(date);
      knownInactiveVipIds = inactive.ids;
      knownInactiveVipObservations = inactive.observations;
      warnings.push(...inactive.warnings);
    }
  }
  const vipRows: FloorPlanSourceRow[] = (
    vipPayload?.reservations ?? []
  ).filter((reservation) => isActiveVipPrepReservation(reservation) && !isDecemberOwnerHoldVip({
    operatingDate: reservation.operatingDate, eventName: reservation.eventName, sourceEventId: vipPrepExternalId(reservation),
    linkedTripleseatEventIds: reservation.linkedTripleseatEventIds, foodCount: reservation.foodPrep.length, extraCount: reservation.extras.length,
  })).map((reservation) => ({
    plan: vipEventPlan(reservation),
    source: {
      status: "DEFINITE",
      rooms: [reservation.resource.name],
      eventStartAt: reservation.startAt,
      eventEndAt: reservation.endAt,
      sourceUpdatedAt: reservation.updatedAt,
      sourceSystem: "vip-prep",
      vipExtraCount: reservation.extras.length,
      linkedTripleseatEventIds: reservation.linkedTripleseatEventIds ?? [],
      onParBooking: {
        reservationId: reservation.id, confirmationCode: reservation.confirmationCode,
        sourceUpdatedAt: reservation.updatedAt, refreshedAt: vipPayload!.generatedAt,
        linkedTripleseatEventIds: reservation.linkedTripleseatEventIds ?? [],
      },
    } satisfies UnknownRecord,
    sourceEventId: vipPrepExternalId(reservation),
  }));
  const liveRows = [...tripleseatRows, ...vipRows];
  const confirmedRows = confirmedContractEventPlanSourcesForDate(
    date,
    lastSuccessfulSyncAt,
    synchronizedWindow,
  )
    .filter(
      (row) =>
        !liveRows.some((candidate) =>
          !candidate.sourceEventId.startsWith("vip-") && eventMatchesConfirmedContract(
            candidate.plan.date,
            candidate.plan.name,
            row.plan.date,
            row.plan.name,
          ) &&
          sourceIsAtLeastAsNew(
            candidate.plan.source_updated_at,
            row.plan.source_updated_at,
          ),
        ),
    )
    .map((row) => ({
      plan: row.plan,
      source: asRecord(row.source),
      sourceEventId: row.sourceEventId,
    }));
  const rows = resolveFloorPlanSourceRows([
    ...liveRows.filter(
      (candidate) =>
        !confirmedRows.some((confirmed) =>
          !candidate.sourceEventId.startsWith("vip-") && eventMatchesConfirmedContract(
            candidate.plan.date,
            candidate.plan.name,
            confirmed.plan.date,
            confirmed.plan.name,
          ),
        ),
    ),
    ...confirmedRows,
  ]);
  return {
    warnings,
    knownInactiveVipIds,
    knownInactiveVipObservations,
    vipAuthoritative: vipPayload !== null,
    tripleseatAuthoritative: stored.length > 0 || sourceWindowWasSynchronized,
    rows: rows.filter(
      (row) =>
        sourceValue(row.source, "status")?.toUpperCase() === "DEFINITE" ||
        sourceBoolean(row.source, "fullBuyout") ||
        /full\s+(?:building|facility)?\s*buyout/i.test(
          sourceValue(row.source, "status") ?? "",
        ) ||
        sourceValue(row.source, "sourceSystem") === "contract-evidence",
    ),
    sourceRowCount:
      vipPayload !== null || knownInactiveVipIds.size > 0 || stored.length + vipRows.length + confirmedRows.length > 0 ||
      sourceWindowWasSynchronized
        ? 1
        : 0,
  };
}

function createPlan(date: string, events: FloorPlanEvent[]) {
  const now = new Date().toISOString();
  const id = `floor-plan-${date}`;
  return {
    id,
    eventDate: date,
    status: "Draft" as const,
    version: 0,
    ruleVersion: FLOOR_PLAN_RULE_VERSION,
    lastTripleseatSyncAt: null,
    createdAt: now,
    updatedAt: now,
    approvedAt: null,
    approvedBy: null,
    events: events.map((event) => ({ ...event, floorPlanId: id })),
    reservations: [],
  } satisfies FloorPlanDocument;
}

function sourceChanged(previous: FloorPlanEvent, current: FloorPlanEvent) {
  const sourceFacts = (event: FloorPlanEvent) => {
    const { floorPlanChanges: _changes, seatingGenerationIssues: _issues, lastTripleseatRefreshAt: _refreshedAt, staffLayoutSavedAt: _staffLayoutSavedAt, onParBooking, ...source } = event.source;
    if (!onParBooking) return source;
    const { refreshedAt: _refreshed, ...bookingFacts } = onParBooking;
    return { ...source, onParBooking: bookingFacts };
  };
  return JSON.stringify({
    guestCount: previous.guestCount,
    startAt: previous.startAt,
    endAt: previous.endAt,
    contractedAreaIds: previous.contractedAreaIds,
    unresolvedAreaNames: previous.unresolvedAreaNames,
    source: sourceFacts(previous),
    status: previous.status,
    fullBuyout: previous.fullBuyout,
    beoLastModifiedAt: previous.beoLastModifiedAt,
  }) !== JSON.stringify({
    guestCount: current.guestCount,
    startAt: current.startAt,
    endAt: current.endAt,
    contractedAreaIds: current.contractedAreaIds,
    unresolvedAreaNames: current.unresolvedAreaNames,
    source: sourceFacts(current),
    status: current.status,
    fullBuyout: current.fullBuyout,
    beoLastModifiedAt: current.beoLastModifiedAt,
  });
}

async function savedStaffLayoutAt(plan: FloorPlanDocument | null, storage: FloorPlanStorage) {
  if (!plan) return null;
  const marker = plan.events.map((event) => event.source.staffLayoutSavedAt).find((value) => value && Number.isFinite(Date.parse(value)));
  if (marker) return marker;
  if (plan.approvedAt || ["Approved", "Updated After Approval", "Completed", "Archived"].includes(plan.status)) return plan.updatedAt;
  if (plan.reservations.some((row) => isProtectedFloorPlanAssignment(row) || row.customGeometry)) return plan.updatedAt;
  try {
    if (storage.lastStaffLayoutSave) return await storage.lastStaffLayoutSave(plan.id);
    const revision = (await storage.revisions(plan.id)).find((entry) => entry.description.startsWith("Saved floor-plan edits."));
    return revision?.changedAt ?? null;
  } catch {
    // An unavailable audit trail cannot prove that a saved layout is untouched.
    return plan.updatedAt;
  }
}

function contractSeatingChanges(previous: FloorPlanEvent, current: FloorPlanEvent): FloorPlanSourceChange[] {
  const changes: FloorPlanSourceChange[] = [];
  const add = (field: FloorPlanSourceChange["field"], previousValue: string, currentValue: string, message: string) => {
    if (previousValue !== currentValue) changes.push({ eventId: current.id, field, previousValue, currentValue, message });
  };
  add("guestCount", String(previous.guestCount), String(current.guestCount), `Guest count changed from ${previous.guestCount} to ${current.guestCount}; review full-event seating capacity.`);
  const areaNames = (event: FloorPlanEvent) => [...event.contractedAreaIds.map((id) => getFloorPlanArea(id)?.name ?? id), ...event.unresolvedAreaNames].sort().join(", ");
  add("contractedArea", areaNames(previous), areaNames(current), `Contracted area changed from ${areaNames(previous) || "not listed"} to ${areaNames(current) || "not listed"}; existing staff choices are retained for review.`);
  const interval = (event: FloorPlanEvent) => [event.startAt, event.endAt].map((time) => time && Number.isFinite(Date.parse(time))
    ? new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(time)) : "not listed").join(" – ");
  if (!sameReservationInterval(previous, current)) {
    add("eventTime", interval(previous), interval(current), `Event time changed from ${interval(previous)} to ${interval(current)}. Event-following holds move; explicit seating-time overrides stay fixed and require coverage review.`);
  }
  const foodCount = (event: FloorPlanEvent) => isVipOnlyFloorPlanEvent(event) ? 0 : requiredFoodTableCount(event.guestCount);
  add("foodTables", String(foodCount(previous)), String(foodCount(current)), `Food-table requirement changed from ${foodCount(previous)} to ${foodCount(current)}.`);
  const activities = (event: FloorPlanEvent) => event.source.entertainment.map((item) =>
    [item.name, item.quantity, item.time, item.duration].filter(Boolean).join(" · ")).sort().join("; ");
  add("entertainment", activities(previous), activities(current), "Contract entertainment changed. Review the saved schedule and any protected assignments.");
  return changes;
}

export function reservationsForReconciledFloorPlanEvents(
  saved: FloorPlanDocument,
  currentEvents: readonly FloorPlanEvent[],
) {
  const savedEventsById = new Map(
    saved.events.map((event) => [event.id, event]),
  );
  const retainedByAssignment = new Map<string, FloorPlanReservation>();
  for (const reservation of saved.reservations) {
    const savedEvent = savedEventsById.get(reservation.floorPlanEventId);
    const staffLayout = Boolean(savedEvent?.source.staffLayoutSavedAt);
    if (
      !staffLayout &&
      savedEvent &&
      !reservationAllowedForFloorPlanEvent(savedEvent, reservation)
    ) {
      continue;
    }
    const compatible = (candidate: FloorPlanEvent) =>
      staffLayout || reservationAllowedForFloorPlanEvent(candidate, {
        ...reservation,
        floorPlanEventId: candidate.id,
      });
    const containsReservationArea = (candidate: FloorPlanEvent) => {
      const area = getFloorPlanArea(reservation.areaId);
      return candidate.contractedAreaIds.includes(reservation.areaId) ||
        Boolean(
          area?.parentAreaId &&
            candidate.contractedAreaIds.includes(area.parentAreaId),
        );
    };
    const exactEvents = currentEvents.filter(
      (candidate) =>
        candidate.id === reservation.floorPlanEventId && compatible(candidate),
    );
    const aliasEvents = savedEvent
      ? currentEvents.filter(
          (candidate) =>
            floorPlanEventsShareSource(candidate, savedEvent) &&
            compatible(candidate),
        )
      : [];
    if (staffLayout && exactEvents.length !== 1) {
      retainedByAssignment.set(`${reservation.floorPlanEventId}:staff:${reservation.id}`, reservation);
      continue;
    }
    const event = staffLayout ? exactEvents[0] :
      exactEvents.find(containsReservationArea) ??
      aliasEvents.find(containsReservationArea) ??
      exactEvents[0] ??
      aliasEvents[0];
    if (!event) continue;
    const followsChangedEvent = savedEvent && !sameReservationInterval(savedEvent, event);
    const timingSource = savedEvent ? reservationTimingSource(reservation, savedEvent) : reservation.timingSource;
    const retained = {
      ...reservation,
      floorPlanEventId: event.id,
      ...(followsChangedEvent ? {
        timingSource,
        ...(timingSource === "event-default" ? { changeDetails: { fields: ["startAt", "endAt"], reason: "Contract event time changed; seating follows the event while physical placement is preserved." } } : {}),
      } : {}),
    };
    const retainPreviousInterval = !followsChangedEvent && event.source.floorPlanChanges?.some((change) =>
      change.field === "eventTime" && change.assignmentsReconciled === false);
    const current = retainPreviousInterval ? retained : staffLayout
      ? timingSource === "staff-override" ? retained : { ...retained, startAt: event.startAt, endAt: event.endAt }
      : reservationForCurrentFloorPlanEvent(event, retained);
    if (!current) continue;
    const key = staffLayout || current.reservationType === "custom"
      ? `${event.id}:custom:${current.id}`
      : `${event.id}:${current.areaId}:${current.reservationType}`;
    const existing = retainedByAssignment.get(key);
    if (!existing || (!existing.lockedByUser && current.lockedByUser)) {
      retainedByAssignment.set(key, current);
    }
  }
  return [...retainedByAssignment.values()];
}

function floorPlanEventsShareSource(
  left: FloorPlanEvent,
  right: FloorPlanEvent,
) {
  // Historical trace IDs can preserve a staff draft while old merged rows split;
  // they are not verification for merging bookings or matching entertainment.
  const traceIds = (event: FloorPlanEvent) => [event.tripleseatEventId, ...(event.source.sourceEventIds ?? []), ...(event.source.verifiedSourceEventIds ?? [])];
  const leftIds = new Set(traceIds(left));
  return traceIds(right).some((id) => leftIds.has(id));
}

export function floorPlanEventsWithSavedIdentity(
  currentEvents: readonly FloorPlanEvent[],
  savedEvents: readonly FloorPlanEvent[],
) {
  const matchedSavedIndexes = new Set<number>();
  const previousByCurrentIndex = new Map<number, FloorPlanEvent>();

  const uniqueSavedId = (event: FloorPlanEvent) => savedEvents.filter((candidate) => candidate.id === event.id).length === 1;
  for (const [currentIndex, current] of currentEvents.entries()) {
    const candidates = savedEvents.map((event, index) => ({ event, index })).filter(
      ({ event, index }) =>
        uniqueSavedId(event) &&
        !matchedSavedIndexes.has(index) &&
        event.tripleseatEventId === current.tripleseatEventId,
    );
    if (candidates.length !== 1) continue;
    const savedIndex = candidates[0].index;
    matchedSavedIndexes.add(savedIndex);
    previousByCurrentIndex.set(currentIndex, savedEvents[savedIndex]);
  }
  for (const [currentIndex, current] of currentEvents.entries()) {
    if (previousByCurrentIndex.has(currentIndex)) continue;
    const currentIds = floorPlanEventSourceIds(current);
    const candidates = savedEvents.map((event, index) => ({ event, index })).filter(
      ({ event, index }) =>
        uniqueSavedId(event) &&
        !matchedSavedIndexes.has(index) &&
        [...floorPlanEventSourceIds(event)].some((id) => currentIds.has(id)),
    );
    if (candidates.length !== 1) continue;
    const savedIndex = candidates[0].index;
    const matchingCurrent = currentEvents.filter((event) => [...floorPlanEventSourceIds(event)].some((id) => floorPlanEventSourceIds(savedEvents[savedIndex]).has(id)));
    if (matchingCurrent.length !== 1) continue;
    matchedSavedIndexes.add(savedIndex);
    previousByCurrentIndex.set(currentIndex, savedEvents[savedIndex]);
  }

  // A new booking can sort ahead of a saved party. Reserve staff colors first,
  // including for temporarily unconfirmed parties retained for review.
  const staffColors = savedEvents.filter((event) => event.source.staffLayoutSavedAt && isHexColor(event.color))
    .map((event) => event.color);
  const reconciled: FloorPlanEvent[] = [];
  for (const [index, current] of currentEvents.entries()) {
    const previous = previousByCurrentIndex.get(index);
    const used = reconciled.map((event) => event.color);
    const color = distinctFloorPlanEventColor(
      previous && isHexColor(previous.color) ? previous.color : current.color,
      index,
      previous?.source.staffLayoutSavedAt ? used : [...used, ...staffColors],
    );
    reconciled.push(
      previous ? { ...current, id: previous.id, color } : { ...current, color },
    );
  }
  return reconciled;
}

/** Live booked VIP holds are a read projection, not staff arrival or a Save. */
export function projectVipFloorPlanReservations(plan: FloorPlanDocument) {
  const reservations = [...plan.reservations];
  for (const event of plan.events) {
    if (event.source.staffLayoutSavedAt) continue;
    if (!event.tripleseatEventId.startsWith("vip-") || !event.source.onParBooking) continue;
    for (const areaId of event.source.onParBookingAreaIds ?? event.contractedAreaIds) {
      if (!["vip-1", "vip-2"].includes(areaId)) continue;
      if (reservations.some((row) => row.floorPlanEventId === event.id && row.areaId === areaId && row.reservationType === "room" && sameReservationInterval(row, event))) continue;
      const canonicalId = `${event.id}:room:${areaId}`;
      const id = reservations.some((row) => row.id === canonicalId) ? `vip-source:${canonicalId}` : canonicalId;
      reservations.push({ id, floorPlanEventId: event.id, areaId, reservationType: "room", startAt: event.startAt, endAt: event.endAt,
        label: getFloorPlanArea(areaId)?.shortLabel ?? areaId, source: "generated", lockedByUser: false, timingSource: "event-default" });
    }
  }
  return { ...plan, reservations };
}

async function reconciledPlan(date: string, storage: FloorPlanStorage, options: FloorPlanReadOptions = {}) {
  const [savedDocument, sourceResult] = await Promise.all([
    storage.get(date),
    sourceEventsForDate(date, options),
  ]);
  const staffLayoutSavedAt = await savedStaffLayoutAt(savedDocument, storage);
  const saved = savedDocument ? withoutDecemberOwnerHoldFloorPlanEvents(staffLayoutSavedAt
    ? { ...savedDocument, events: savedDocument.events.map((event) => ({ ...event, source: { ...event.source, staffLayoutSavedAt } })) }
    : savedDocument) : null;
  const finish = (plan: FloorPlanDocument) => ({ ...projectVipFloorPlanReservations(plan), sourceWarnings: sourceResult.warnings });
  if (saved?.events.some((event, index) => saved.events.findIndex((candidate) => candidate.id === event.id) !== index)) {
    sourceResult.warnings.push("Saved floor-plan event identities are duplicated. Canonical booking identities are shown; ambiguous historical staff assignments require review.");
  }
  const sourceRows = sourceResult.rows;
  const planId = saved?.id ?? `floor-plan-${date}`;
  const normalizedEvents: FloorPlanEvent[] = [];
  for (const [index, row] of sourceRows.entries()) {
    normalizedEvents.push(
      normalizedFloorPlanEvent(
        planId,
        row.plan,
        row.source,
        index,
        normalizedEvents.map((event) => event.color),
        row.sourceEventId,
      ),
    );
  }
  for (const event of saved?.events ?? []) {
    // The planning exception must not silently remove an explicit staff assignment.
    if (isDecemberOwnerHoldFloorPlanEvent(event, date)) {
      if (!normalizedEvents.some((candidate) => candidate.tripleseatEventId === event.tripleseatEventId)) normalizedEvents.push(event);
      continue;
    }
    const vip = event.tripleseatEventId.startsWith("vip-");
    if (vip && inactiveVipIsNewer(sourceResult.knownInactiveVipObservations, event.tripleseatEventId,
      event.source.onParBooking?.refreshedAt ?? event.beoLastModifiedAt)) {
      if (!sourceResult.warnings.includes(KNOWN_INACTIVE_VIP_WARNING)) sourceResult.warnings.push(KNOWN_INACTIVE_VIP_WARNING);
      continue;
    }
    if (vip ? sourceResult.vipAuthoritative : sourceResult.tripleseatAuthoritative) continue;
    if (!normalizedEvents.some((candidate) => candidate.tripleseatEventId === event.tripleseatEventId)) normalizedEvents.push(event);
  }
  const currentEvents = floorPlanEventsWithSavedIdentity(
    normalizedEvents,
    saved?.events ?? [],
  ).map((event) => {
    const previous = saved?.events.find((candidate) => candidate.id === event.id);
    if (!previous) return staffLayoutSavedAt ? { ...event, source: { ...event.source, staffLayoutSavedAt } } : event;
    const changes = contractSeatingChanges(previous, event).map((change) => staffLayoutSavedAt
      ? { ...change, assignmentsReconciled: false, message: `${change.message} Saved Admin assignments were retained; use an explicit Generate or Rework action to change seating.` }
      : change);
    const floorPlanChanges = changes.length ? [
      ...(previous.source.floorPlanChanges ?? []).filter((change) =>
        (change.field === "contractedArea" || change.field === "guestCount" || change.field === "eventTime") &&
        change.assignmentsReconciled !== true && !changes.some((entry) => entry.field === change.field)),
      ...changes,
    ] : previous.source.floorPlanChanges;
    return { ...event, source: { ...event.source,
      ...(staffLayoutSavedAt ? { staffLayoutSavedAt } : {}),
      ...(previous.source.lastTripleseatRefreshAt ? { lastTripleseatRefreshAt: previous.source.lastTripleseatRefreshAt } : {}),
      ...(floorPlanChanges?.length ? { floorPlanChanges } : {}),
      ...(previous.source.seatingGenerationIssues?.length ? { seatingGenerationIssues: previous.source.seatingGenerationIssues } : {}),
    } };
  });
  if (staffLayoutSavedAt) for (const previous of saved?.events ?? []) {
    if (currentEvents.some((event) => event.id === previous.id)) continue;
    const message = `${previous.name}: the current source no longer confirms this saved event identity. Staff assignments were retained for review; no replacement tables were chosen.`;
    sourceResult.warnings.push(message);
    currentEvents.push({ ...previous, status: "Unconfirmed", source: { ...previous.source, staffLayoutSavedAt, staffLayoutSourceUnconfirmed: true,
      reviewReasons: [...new Set([...previous.source.reviewReasons, message])],
      floorPlanChanges: [...(previous.source.floorPlanChanges ?? []).filter((change) => change.field !== "assignments"),
        { eventId: previous.id, field: "assignments", previousValue: "Saved staff layout", currentValue: "Source identity needs review", message, assignmentsReconciled: false }],
    } });
  }
  if (!saved) {
    if (!currentEvents.length && sourceResult.warnings.length) throw new Error(sourceResult.warnings.join(" "));
    return finish(createPlan(date, currentEvents));
  }
  if (currentEvents.length === 0) {
    return finish(sourceResult.sourceRowCount > 0
      ? {
          ...saved,
          events: [],
          reservations: [],
          status: floorPlanStatusAfterSourceChange(saved.status, saved.events.length > 0),
        }
      : {
          ...saved,
          events: ensureDistinctFloorPlanEventColors(saved.events),
        });
  }

  const currentIds = new Set(currentEvents.map((event) => event.id));
  const retainedReservations = reservationsForReconciledFloorPlanEvents(
    saved,
    currentEvents,
  );
  const eventsWithSeatingAttention = currentEvents.map((event) => {
    const previous = saved.events.find((candidate) => candidate.id === event.id);
    if (!previous || !contractSeatingChanges(previous, event).length) return event;
    const summary = summarizeEventSeating(event, retainedReservations, { allReservations: retainedReservations });
    if (summary.fullEventCoverage && summary.foodAssigned >= summary.foodRequired && !summary.issues.length) return event;
    const before = summarizeEventSeating(previous, saved.reservations, { allReservations: saved.reservations });
    const change: FloorPlanSourceChange = {
      eventId: event.id, field: "assignments",
      previousValue: `${before.coveredCapacity} full-event seats; ${before.foodAssigned} food tables`,
      currentValue: `${summary.coveredCapacity} full-event seats; ${summary.foodAssigned} food tables`,
      message: `Existing assignments need attention after the contract change. ${seatingCoverageMessage(event, summary)} Food tables: ${summary.foodAssigned} assigned / ${summary.foodRequired} required.`,
    };
    return { ...event, source: { ...event.source, floorPlanChanges: [...(event.source.floorPlanChanges ?? []).filter((item) => item.field !== "assignments"), change] } };
  });
  const changed = currentEvents.some((current) => {
    const previous = saved.events.find((event) => event.id === current.id);
    return !previous || sourceChanged(previous, current);
  }) || saved.events.some((event) => !currentIds.has(event.id));
  return finish({
    ...saved,
    events: eventsWithSeatingAttention,
    reservations: retainedReservations,
    status: staffLayoutSavedAt && changed && !["Approved", "Updated After Approval", "Completed", "Archived"].includes(saved.status)
      ? "Needs Review" : floorPlanStatusAfterSourceChange(saved.status, changed),
  });
}

async function floorPlanDay(
  date: string,
  storage: FloorPlanStorage = getFloorPlanStorage(),
  options: FloorPlanReadOptions = {},
): Promise<{ payload: FloorPlanDayPayload; planForPersistence: FloorPlanDocument }> {
  if (!isValidEntertainmentDate(date)) {
    throw new Error("Floor-plan date must use YYYY-MM-DD.");
  }
  let plan = await reconciledPlan(date, storage, options);
  const warnings: string[] = [...plan.sourceWarnings];
  if (plan.ruleVersion !== FLOOR_PLAN_RULE_VERSION) {
    warnings.push(
      "This saved floor plan uses an earlier seating rule version. Select ‘Replace generated only’, then ‘Generate Floor Plan’ to refresh seating highlights; manual and locked assignments are preserved.",
    );
  }
  let entertainment: {
    reservations: FloorPlanDayPayload["entertainmentReservations"];
    conflicts: FloorPlanDayPayload["entertainmentConflicts"];
    sourceMode: FloorPlanDayPayload["sourceMode"];
    warnings: string[];
  } = {
    reservations: [],
    conflicts: [],
    sourceMode: "live" as const,
    warnings: [] as string[],
  };
  try {
    const day = await getEntertainmentDay(date, { vipPrepClient: options.vipPrepClient, readOnly: options.readOnly, floorPlanStorage: storage, floorPlanEvents: plan.events });
    plan = { ...plan, events: plan.events.map((event) => ({ ...event, color: day.floorPlanEventColors?.[event.id] ?? event.color })) };
    entertainment = {
      reservations: day.reservations,
      conflicts: day.conflicts,
      sourceMode: day.sourceMode,
      warnings: day.warnings,
    };
  } catch {
    warnings.push(
      "The shared Entertainment Schedule could not be loaded. Confirm its database migration and server configuration.",
    );
  }
  const entertainmentChangedAfterApproval =
    plan.status === "Approved" &&
    Boolean(plan.approvedAt) &&
    entertainment.reservations.some(
      (reservation) =>
        reservation.active &&
        plan.events.some((event) => sharedReservationMatchesEvent(reservation, event)) &&
        Date.parse(reservation.updatedAt) > Date.parse(plan.approvedAt!),
    );
  const effectivePlan: FloorPlanDocument = entertainmentChangedAfterApproval
    ? { ...plan, status: "Updated After Approval" }
    : plan;
  const visiblePlan = projectDecemberOwnerHoldFloorPlanVisibility(effectivePlan);
  const floorPlanConflicts = detectFloorPlanConflicts(visiblePlan);
  const validation = validateFloorPlan(
    visiblePlan,
    entertainment.reservations,
    floorPlanConflicts,
    entertainment.conflicts,
  );
  return { planForPersistence: effectivePlan, payload: {
    date,
    plan: visiblePlan,
    entertainmentReservations: entertainment.reservations,
    floorPlanConflicts,
    entertainmentConflicts: entertainment.conflicts,
    validation,
    revisions: options.includeRevisions === false ? [] : await storage.revisions(effectivePlan.id).catch(() => []),
    persistence: storage.persistence,
    sourceMode: entertainment.sourceMode,
    warnings: [...warnings, ...entertainment.warnings, ...visiblePlan.events.flatMap((event) => (event.source.seatingGenerationIssues ?? []).map((issue) => issue.message))],
    sourceChanges: visiblePlan.events.flatMap((event) => event.source.floorPlanChanges ?? []),
  } };
}

export async function getFloorPlanDay(
  date: string,
  storage: FloorPlanStorage = getFloorPlanStorage(),
  options: FloorPlanReadOptions = {},
): Promise<FloorPlanDayPayload> {
  return (await floorPlanDay(date, storage, options)).payload;
}

function publicationReadStorage(storage: FloorPlanStorage): FloorPlanStorage {
  const documents = new Map<string, Promise<FloorPlanDocument | null>>();
  const history = new Map<string, Promise<FloorPlanRevision[]>>();
  const staffSaves = new Map<string, Promise<string | null>>();
  async function readOnce<T>(cache: Map<string, Promise<T>>, key: string, load: () => Promise<T>) {
    if (!cache.has(key)) cache.set(key, load());
    return structuredClone(await cache.get(key)!);
  }
  return {
    persistence: storage.persistence,
    get: (date) => readOnce(documents, date, () => storage.get(date)),
    revisions: (id) => readOnce(history, id, () => storage.revisions(id)),
    ...(storage.lastStaffLayoutSave ? {
      lastStaffLayoutSave: (id: string) => readOnce(staffSaves, id, () => storage.lastStaffLayoutSave!(id)),
    } : {}),
    async save(plan, description) {
      const saved = await storage.save(plan, description);
      documents.delete(plan.eventDate); history.delete(plan.id); staffSaves.delete(plan.id);
      return saved;
    },
  };
}

async function mapPublicationDates<T, R>(values: readonly T[], load: (value: T) => Promise<R>) {
  const result = new Array<R>(values.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(4, values.length) }, async () => {
    while (next < values.length) {
      const index = next++;
      result[index] = await load(values[index]);
    }
  }));
  return result;
}

function publicationSourceRanges(ranges: readonly { from: string; to: string }[]) {
  const merged: EventPlanWindow[] = [];
  for (const range of [...ranges].sort((left, right) => left.from.localeCompare(right.from))) {
    const previous = merged.at(-1);
    if (previous && range.from <= previous.endDate) previous.endDate = previous.endDate > range.to ? previous.endDate : range.to;
    else merged.push({ startDate: range.from, endDate: range.to });
  }
  return merged;
}

/** Load the overview plus an exact requested date, including unsaved VIP-only dates. */
export async function loadLiveFloorPlanPublicationWindow(
  today: string,
  storage: FloorPlanStorage = getFloorPlanStorage(),
  requestedDate?: string | null,
  vipPrepClient: Pick<VipPrepClient, "configured" | "fetchRange"> = new VipPrepClient(),
  planningMonth?: string | null,
) {
  storage = publicationReadStorage(storage);
  const dates = floorPlanPublicationDates(today, requestedDate, planningMonth);
  const endDate = addCalendarDays(today, 14);
  const month = planningMonth ? floorPlanPlanningMonthRange(planningMonth) : null;
  const ranges = [{ from: today, to: endDate }, ...(month ? [{ from: month.startDate, to: month.endDate }] : [])];
  if (requestedDate && isValidEntertainmentDate(requestedDate) && !ranges.some((range) => range.from <= requestedDate && range.to >= requestedDate)) ranges.push({ from: requestedDate, to: requestedDate });
  const sources = getEventPlanStorage();
  const [savedPlans, refreshed, sourceSnapshots, sourceSync] = await Promise.all([
    mapPublicationDates(dates, (date) => storage.get(date).catch(() => null)),
    vipPrepClient.configured ? Promise.all(ranges.map(async (range) => {
      try { return { ...range, payload: await vipPrepClient.fetchRange(range.from, range.to), error: false }; }
      catch { return { ...range, payload: null, error: true }; }
    })) : [],
    mapPublicationDates(publicationSourceRanges(ranges), async (range) => {
      try { return { ...range, rows: await sources.plansForWindow(range), error: false }; }
      catch { return { ...range, rows: [] as StoredEventPlan[], error: true }; }
    }),
    sources.getSyncState().then((state) => ({ state, error: false }), () => ({ state: null, error: true })),
  ]);
  const liveVipDates = new Set(refreshed.flatMap((entry) => entry.payload?.reservations.filter((reservation) => isActiveVipPrepReservation(reservation) && !isDecemberOwnerHoldVip({
    operatingDate: reservation.operatingDate, eventName: reservation.eventName, sourceEventId: vipPrepExternalId(reservation),
    linkedTripleseatEventIds: reservation.linkedTripleseatEventIds, foodCount: reservation.foodPrep.length, extraCount: reservation.extras.length,
  })).map((reservation) => reservation.operatingDate) ?? []));
  const savedByDate = new Map(savedPlans.filter((plan): plan is FloorPlanDocument => Boolean(plan)).map((plan) => [plan.eventDate, plan]));
  const sourceDates = new Set(sourceSnapshots.flatMap((entry) => entry.rows.filter((row) => row.active).map((row) => row.eventDate)));
  const confirmedDates = new Set(dates.filter((date) => {
    const range = sourceSnapshots.find((entry) => entry.startDate <= date && entry.endDate >= date);
    const state = range && !range.error && !sourceSync.error ? sourceSync.state : null;
    return confirmedContractEventPlanSourcesForDate(date, state?.lastSuccessfulSyncAt,
      state ? { startDate: state.windowStart, endDate: state.windowEnd } : null).length > 0;
  }));
  const projectionDates = dates.filter((date) => Boolean(savedByDate.get(date)?.events.length) || liveVipDates.has(date) || sourceDates.has(date) || confirmedDates.has(date) || date === requestedDate);
  const cachedSources: Pick<EventPlanStorage, "plansForWindow" | "getSyncState"> = {
    async plansForWindow(window) {
      const range = sourceSnapshots.find((entry) => entry.startDate <= window.startDate && entry.endDate >= window.endDate);
      if (!range || range.error) throw new Error("Floor-plan source snapshots are unavailable.");
      return structuredClone(range.rows.filter((row) => row.eventDate >= window.startDate && row.eventDate <= window.endDate));
    },
    async getSyncState() {
      if (sourceSync.error) throw new Error("Floor-plan source sync state is unavailable.");
      return structuredClone(sourceSync.state);
    },
  };
  const cachedClient: Pick<VipPrepClient, "configured" | "fetchRange"> = {
    configured: vipPrepClient.configured,
    async fetchRange(from, to) {
      const range = refreshed.find((entry) => entry.from <= from && entry.to >= to);
      if (!range?.payload || range.error) throw new Error("On Par Bookings is unavailable.");
      const reservations = range.payload.reservations.filter((reservation) => reservation.operatingDate >= from && reservation.operatingDate <= to);
      return { ...range.payload, from, to, reservations, reservationCount: reservations.length };
    },
  };
  const publications = await mapPublicationDates(projectionDates, async (date) => {
    try {
      const payload = await getFloorPlanDay(date, storage, { vipPrepClient: cachedClient, readOnly: true, includeRevisions: false, eventPlanStorage: cachedSources });
      return payload.plan.events.length ? { plan: payload.plan, payload } : null;
    } catch {
      const saved = savedByDate.get(date);
      const plan = saved ? projectDecemberOwnerHoldFloorPlanVisibility(saved) : null;
      return plan?.events.length ? { plan, payload: null } : null;
    }
  });
  return publications.filter((publication): publication is NonNullable<typeof publication> => publication !== null);
}

async function generateFloorPlanFromStoredSources(
  date: string,
  mode: FloorPlanGenerationMode,
  storage: FloorPlanStorage,
  selectedEventId?: string,
  refreshedTripleseatAt?: string,
  background = false,
): Promise<FloorPlanDayPayload & { generationSkipped?: boolean }> {
  const savedBeforeGeneration = await storage.get(date);
  const keepStaffLayout = async () => {
    const day = await getFloorPlanDay(date, storage, { readOnly: true });
    return { ...day, generationSkipped: true, warnings: [...day.warnings,
      "Saved Admin floor-plan edits were retained. Use an explicit Generate or Rework action to change seating."] };
  };
  if (background && await savedStaffLayoutAt(savedBeforeGeneration, storage)) return keepStaffLayout();
  let plan = await reconciledPlan(date, storage);
  if (background && plan.events.some((event) => event.source.staffLayoutSavedAt)) return keepStaffLayout();
  let refreshReconciled = false;
  if (selectedEventId) {
    const selected = plan.events.find((event) => event.id === selectedEventId);
    if (!selected || !savedBeforeGeneration?.events.some((event) => event.id === selectedEventId)) {
      throw new Error("Load a saved event before repairing its seating.");
    }
    // Event-only repair must not retime or rewrite another party from a source refresh.
    plan = {
      ...savedBeforeGeneration,
      sourceWarnings: plan.sourceWarnings,
      events: savedBeforeGeneration.events.map((event) => event.id === selectedEventId ? selected : event),
      reservations: [
        ...savedBeforeGeneration.reservations.filter((row) => row.floorPlanEventId !== selectedEventId),
        ...plan.reservations.filter((row) => row.floorPlanEventId === selectedEventId),
      ],
    };
  } else if (mode === "fill-missing") {
    const reflowed = reconcileContractAssignments(savedBeforeGeneration, plan);
    refreshReconciled = reflowed !== plan;
    plan = { ...reflowed, sourceWarnings: plan.sourceWarnings };
  }
  if (plan.events.length === 0) {
    if (
      savedBeforeGeneration &&
      (savedBeforeGeneration.events.length > 0 ||
        savedBeforeGeneration.reservations.length > 0)
    ) {
      await storage.save(
        {
          ...plan,
          events: [],
          reservations: [],
          lastTripleseatSyncAt: new Date().toISOString(),
        },
        "Removed floor-plan holds without a DEFINITE Tripleseat event.",
      );
    }
    throw new Error("No Tripleseat event plan is available for this date.");
  }
  const availablePlan = projectDecemberOwnerHoldFloorPlanVisibility(plan);
  if (!availablePlan.events.length) throw new Error("No Tripleseat event plan is available for this date.");
  if (availablePlan.events.some((event) => event.source.staffLayoutSourceUnconfirmed && (!selectedEventId || selectedEventId === event.id))) {
    throw new Error("A saved booking is no longer confirmed by its current source. Existing staff assignments were retained; resolve the booking identity before generating new reservations.");
  }
  const hiddenReservations = plan.reservations.filter((row) => !availablePlan.reservations.some((candidate) => candidate.id === row.id));
  // A refresh has already tried joint placement for the changed events.
  // A subsequent fill must not reflow unaffected parties to repair a failed move.
  const proposal = generateFloorPlanReservationProposal(refreshReconciled
    ? { ...availablePlan, status: "Updated After Approval" } : availablePlan, mode, selectedEventId);
  const unresolvedRefresh = new Set(!selectedEventId && mode === "fill-missing"
    ? plan.events.filter((event) => !event.source.staffLayoutSavedAt && event.source.floorPlanChanges?.some((change) => change.assignmentsReconciled === false)).map((event) => event.id)
    : []);
  if (unresolvedRefresh.size) {
    proposal.reservations = [...proposal.reservations.filter((row) => !unresolvedRefresh.has(row.floorPlanEventId)),
      ...availablePlan.reservations.filter((row) => unresolvedRefresh.has(row.floorPlanEventId))];
  }
  const generationWarnings = proposal.issues.map((issue) => issue.message);
  if (selectedEventId && mode !== "fill-missing" && !proposal.complete) {
    throw new Error(generationWarnings.join(" ") || "No valid replacement was found; the existing event assignments were not changed.");
  }
  const proposedPlan = { ...availablePlan, reservations: proposal.reservations };
  if (selectedEventId) {
    const conflicts = detectFloorPlanConflicts(proposedPlan).filter((conflict) => conflict.eventIds.includes(selectedEventId));
    const previousConflicts = new Set(detectFloorPlanConflicts(availablePlan).map((conflict) => conflict.id));
    if (conflicts.some((conflict) => !previousConflicts.has(conflict.id))) {
      throw new Error("The proposed seating introduces a resource conflict. Existing assignments were not changed.");
    }
  }
  const generated = {
    ...plan,
    status:
      plan.status === "Approved" || plan.status === "Updated After Approval"
        ? ("Updated After Approval" as const)
        : unresolvedRefresh.size ? ("Needs Review" as const) : ("Draft" as const),
    ruleVersion: FLOOR_PLAN_RULE_VERSION,
    lastTripleseatSyncAt: refreshedTripleseatAt ?? plan.lastTripleseatSyncAt,
    events: plan.events.map((event) => {
      if (isDecemberOwnerHoldFloorPlanEvent(event, date) || unresolvedRefresh.has(event.id) || selectedEventId && event.id !== selectedEventId) return event;
      const { seatingGenerationIssues: _previousIssues, ...source } = event.source;
      const issues = proposal.issues.filter((issue) =>
        (issue.blocking || issue.code === "preferred-wall-unavailable") && (!issue.eventId || issue.eventId === event.id));
      return { ...event, source: { ...source, ...(issues.length ? { seatingGenerationIssues: issues } : {}) } };
    }),
    reservations: [...proposal.reservations.map((row) => proposal.addedReservationIds.includes(row.id)
      ? { ...row, changeDetails: { fields: ["created"], reason: proposal.issues.find((issue) => issue.eventId === row.floorPlanEventId && issue.code === "seating-selection")?.message
        ?? "Generated from contracted inventory, required capacity, food-table rules and applicable availability buffers." } }
      : row), ...hiddenReservations],
  };
  const savedGenerated = await storage.save(generated, `Generated ${selectedEventId ? `event ${selectedEventId}` : "entire-date"} suggestions (${mode}); added ${proposal.addedReservationIds.length}, replaced ${proposal.movedReservationIds.length}. ${generationWarnings.join(" ")}`);
  if (selectedEventId) {
    const payload = await getFloorPlanDay(date, storage);
    const visibleGenerated = projectDecemberOwnerHoldFloorPlanVisibility(savedGenerated);
    const floorPlanConflicts = detectFloorPlanConflicts(visibleGenerated);
    return {
      ...payload,
      plan: visibleGenerated,
      floorPlanConflicts,
      validation: validateFloorPlan(visibleGenerated, payload.entertainmentReservations, floorPlanConflicts, payload.entertainmentConflicts),
      sourceChanges: visibleGenerated.events.flatMap((event) => event.source.floorPlanChanges ?? []),
      warnings: [...payload.warnings, ...generationWarnings],
    };
  }
  let sharedReservations: EntertainmentReservation[] = [];
  try {
    sharedReservations = (await syncEntertainmentDay(date)).reservations;
  } catch {
    sharedReservations = (await getEntertainmentDay(date).catch(() => null))?.reservations ?? [];
  }
  let alignmentWarning: string | null = null;
  try {
    alignmentWarning = await alignGeneratedEntertainment(generated, sharedReservations);
  } catch (error) {
    alignmentWarning = error instanceof Error
      ? error.message
      : "Entertainment reservations could not be aligned with the generated floor plan.";
  }
  const day = await getFloorPlanDay(date, storage);
  const payload = { ...day, warnings: [...day.warnings, ...generationWarnings] };
  return alignmentWarning
    ? {
        ...payload,
        warnings: [
          ...payload.warnings,
          `Entertainment alignment needs review: ${alignmentWarning}`,
        ],
      }
    : payload;
}

export async function generateFloorPlan(
  date: string,
  mode: FloorPlanGenerationMode,
  storage: FloorPlanStorage = getFloorPlanStorage(),
  expectedVersion?: number,
  selectedEventId?: string,
) {
  if (expectedVersion !== undefined) {
    storage = floorPlanStorageAtVersion(storage, expectedVersion);
    await storage.get(date);
  }
  if (selectedEventId && mode === "reset-event") throw new Error("Reset is an entire-date action; use event-only rework to preserve staff choices.");
  if (!selectedEventId) {
    await syncEventPlanWindow(
      { startDate: date, endDate: date },
      { legacyPlans: [] },
    );
  }
  return generateFloorPlanFromStoredSources(date, mode, storage, selectedEventId, selectedEventId ? undefined : new Date().toISOString());
}

export async function maintainTwoWeekFloorPlanHorizon(
  now = new Date(),
  storage: FloorPlanStorage = getFloorPlanStorage(),
) {
  const startDate = todayInEntertainmentTimeZone(now);
  const endDate = addCalendarDays(startDate, 14);
  const results: Array<{
    date: string;
    status: "generated" | "skipped" | "error";
    eventCount: number;
    planStatus?: FloorPlanStatus;
    message?: string;
    warnings?: string[];
  }> = [];

  for (let offset = 0; offset <= 14; offset += 1) {
    const date = addCalendarDays(startDate, offset);
    try {
      const generated = await generateFloorPlanFromStoredSources(
        date,
        "fill-missing",
        storage,
        undefined,
        undefined,
        true,
      );
      if (generated.generationSkipped) {
        results.push({ date, status: "skipped", eventCount: generated.plan.events.length, planStatus: generated.plan.status, warnings: generated.warnings });
        continue;
      }
      const validated = await validateAndSaveFloorPlan(date, storage);
      const warnings = [...new Set([...generated.warnings, ...validated.warnings])];
      results.push({
        date,
        status: "generated",
        eventCount: generated.plan.events.length,
        planStatus: validated.plan.status,
        ...(warnings.length ? { warnings } : {}),
      });
    } catch (error) {
      const message = error instanceof Error
        ? error.message
        : "Floor-plan generation failed.";
      results.push({
        date,
        status: message === "No Tripleseat event plan is available for this date."
          ? "skipped"
          : "error",
        eventCount: 0,
        message,
      });
    }
  }

  return { startDate, endDate, results };
}

export async function ensureConfirmedContractFloorPlanWindow(
  startDate: string,
  storage: FloorPlanStorage = getFloorPlanStorage(),
) {
  const endDate = addCalendarDays(startDate, 14);
  const dates = confirmedContractDatesInWindow(startDate, endDate);
  const results: Array<{
    date: string;
    status: "generated" | "skipped" | "error";
    eventCount: number;
    planStatus?: FloorPlanStatus;
    message?: string;
  }> = [];
  for (const date of dates) {
    try {
      const [saved, current] = await Promise.all([
        storage.get(date),
        reconciledPlan(date, storage),
      ]);
      if (await savedStaffLayoutAt(saved, storage)) {
        results.push({ date, status: "skipped", eventCount: current.events.length, planStatus: current.status,
          message: "Saved Admin floor-plan edits were retained; seating generation requires an explicit Admin action." });
        continue;
      }
      const hasConfirmedEvent = (plan: FloorPlanDocument | null) =>
        Boolean(
          plan?.events.some((event) =>
            confirmedContractEventPlans.some((confirmed) =>
              eventMatchesConfirmedContract(
                date,
                event.name,
                confirmed.date,
                confirmed.name,
              ),
            ),
          ),
        );
      const sourceIsCurrent = Boolean(
        saved &&
          saved.events.length === current.events.length &&
          current.events.every((event) => {
            const previous = saved.events.find(
              (candidate) => candidate.id === event.id,
            );
            return previous && !sourceChanged(previous, event);
          }),
      );
      const reservationSignature = (
        reservations: readonly FloorPlanReservation[],
      ) =>
        JSON.stringify(
          [...reservations]
            .sort((left, right) => left.id.localeCompare(right.id))
            .map((reservation) => ({
              id: reservation.id,
              floorPlanEventId: reservation.floorPlanEventId,
              areaId: reservation.areaId,
              reservationType: reservation.reservationType,
              startAt: reservation.startAt,
              endAt: reservation.endAt,
              label: reservation.label,
              source: reservation.source,
              lockedByUser: reservation.lockedByUser,
              customGeometry: reservation.customGeometry ?? null,
            })),
        );
      const expectedReservations = generateFloorPlanReservations(
        current,
        "fill-missing",
      );
      const reservationsAreComplete =
        reservationSignature(current.reservations) ===
        reservationSignature(expectedReservations);
      if (
        hasConfirmedEvent(current) &&
        hasConfirmedEvent(saved) &&
        sourceIsCurrent &&
        reservationsAreComplete
      ) {
        results.push({
          date,
          status: "skipped",
          eventCount: current.events.length,
          planStatus: current.status,
        });
        continue;
      }
      const generated = await generateFloorPlanFromStoredSources(
        date,
        "fill-missing",
        storage,
        undefined,
        undefined,
        true,
      );
      results.push({
        date,
        status: generated.generationSkipped ? "skipped" : "generated",
        eventCount: generated.plan.events.length,
        planStatus: generated.plan.status,
      });
    } catch (error) {
      results.push({
        date,
        status: "error",
        eventCount: 0,
        message:
          error instanceof Error
            ? error.message
            : "Confirmed contract floor-plan generation failed.",
      });
    }
  }
  return { startDate, endDate, results };
}

function sharedReservationMatchesEvent(
  reservation: EntertainmentReservation,
  event: FloorPlanEvent,
) {
  return entertainmentReservationMatchesFloorPlanEvent(reservation, event);
}

function supportsProximity(category: EntertainmentReservation["resourceCategory"]): category is "bowling" | "darts" | "pool" | "shuffleboard" {
  return category !== "private-rooms" && category !== "mini-golf";
}

export async function alignGeneratedEntertainment(
  plan: FloorPlanDocument,
  reservations: readonly EntertainmentReservation[],
) {
  const currentReservations = new Map(reservations.map((item) => [item.id, item]));
  const warnings: string[] = [];
  for (const event of plan.events) {
    const eventReservations = [...currentReservations.values()].filter(
      (reservation) => reservation.active && sharedReservationMatchesEvent(reservation, event),
    );
    const groups = new Map<string, EntertainmentReservation[]>();
    for (const reservation of eventReservations) {
      if (!supportsProximity(reservation.resourceCategory)) continue;
      const key = `${reservation.resourceCategory}:${reservation.startAt}:${reservation.endAt}`;
      groups.set(key, [...(groups.get(key) ?? []), reservation]);
    }

    for (const group of groups.values()) {
      const category = group[0].resourceCategory;
      if (!supportsProximity(category)) continue;
      if (!validEntertainmentInterval(group[0].startAt, group[0].endAt)) {
        warnings.push(`${event.name}: entertainment times are missing or invalid; existing assignments were kept for review.`);
        continue;
      }
      const seatingAreaIds = event.contractedAreaIds.filter((areaId) => {
        const area = getFloorPlanArea(areaId);
        return areaId !== "facility" && area?.isReservable;
      });
      const automatic = group.filter(
        (reservation) => reservation.autoAssigned && !reservation.manualOverride,
      );
      if (automatic.length && category !== "bowling" && !AREA_PREFERENCES.some((preference) =>
        preference.entertainmentType === category && seatingAreaIds.includes(preference.seatingAreaId))) {
        warnings.push(`${event.name}: no verified ${category} proximity mapping for the reserved section; existing assignments were kept.`);
        continue;
      }
      const automaticIds = new Set(automatic.map((reservation) => reservation.id));
      const unavailable = new Set(
        [...currentReservations.values()].flatMap((reservation) =>
          reservation.active &&
          !automaticIds.has(reservation.id) &&
          (!validEntertainmentInterval(reservation.startAt, reservation.endAt) || timeRangesOverlap(
            group[0].startAt,
            group[0].endAt,
            reservation.startAt,
            reservation.endAt,
          ))
            ? [reservation.resourceId]
            : [],
        ),
      );
      const selected = selectEntertainmentResources(
        seatingAreaIds,
        category,
        automatic.length,
        unavailable,
      );
      const canPlaceAutomatic = seatingAreaIds.length > 0 && selected.length === automatic.length;
      if (automatic.length && !canPlaceAutomatic) {
        warnings.push(`${event.name}: ${seatingAreaIds.length ? "not enough available entertainment inventory" : "no verified reserved seating area"}; existing assignments were kept.`);
      }
      // Retain reservations already in the chosen block. Only move the rest to
      // unused destinations, so a shift (4/5 -> 5/6) never collides mid-update.
      const remaining = new Set(selected);
      const targets = new Map<string, string>();
      for (const reservation of automatic) {
        if (remaining.delete(reservation.resourceId)) {
          targets.set(reservation.id, reservation.resourceId);
        }
      }
      for (const reservation of automatic) {
        if (!targets.has(reservation.id)) {
          const resourceId = remaining.values().next().value;
          if (resourceId) {
            remaining.delete(resourceId);
            targets.set(reservation.id, resourceId);
          }
        }
      }
      for (const reservation of automatic) {
        const resourceId = canPlaceAutomatic
          ? targets.get(reservation.id) ?? reservation.resourceId
          : reservation.resourceId;
        if (
          resourceId === reservation.resourceId &&
          reservation.eventColor.toUpperCase() === event.color.toUpperCase()
        ) {
          continue;
        }
        const updated = await updateEntertainmentReservation(reservation.id, {
          operatingDate: reservation.operatingDate,
          eventId: event.tripleseatEventId,
          eventName: event.name,
          resourceId,
          startAt: reservation.startAt,
          endAt: reservation.endAt,
          eventColor: event.color,
          notes: reservation.notes,
          reason: "Placed from Event Host Floor Plans using configured seating proximity",
          needsReview: reservation.needsReview,
          forceConflict: false,
        }, { preserveAssignmentMode: true });
        currentReservations.set(updated.id, updated);
      }

      for (const reservation of group.filter((item) => !automaticIds.has(item.id))) {
        if (reservation.eventColor.toUpperCase() === event.color.toUpperCase()) continue;
        const updated = await updateEntertainmentReservation(reservation.id, {
          operatingDate: reservation.operatingDate,
          eventId: event.tripleseatEventId,
          eventName: event.name,
          resourceId: reservation.resourceId,
          startAt: reservation.startAt,
          endAt: reservation.endAt,
          eventColor: event.color,
          notes: reservation.notes,
          reason: "Synchronized event color from Event Host Floor Plans",
          needsReview: reservation.needsReview,
          forceConflict: false,
        }, { preserveAssignmentMode: true });
        currentReservations.set(updated.id, updated);
      }
    }
  }
  return warnings.length ? warnings.join(" ") : null;
}

function sanitizeReservations(
  plan: FloorPlanDocument,
  requested: unknown,
  saved: FloorPlanDocument | null,
) {
  if (!Array.isArray(requested)) throw new Error("Reservations must be an array.");
  const eventIds = new Set(plan.events.map((event) => event.id));
  const seen = new Set<string>();
  return requested.map((value): FloorPlanReservation => {
    const row = asRecord(value);
    const id = sourceValue(row, "id") ?? "";
    const floorPlanEventId = sourceValue(row, "floorPlanEventId") ?? "";
    const areaId = sourceValue(row, "areaId") ?? "";
    const requestedType = sourceValue(row, "reservationType") as FloorPlanReservation["reservationType"] | null;
    const area = getFloorPlanArea(areaId);
    // Older plans used seating for section highlights that do not count as seats.
    const reservationType = requestedType === "seating" && area?.type === "seating-section" && area.capacity === 0
      ? "room" : requestedType;
    if (
      !/^[A-Za-z0-9:_-]{1,240}$/.test(id) ||
      seen.has(id) ||
      !eventIds.has(floorPlanEventId) ||
      !area ||
      (!area.isReservable && reservationType !== "custom") ||
      !reservationType ||
      !["seating", "food-table", "room", "custom"].includes(reservationType)
    ) {
      throw new Error("A floor-plan reservation is invalid.");
    }
    const event = plan.events.find((candidate) => candidate.id === floorPlanEventId)!;
    if (
      (reservationType === "food-table" && !area.canBeFoodTable) ||
      (reservationType === "seating" && area.capacity <= 0)
    ) {
      throw new Error(`${area.name} (${event.name}) cannot be used as ${reservationType === "food-table" ? "a food table" : "guest seating"}. Choose a seating table or an authorized food table for this assignment.`);
    }
    seen.add(id);
    const baseline = saved?.reservations.find((item) => item.id === id);
    const current = plan.reservations.find((item) => item.id === id);
    const previousEvent = saved?.events.find((item) => item.id === baseline?.floorPlanEventId) ?? event;
    const submittedInterval = {
      startAt: sourceValue(row, "startAt") ?? event.startAt,
      endAt: sourceValue(row, "endAt") ?? event.endAt,
    };
    if ((submittedInterval.startAt || submittedInterval.endAt) && !(submittedInterval.startAt && submittedInterval.endAt && validEntertainmentInterval(submittedInterval.startAt, submittedInterval.endAt))) {
      throw new Error(`${area.name} (${event.name}) needs a valid seating interval with a time zone and an end after its start.`);
    }
    const geometry = reservationType === "custom" && asRecord(row?.customGeometry)
      ? {
          x: Math.max(0, Math.min(1920, Number(asRecord(row?.customGeometry)?.x) || 0)),
          y: Math.max(0, Math.min(1080, Number(asRecord(row?.customGeometry)?.y) || 0)),
          width: Math.max(20, Math.min(1920, Number(asRecord(row?.customGeometry)?.width) || 160)),
          height: Math.max(20, Math.min(1080, Number(asRecord(row?.customGeometry)?.height) || 60)),
        } : undefined;
    const legacySectionNormalization = baseline && baseline.reservationType === requestedType && requestedType === "seating" && reservationType === "room";
    const placementChanged = !baseline || baseline.floorPlanEventId !== floorPlanEventId || baseline.areaId !== areaId ||
      (!legacySectionNormalization && baseline.reservationType !== reservationType) || JSON.stringify(baseline.customGeometry ?? undefined) !== JSON.stringify(geometry);
    const intervalChanged = baseline
      ? !sameReservationInterval(submittedInterval, baseline) && !(current && sameReservationInterval(submittedInterval, current))
      : !sameReservationInterval(submittedInterval, event);
    const previousTimingSource = baseline ? reservationTimingSource(baseline, previousEvent) : "event-default";
    const requestedTimingSource = sourceValue(row, "timingSource");
    const timingSource = requestedTimingSource === "event-default" ? "event-default"
      : requestedTimingSource === "staff-override" || intervalChanged ? "staff-override" : previousTimingSource;
    const preserveUnknownMetadata = baseline && !intervalChanged && requestedTimingSource === null && baseline.timingSource === undefined && sameReservationInterval(previousEvent, event);
    const explicitlyPinnedCurrentTime = requestedTimingSource === "staff-override" && previousTimingSource !== "staff-override";
    const interval = timingSource === "event-default" ? { startAt: event.startAt, endAt: event.endAt }
      : intervalChanged || explicitlyPinnedCurrentTime || !baseline ? submittedInterval : { startAt: baseline.startAt, endAt: baseline.endAt };
    const sanitized: FloorPlanReservation = {
      id,
      floorPlanEventId,
      areaId,
      reservationType,
      ...interval,
      label: (sourceValue(row, "label") ?? "").slice(0, 80),
      source: placementChanged ? "manual" : baseline!.source,
      lockedByUser: typeof row?.lockedByUser === "boolean" ? row.lockedByUser : baseline?.lockedByUser ?? true,
      ...(!preserveUnknownMetadata ? { timingSource } : {}),
      ...(placementChanged ? { placementOverride: true } : baseline?.placementOverride !== undefined ? { placementOverride: baseline.placementOverride } : {}),
      ...(geometry ? { customGeometry: geometry } : {}),
      ...(baseline?.changeDetails ? { changeDetails: baseline.changeDetails } : {}),
    };
    const fields = baseline ? (["floorPlanEventId", "areaId", "reservationType", "label", "lockedByUser", "customGeometry", "timingSource"] as const)
      .filter((key) => JSON.stringify(sanitized[key]) !== JSON.stringify(baseline[key])) : ["created"];
    if (baseline && !sameReservationInterval(sanitized, baseline)) fields.push("startAt", "endAt");
    if (fields.length) sanitized.changeDetails = {
      fields,
      reason: legacySectionNormalization ? "Normalized a legacy zero-capacity section to a non-counted room highlight; physical placement and timing are unchanged."
        : placementChanged ? "Staff selected or changed this physical assignment."
        : timingSource === "event-default" && baseline && !intervalChanged && !sameReservationInterval(baseline, sanitized) ? "Contract event time changed; seating follows the event while physical placement is preserved."
        : intervalChanged || requestedTimingSource !== null && timingSource !== previousTimingSource ? "Staff changed whether this seating interval follows the event or uses explicit times."
        : "Staff changed the listed assignment fields; unrelated placement and timing are preserved.",
    };
    return sanitized;
  });
}

export async function saveFloorPlanEdits(
  date: string,
  requested: unknown,
  storage: FloorPlanStorage = getFloorPlanStorage(),
) {
  const body = asRecord(requested);
  if (!body) throw new Error("Invalid floor-plan save payload.");
  const [saved, reconciled] = await Promise.all([
    storage.get(date),
    reconciledPlan(date, storage),
  ]);
  if (body.version !== (saved?.version ?? 0)) throw new StaleSaveError();
  const requestedEvents = Array.isArray(body.events) ? body.events : [];
  const requestedReservations = body.reservations;
  const requestedReservationRows = Array.isArray(requestedReservations)
    ? requestedReservations
    : [];
  const requestedEventIds = new Set(
    requestedEvents.flatMap((value) => {
      const id = sourceValue(asRecord(value), "id");
      return id ? [id] : [];
    }),
  );
  for (const value of requestedReservationRows) {
    const id = sourceValue(asRecord(value), "floorPlanEventId");
    if (id) requestedEventIds.add(id);
  }

  // A live source refresh can change the event rows between the initial GET
  // and this save. Keep any saved event identities referenced by the editor so
  // manual highlights are not rejected just because Tripleseat changed while
  // the page was open. The next explicit sync still reconciles source fields.
  const currentEventIds = new Set(reconciled.events.map((event) => event.id));
  const savedEventsNeeded = (saved?.events ?? []).filter(
    (event) => requestedEventIds.has(event.id) && !currentEventIds.has(event.id),
  );
  const plan = savedEventsNeeded.length
    ? { ...reconciled, events: [...reconciled.events, ...savedEventsNeeded] }
    : reconciled;
  const staffLayoutSavedAt = new Date().toISOString();
  const events = plan.events.map((event) => {
    const candidate = requestedEvents
      .map(asRecord)
      .find((row) => sourceValue(row, "id") === event.id);
    const color = sourceValue(candidate ?? null, "color");
    return { ...event, ...(color && isHexColor(color) ? { color: color.toUpperCase() } : {}),
      source: { ...event.source, staffLayoutSavedAt } };
  });
  if (
    events.filter((event) => !isDecemberOwnerHoldFloorPlanEvent(event, date)).some((event, index, visibleEvents) =>
      visibleEvents
        .slice(0, index)
        .some(
          (candidate) =>
            !floorPlanEventColorsAreDistinct(event.color, candidate.color),
        ),
    )
  ) {
    throw new Error("Each event on a date must use a visually distinct color.");
  }
  const next = {
    ...plan,
    version: Number(body.version),
    events,
    reservations: [
      ...sanitizeReservations(plan, requestedReservations, saved).filter((row) =>
        !plan.events.some((event) => event.id === row.floorPlanEventId && isDecemberOwnerHoldFloorPlanEvent(event, date))),
      ...plan.reservations.filter((row) => plan.events.some((event) =>
        event.id === row.floorPlanEventId && isDecemberOwnerHoldFloorPlanEvent(event, date))),
    ],
    status:
      plan.status === "Approved"
        ? ("Updated After Approval" as const)
        : plan.status,
  };
  // Persist the floor-plan edit before updating the shared entertainment
  // overlays. A stale/deleted entertainment reservation must not prevent the
  // seating, room, or custom highlight changes from being saved.
  const changedRows = next.reservations.filter((row) => JSON.stringify(row) !== JSON.stringify(saved?.reservations.find((previous) => previous.id === row.id)));
  const removed = saved?.reservations.filter((row) => !next.reservations.some((current) => current.id === row.id)) ?? [];
  const colorChanges = events.filter((event) => saved?.events.find((previous) => previous.id === event.id)?.color !== event.color);
  const description = [
    "Saved floor-plan edits.",
    ...changedRows.map((row) => `${row.areaId}: ${row.changeDetails?.fields.join(", ") || "event-following refresh"}.`),
    ...removed.map((row) => `${row.areaId}: removed by staff.`),
    ...colorChanges.map((event) => `${event.id}: color.`),
  ].join(" ");
  await storage.save(next, description);
  const entertainmentWarnings: string[] = [];
  const entertainmentDay = await getEntertainmentDay(date).catch(() => null);
  if (entertainmentDay) {
    for (const reservation of entertainmentDay.reservations) {
      if (!reservation.active) continue;
      const event = events.find(
        (candidate) =>
          entertainmentReservationMatchesFloorPlanEvent(
            reservation,
            candidate,
          ),
      );
      if (!event || event.color === reservation.eventColor) continue;
      try {
        await updateEntertainmentReservation(reservation.id, {
          operatingDate: reservation.operatingDate,
          eventId: event.tripleseatEventId,
          eventName: event.name,
          resourceId: reservation.resourceId,
          startAt: reservation.startAt,
          endAt: reservation.endAt,
          eventColor: event.color,
          notes: reservation.notes,
          reason: "Synchronized event color from Event Host Floor Plans",
          needsReview: reservation.needsReview,
          forceConflict: true,
        }, { preserveAssignmentMode: true });
      } catch {
        entertainmentWarnings.push(
          `The floor plan was saved, but the ${reservation.resourceName} entertainment overlay could not be updated.`,
        );
      }
    }
  }
  const savedPayload = await getFloorPlanDay(date, storage);
  return entertainmentWarnings.length
    ? { ...savedPayload, warnings: [...savedPayload.warnings, ...entertainmentWarnings] }
    : savedPayload;
}

export async function validateAndSaveFloorPlan(
  date: string,
  storage: FloorPlanStorage = getFloorPlanStorage(),
  expectedVersion?: number,
) {
  if (expectedVersion !== undefined) storage = floorPlanStorageAtVersion(storage, expectedVersion);
  const { payload, planForPersistence } = await floorPlanDay(date, storage);
  const status: FloorPlanStatus =
    payload.floorPlanConflicts.length || payload.entertainmentConflicts.length
      ? "Conflict"
      : hasBlockingValidationFailures(payload.validation)
        ? "Needs Review"
        : "Needs Review";
  await storage.save({ ...planForPersistence, status }, "Validated floor plan.");
  return getFloorPlanDay(date, storage);
}

export async function approveFloorPlan(
  date: string,
  warningsAcknowledged = false,
  storage: FloorPlanStorage = getFloorPlanStorage(),
  expectedVersion?: number,
) {
  if (expectedVersion !== undefined) storage = floorPlanStorageAtVersion(storage, expectedVersion);
  const { payload, planForPersistence } = await floorPlanDay(date, storage);
  if (hasBlockingValidationFailures(payload.validation)) {
    throw new Error("Resolve every blocking validation failure before approval.");
  }
  const warningCount = payload.validation.filter(
    (entry) => entry.status === "Warning",
  ).length;
  if (warningCount > 0 && !warningsAcknowledged) {
    throw new Error("Acknowledge every non-blocking validation warning before approval.");
  }
  const now = new Date().toISOString();
  await storage.save(
    {
      ...planForPersistence,
      status: "Approved",
      approvedAt: now,
      approvedBy: "authenticated-event-host-staff",
    },
    warningCount > 0
      ? `Approved floor plan after acknowledging ${warningCount} non-blocking warning${warningCount === 1 ? "" : "s"}.`
      : "Approved floor plan after validation.",
  );
  return getFloorPlanDay(date, storage);
}

/** Replace only affected automatic seating, and keep the prior layout if no complete replacement fits. */
function reconcileContractAssignments(saved: FloorPlanDocument | null, plan: FloorPlanDocument, selectedEventId?: string): FloorPlanDocument {
  if (!saved || ["Completed", "Archived"].includes(plan.status) || plan.events.some((event) => event.source.staffLayoutSavedAt)) return plan;
  const conflictedEvents = new Set(detectFloorPlanConflicts(plan).flatMap((conflict) => conflict.eventIds));
  const pending = plan.events.flatMap((event) => {
    const previous = saved.events.find((candidate) => candidate.id === event.id);
    if (!previous || (selectedEventId && event.id !== selectedEventId) || isVipOnlyFloorPlanEvent(event) ||
      isDecemberOwnerHoldFloorPlanEvent(event, plan.eventDate)) return [];
    const changes = event.source.floorPlanChanges ?? [];
    const causes = changes.filter((change) => (change.field === "contractedArea" || change.field === "guestCount" ||
      (change.field === "eventTime" && (conflictedEvents.has(event.id) || change.assignmentsReconciled === false))) &&
      change.assignmentsReconciled !== true);
    return causes.length ? [{ event, previous, changes, causes }] : [];
  });
  if (!pending.length) return plan;
  const removable = (row: FloorPlanReservation) => row.reservationType !== "custom" &&
    row.source === "generated" && !isProtectedFloorPlanAssignment(row) && !row.customGeometry;
  const eventRows = (rows: readonly FloorPlanReservation[], id: string) => rows.filter((row) => row.floorPlanEventId === id);
  const withEventRows = (rows: readonly FloorPlanReservation[], id: string, replacement: readonly FloorPlanReservation[]) =>
    [...rows.filter((row) => row.floorPlanEventId !== id), ...replacement];
  const baseline = pending.reduce((rows, { event, causes }) => causes.some((change) => change.field === "eventTime")
    ? withEventRows(rows, event.id, eventRows(saved.reservations, event.id)) : rows, plan.reservations);
  const attempt = (entry: typeof pending[number], rows: FloorPlanReservation[]) => {
    const { event, previous, causes } = entry;
    const previousRows = eventRows(plan.reservations, event.id);
    const propose = (reservations: FloorPlanReservation[]) => {
      const seed = projectDecemberOwnerHoldFloorPlanVisibility({ ...plan, reservations });
      const priorAreaIds = new Set(previousRows.filter(removable).map((row) => row.areaId));
      return generateFloorPlanReservationProposal(seed, "fill-missing", event.id, priorAreaIds);
    };
    const missingDetails = event.source.reviewReasons.some((reason) => /Guest count is missing or invalid|Guest count was filled from .*package/i.test(reason));
    const isComplete = (proposal: ReturnType<typeof propose>) => proposal.complete && !missingDetails &&
      !proposal.issues.some((issue) => issue.blocking || issue.code === "placement-unavailable");
    // On a pure count increase, keep eligible tables first and try to fill just the shortfall.
    const mayExtend = event.guestCount > previous.guestCount && causes.every((change) => change.field === "guestCount");
    const extended = mayExtend ? propose(withEventRows(rows, event.id, previousRows)) : null;
    const fixed = previousRows.filter((row) => !removable(row)).flatMap((row) =>
      reservationForCurrentFloorPlanEvent(event, row) ?? []);
    const proposal = extended && isComplete(extended) ? extended : propose(withEventRows(rows, event.id, fixed));
    const complete = isComplete(proposal);
    const assignments = eventRows(proposal.reservations, event.id).map((row) => {
      const retained = previousRows.find((old) => old.id === row.id && old.areaId === row.areaId && old.reservationType === row.reservationType &&
        sameReservationInterval(old, row));
      return retained ?? { ...row, changeDetails: { fields: ["created"], reason: "Recalculated generated seating and food tables after the booking changed." } };
    });
    return { proposal, complete, assignments };
  };
  // Release only affected automatic assignments together before trying a swap.
  // If a joint replacement cannot be completed, retry against the original holds.
  const affectedIds = new Set(pending.map(({ event }) => event.id));
  let trial = baseline.filter((row) => !affectedIds.has(row.floorPlanEventId) || !removable(row));
  const joint = new Map<string, ReturnType<typeof attempt>>();
  if (pending.length > 1) for (const entry of pending) {
    const result = attempt(entry, trial);
    if (!result.complete) { joint.clear(); break; }
    joint.set(entry.event.id, result);
    trial = withEventRows(trial, entry.event.id, result.assignments);
  }
  let next = { ...plan, reservations: joint.size === pending.length ? trial : baseline };
  for (const entry of pending) {
    const { event, previous, changes, causes } = entry;
    const { proposal, complete, assignments } = joint.get(event.id) ?? attempt(entry, next.reservations);
    const reservations = complete && !joint.has(event.id) ? withEventRows(next.reservations, event.id, assignments) : next.reservations;
    const summary = summarizeEventSeating(event, reservations, { allReservations: projectDecemberOwnerHoldFloorPlanVisibility({ ...next, reservations }).reservations });
    const before = summarizeEventSeating(previous, saved.reservations, { allReservations: saved.reservations });
    const outsideStaffRows = eventRows(reservations, event.id).some((row) => row.reservationType !== "custom" && isProtectedFloorPlanAssignment(row) &&
      !event.contractedAreaIds.includes("facility") && !event.contractedAreaIds.includes(row.areaId) &&
      !event.contractedAreaIds.includes(getFloorPlanArea(row.areaId)?.parentAreaId ?? "") &&
      !(row.reservationType === "seating" && floorPlanSeatingAreaEligible(row.areaId, event.contractedAreaIds, event.guestCount)));
    const review = !complete || outsideStaffRows || summary.issues.length > 0;
    const message = complete
      ? `Generated seating and food tables were recalculated for the current booking. ${seatingCoverageMessage(event, summary)} Food tables: ${summary.foodAssigned} assigned / ${summary.foodRequired} required.${outsideStaffRows ? " Staff-selected assignments outside the contracted area were retained and require review." : ""}`
      : `A complete replacement could not be verified. Existing assignments were retained; review before setup. ${seatingCoverageMessage(event, summary)}`;
    const describeAssignments = (rows: readonly FloorPlanReservation[]) => rows.filter(removable)
      .map((row) => `${getFloorPlanArea(row.areaId)?.name ?? row.areaId} (${row.reservationType})`).sort().join(", ") || "No automatic assignments";
    const updatedChanges: FloorPlanSourceChange[] = [...changes.filter((change) => change.field !== "assignments").map((change) =>
      causes.includes(change) ? { ...change, assignmentsReconciled: complete } : change),
      { eventId: event.id, field: "assignments",
        previousValue: `${before.coveredCapacity} seats; ${before.foodAssigned} food tables. ${describeAssignments(eventRows(saved.reservations, event.id))}`,
        currentValue: `${summary.coveredCapacity} seats; ${summary.foodAssigned} food tables. ${describeAssignments(eventRows(reservations, event.id))}`,
        ...(complete ? {} : { proposedValue: describeAssignments(assignments) }), message }];
    const issues = proposal.issues.filter((issue) => issue.blocking || issue.code === "preferred-wall-unavailable");
    if (review) issues.push({ eventId: event.id, code: "assignments-preserved", blocking: true, message });
    const { seatingGenerationIssues: _previousIssues, ...source } = event.source;
    next = { ...next, reservations,
      events: next.events.map((candidate) => candidate.id === event.id ? { ...event, source: { ...source, floorPlanChanges: updatedChanges,
        ...(issues.length ? { seatingGenerationIssues: issues } : {}) } } : candidate),
      status: review && next.status !== "Updated After Approval" ? "Needs Review" : floorPlanStatusAfterSourceChange(next.status, true),
    };
  }
  return next;
}

export async function refreshFloorPlanSources(
  date: string,
  storage: FloorPlanStorage = getFloorPlanStorage(),
  expectedVersion?: number,
  options: Pick<EventPlanSyncOptions, "now" | "adapter" | "recordRollingSync"> = {},
) {
  if (expectedVersion !== undefined) storage = floorPlanStorageAtVersion(storage, expectedVersion);
  const savedBeforeRefresh = await storage.get(date);
  const refreshWarnings: string[] = [];
  let tripleseatRefreshed = false;
  let entertainmentRefreshed = false;
  let refreshedTripleseatAt: string | undefined;
  const sourceRefresh: SourceRefreshResult = { tripleseat: "error", onParBookings: new VipPrepClient().configured ? "error" : "not-configured", reconnectTripleseat: false };
  try {
    await syncEventPlanWindow({ startDate: date, endDate: date }, { legacyPlans: [], ...options });
    tripleseatRefreshed = true;
    if (options.recordRollingSync === false) refreshedTripleseatAt = (options.now ?? new Date()).toISOString();
  } catch (error) {
    if (options.recordRollingSync === false) throw error;
    sourceRefresh.reconnectTripleseat = requiresTripleseatReconnect(error);
    refreshWarnings.push(sourceRefresh.reconnectTripleseat ? TRIPLESEAT_RECONNECT_WARNING :
      "Tripleseat could not be refreshed. On Par Bookings is refreshed independently and saved Tripleseat assignments are retained.");
  }
  try {
    const entertainment = await (options.recordRollingSync === false
      ? syncEntertainmentDay(date, { adapter: options.adapter, protectConcurrentEdits: true })
      : syncEntertainmentDay(date));
    refreshWarnings.push(...entertainment.warnings);
    entertainmentRefreshed = entertainment.sourceRefresh?.tripleseat === "success";
    sourceRefresh.onParBookings = entertainment.sourceRefresh?.onParBookings ?? sourceRefresh.onParBookings;
    sourceRefresh.reconnectTripleseat ||= entertainment.sourceRefresh?.reconnectTripleseat === true;
  } catch (error) {
    if (options.recordRollingSync === false) throw error;
    sourceRefresh.reconnectTripleseat ||= requiresTripleseatReconnect(error);
    refreshWarnings.push(requiresTripleseatReconnect(error) ? TRIPLESEAT_RECONNECT_WARNING :
      "The shared entertainment source could not be refreshed; its saved assignments remain available.");
  }
  sourceRefresh.tripleseat = tripleseatRefreshed && entertainmentRefreshed ? "success" : tripleseatRefreshed || entertainmentRefreshed ? "partial" : "error";
  if (options.recordRollingSync === false && sourceRefresh.tripleseat !== "success") {
    throw new Error("The Tripleseat entertainment refresh was incomplete.");
  }
  if (entertainmentRefreshed) sourceRefresh.reconnectTripleseat = false;
  const providerWarnings = entertainmentRefreshed ? refreshWarnings.map((warning) => warning === TRIPLESEAT_RECONNECT_WARNING
    ? "Tripleseat event details did not refresh; saved event details were retained." : warning) : refreshWarnings;
  const readOptions = refreshedTripleseatAt ? { refreshedTripleseatAt, readOnly: true } : undefined;
  const reconciled = await reconciledPlan(date, storage, readOptions);
  const plan = tripleseatRefreshed ? reconcileContractAssignments(savedBeforeRefresh, reconciled) : reconciled;
  if (!plan.events.length) {
    if (
      savedBeforeRefresh &&
      (savedBeforeRefresh.events.length > 0 ||
        savedBeforeRefresh.reservations.length > 0)
    ) {
      await storage.save(
        {
          ...plan,
          events: [],
          reservations: [],
          lastTripleseatSyncAt: tripleseatRefreshed ? new Date().toISOString() : savedBeforeRefresh.lastTripleseatSyncAt,
        },
        "Removed floor-plan holds after the source confirmed no active reservations.",
      );
    }
    const empty = await getFloorPlanDay(date, storage, readOptions);
    return { ...empty, sourceRefresh, warnings: [...new Set([...empty.warnings, ...providerWarnings])] };
  }
  await storage.save(
    {
      ...plan,
      lastTripleseatSyncAt: tripleseatRefreshed ? new Date().toISOString() : savedBeforeRefresh?.lastTripleseatSyncAt ?? null,
    },
    tripleseatRefreshed ? "Synchronized live Tripleseat floor-plan fields." : "Retained saved Tripleseat floor-plan fields after a failed refresh.",
  );
  const payload = await getFloorPlanDay(date, storage, readOptions);
  return { ...payload, sourceRefresh, warnings: [...new Set([...payload.warnings, ...providerWarnings])] };
}

/** Admin-only, exact-event refresh; the date-wide sync stamp and other parties' saved rows are unchanged. */
export async function refreshFloorPlanEvent(
  date: string,
  selectedEventId: string,
  expectedVersion: number,
  storage: FloorPlanStorage = getFloorPlanStorage(),
) {
  if (!isValidEntertainmentDate(date)) throw new Error("Floor-plan date must use YYYY-MM-DD.");
  const reviewedStorage = floorPlanStorageAtVersion(storage, expectedVersion);
  const saved = await reviewedStorage.get(date);
  const selected = saved?.events.find((event) => event.id === selectedEventId);
  if (!saved || !selected || !/^\d+$/.test(selected.tripleseatEventId) || ["Completed", "Archived"].includes(saved.status)) {
    throw new Error("Choose an active, saved Tripleseat event to refresh its floor plan.");
  }
  const previousEntertainment = await readSavedEntertainmentDay(date).catch(() => null);
  const { syncedAt } = await syncSingleEventPlan(date, selected.tripleseatEventId, { legacyPlans: [] });
  const current = await reconciledPlan(date, reviewedStorage, { readOnly: true });
  const refreshed = current.events.find((event) => event.id === selectedEventId && event.tripleseatEventId === selected.tripleseatEventId);
  if (!refreshed) throw new Error("The refreshed booking no longer matches this plan. The saved layout was not replaced.");
  const plan = reconcileContractAssignments(saved, {
    ...saved,
    status: floorPlanStatusAfterSourceChange(saved.status, sourceChanged(selected, refreshed)),
    events: saved.events.map((event) => event.id === selectedEventId ? {
      ...refreshed, color: selected.color, source: { ...refreshed.source, lastTripleseatRefreshAt: syncedAt },
    } : event),
    reservations: [
      ...saved.reservations.filter((row) => row.floorPlanEventId !== selectedEventId),
      ...current.reservations.filter((row) => row.floorPlanEventId === selectedEventId),
    ],
  }, selectedEventId);
  let entertainmentWarning: string | null = null;
  let selectedEntertainment: Awaited<ReturnType<typeof syncEntertainmentDay>> | null = null;
  try {
    selectedEntertainment = await syncEntertainmentDay(date, { selectedTripleseatEventId: selected.tripleseatEventId, floorPlanEvents: plan.events });
  } catch (error) {
    if (error instanceof StaleSaveError) throw error;
    entertainmentWarning = requiresTripleseatReconnect(error) ? TRIPLESEAT_RECONNECT_WARNING :
      error instanceof EntertainmentSyncError ? error.message :
        "Entertainment could not be refreshed for this event. Check its saved schedule before setup.";
  }
  const automaticEntertainment = (rows: readonly EntertainmentReservation[]) => rows.filter((row) =>
    row.active && row.autoAssigned && !row.manualOverride && sharedReservationMatchesEvent(row, selected))
    .map((row) => `${row.resourceName} (${formatClock(row.startAt)}–${formatClock(row.endAt)})`).sort().join(", ") || "None";
  const beforeEntertainment = previousEntertainment ? automaticEntertainment(previousEntertainment.reservations) : null;
  const afterEntertainment = selectedEntertainment ? automaticEntertainment(selectedEntertainment.reservations) : null;
  const entertainmentChanged = beforeEntertainment !== null && afterEntertainment !== null && beforeEntertainment !== afterEntertainment;
  const planned: FloorPlanDocument = {
    ...plan,
    status: floorPlanStatusAfterSourceChange(entertainmentWarning && plan.status === "Draft" ? "Needs Review" : plan.status,
      Boolean(entertainmentWarning) || entertainmentChanged),
    events: plan.events.map((event) => {
      if (event.id !== selectedEventId) return event;
      const { seatingGenerationIssues: previousIssues, ...source } = event.source;
      const issues = (previousIssues ?? []).filter((issue) =>
        issue.code !== "selected-entertainment-refresh" && issue.code !== "selected-entertainment-override");
      if (entertainmentWarning) issues.push({ code: "selected-entertainment-refresh", message: entertainmentWarning, blocking: true });
      for (const warning of selectedEntertainment?.warnings ?? []) {
        issues.push({ code: "selected-entertainment-override", message: warning, blocking: false });
      }
      if (entertainmentChanged && beforeEntertainment && afterEntertainment) source.floorPlanChanges = [
        ...(source.floorPlanChanges ?? []).filter((change) => change.field !== "entertainment"),
        { eventId: event.id, field: "entertainment", previousValue: beforeEntertainment, currentValue: afterEntertainment,
          message: "Automatic entertainment assignments changed. Exact contract resources and manual assignments were retained.", assignmentsReconciled: true },
      ];
      return { ...event, source: { ...source, ...(issues.length ? { seatingGenerationIssues: issues } : {}) } };
    }),
  };
  const persisted = await reviewedStorage.save(planned, `Refreshed Tripleseat event ${selected.tripleseatEventId} without replacing other parties.`);
  const day = await getFloorPlanDay(date, reviewedStorage, { readOnly: true });
  const visible = projectDecemberOwnerHoldFloorPlanVisibility(persisted);
  const floorPlanConflicts = detectFloorPlanConflicts(visible);
  const entertainment = selectedEntertainment ?? { reservations: day.entertainmentReservations, conflicts: day.entertainmentConflicts };
  return {
    ...day,
    plan: visible,
    floorPlanConflicts,
    entertainmentReservations: entertainment.reservations,
    entertainmentConflicts: entertainment.conflicts,
    validation: validateFloorPlan(visible, entertainment.reservations, floorPlanConflicts, entertainment.conflicts),
    sourceChanges: visible.events.flatMap((event) => event.source.floorPlanChanges ?? []),
    warnings: [...new Set([...day.warnings, ...(selectedEntertainment?.warnings ?? []), ...(entertainmentWarning ? [entertainmentWarning] : [])])],
  };
}
