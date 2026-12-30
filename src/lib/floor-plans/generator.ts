import {
  bigShowSharedFootprint,
  floorPlanAreaBelongsToSection,
  foodTablesNearArea,
  getFloorPlanArea,
  getPhysicalFloorPlanAreaId,
  requiredFoodTableCount,
  seatingInventoryForArea,
  VIP1_BASE_SEATING_CAPACITY,
  VIP1_CONVERSATION_WALL_AREA_ID,
  VIP1_LEVEL_UP_OVERFLOW_ORDER,
  VIP1_OVERFLOW_SECTIONS,
} from "./configuration/areas";
import { reservationOccupancy } from "@/lib/operations/reservation-buffer";
import { detectFloorPlanConflicts, floorPlanAreaTimeOverlap } from "./conflicts";
import { isConnectedSeating, searchSeatingCombination } from "./seating-search";
import { distinctPhysicalSeatingCapacity, eventSeatingAreaEligible, summarizeEventSeating } from "./seating-summary";
import { reservationTimingSource } from "./reservation-state";
import type {
  FloorPlanArea,
  FloorPlanDocument,
  FloorPlanEvent,
  FloorPlanGenerationMode,
  FloorPlanReservation,
} from "./types";

export type FloorPlanGenerationIssue = {
  eventId: string;
  code: "missing-source" | "no-valid-combination" | "search-incomplete" | "assignments-preserved" | "joint-reallocation" | "seating-selection" | "placement-unavailable" | "preferred-wall-unavailable";
  message: string;
  blocking: boolean;
};

export type FloorPlanGenerationProposal = {
  reservations: FloorPlanReservation[];
  issues: FloorPlanGenerationIssue[];
  addedReservationIds: string[];
  movedReservationIds: string[];
  complete: boolean;
};

export function seatingCapacity(tables: readonly FloorPlanArea[]) {
  return tables.reduce((total, table) => total + table.capacity, 0);
}

export function reservedSeatingCapacity(reservations: readonly FloorPlanReservation[]) {
  return distinctPhysicalSeatingCapacity(reservations);
}

export function selectSmallestTableCombination(
  tables: readonly FloorPlanArea[],
  guestCount: number,
  reservedSeating: readonly FloorPlanArea[] = [],
  foodTables: readonly FloorPlanArea[] = [],
) {
  return searchSeatingCombination(tables, guestCount, reservedSeating, foodTables).tables;
}

function reservationId(event: FloorPlanEvent, areaId: string, type: string) {
  return `${event.id}:${type}:${areaId}`;
}

function reservation(
  event: FloorPlanEvent,
  areaId: string,
  reservationType: FloorPlanReservation["reservationType"],
  label: string,
): FloorPlanReservation {
  return {
    id: reservationId(event, areaId, reservationType),
    floorPlanEventId: event.id,
    areaId,
    reservationType,
    startAt: event.startAt,
    endAt: event.endAt,
    label,
    source: "generated",
    lockedByUser: false,
    timingSource: "event-default",
  };
}

function obsoleteAutomaticVip1Wall(event: FloorPlanEvent, row: FloorPlanReservation) {
  return row.areaId === "vip1-conversation-wall" && event.contractedAreaIds.includes("vip-1") &&
    !event.contractedAreaIds.includes("vip-2") && row.source === "generated" &&
    !row.lockedByUser && !row.placementOverride && row.timingSource !== "staff-override";
}

function unavailableAreaIds(
  plan: FloorPlanDocument,
  event: FloorPlanEvent,
  reservations: readonly FloorPlanReservation[],
) {
  return new Set(
    reservations.flatMap((candidate) => {
      if (candidate.floorPlanEventId === event.id) return [];
      return !reservationOccupancy(candidate.startAt, candidate.endAt) || floorPlanAreaTimeOverlap(
        candidate.areaId,
        event.startAt,
        event.endAt,
        candidate.startAt,
        candidate.endAt,
      )
        ? [getPhysicalFloorPlanAreaId(candidate.areaId)]
        : [];
    }),
  );
}

function eventBaseReservations(
  plan: FloorPlanDocument,
  event: FloorPlanEvent,
  existing: readonly FloorPlanReservation[],
  issues: FloorPlanGenerationIssue[] = [],
  excludedChoices: ReadonlySet<string> = new Set(),
  priorAreaIds?: ReadonlySet<string>,
) {
  const unavailable = unavailableAreaIds(plan, event, existing);
  const sharedBigShowAreaUnavailable = (areaId: string) => existing.some((other) =>
    other.floorPlanEventId !== event.id && bigShowSharedFootprint(areaId, other.areaId) &&
    (!reservationOccupancy(other.startAt, other.endAt) || floorPlanAreaTimeOverlap(
      "big-show-karaoke", event.startAt, event.endAt, other.startAt, other.endAt,
    )),
  );
  const areaUnavailable = (areaId: string, purpose: FloorPlanReservation["reservationType"]) => {
    const physicalId = getPhysicalFloorPlanAreaId(areaId);
    return unavailable.has("facility") || unavailable.has(physicalId) || sharedBigShowAreaUnavailable(physicalId) || excludedChoices.has(`${purpose}:${physicalId}`);
  };
  const contractedAreas = event.contractedAreaIds.filter(
    (areaId) => getFloorPlanArea(areaId),
  );
  const onParBookingAreaIds = new Set(
    event.source.onParBookingAreaIds ?? [],
  );
  const vipOnly = isVipOnlyFloorPlanEvent(event);
  const seatingContractedAreas = vipOnly
    ? []
    : onParBookingAreaIds.size
      ? contractedAreas.filter((areaId) => !onParBookingAreaIds.has(areaId))
      : contractedAreas;
  const primaryContractedArea = seatingContractedAreas.find(
    (areaId) => seatingInventoryForArea(areaId).length > 0,
  ) ?? seatingContractedAreas[0] ?? null;
  const generated: FloorPlanReservation[] = [];

  if (seatingContractedAreas.length && existing.some((item) =>
    item.floorPlanEventId === event.id && (item.source === "manual" || item.lockedByUser || item.placementOverride) &&
    distinctPhysicalSeatingCapacity([item]) > 0 &&
    !eventSeatingAreaEligible(event, item.areaId),
  )) {
    issues.push({ eventId: event.id, code: "assignments-preserved", blocking: true,
      message: `${event.name}: staff placed seating outside the contracted area. Review the location before adding seats. Existing assignments were retained.` });
    return generated;
  }

  const buyout = event.fullBuyout || contractedAreas.includes("facility");
  if (buyout) {
    generated.push(reservation(event, "facility", "room", "FULL BUYOUT"));
  }
  for (const contractedArea of contractedAreas) {
    if (contractedArea === "facility") continue;
    const contracted = getFloorPlanArea(contractedArea);
    if (contracted?.type === "room") {
      if (sharedBigShowAreaUnavailable(contracted.id)) {
        issues.push({ eventId: event.id, code: "placement-unavailable", blocking: true,
          message: `${event.name}: ${contracted.name} overlaps a reserved space in the Big Show footprint during the required seating occupancy.` });
        continue;
      }
      if (contracted.capacity > 0 && areaUnavailable(contracted.id, "room")) {
        issues.push({ eventId: event.id, code: "placement-unavailable", blocking: false,
          message: `${event.name}: ${contracted.name} is held by another party during the required seating occupancy. Its seats were not used; eligible additional tables are considered without moving the other party.` });
        continue;
      }
      generated.push(reservation(event, contracted.id, "room", contracted.shortLabel));
    }
  }
  if (!reservationOccupancy(event.startAt, event.endAt) || !Number.isInteger(event.guestCount) || event.guestCount <= 0 ||
    contractedAreas.length === 0 || (!vipOnly && seatingContractedAreas.length === 0) || event.unresolvedAreaNames.length > 0) {
    issues.push({ eventId: event.id, code: "missing-source", message: `${event.name}: verified guest count, contracted area and event interval are required before filling seating.`, blocking: true });
    return generated;
  }
  if (vipOnly) {
    return generated;
  }
  const foodTableCount = requiredFoodTableCount(event.guestCount);
  const existingFoodAreaIds = new Set(
    existing.flatMap((item) =>
      item.floorPlanEventId === event.id &&
      item.reservationType === "food-table"
        ? [item.areaId]
        : [],
    ),
  );
  const levelUpInOrder = (candidates: readonly FloorPlanArea[]) => {
    const available = new Map(candidates.map((table) => [table.id, table]));
    return VIP1_LEVEL_UP_OVERFLOW_ORDER.flatMap((areaId) => available.get(areaId) ?? []);
  };
  const foodPhysicalIds = new Set([...existingFoodAreaIds].map(getPhysicalFloorPlanAreaId));
  let foodAssigned = summarizeEventSeating(event, existing, { allReservations: existing }).foodAssigned;
  const savedSeatingPhysicalIds = new Set(existing.filter((item) =>
    item.floorPlanEventId === event.id && item.reservationType === "seating",
  ).map((item) => getPhysicalFloorPlanAreaId(item.areaId)));
  const foodCandidates = primaryContractedArea
    ? foodTablesNearArea(primaryContractedArea)
    : foodTablesNearArea("main-dining");
  if (priorAreaIds && primaryContractedArea) {
    const rank = (item: FloorPlanArea) => Number(item.parentAreaId !== primaryContractedArea) * 2 +
      Number(!priorAreaIds.has(getPhysicalFloorPlanAreaId(item.id)));
    foodCandidates.sort((left, right) => rank(left) - rank(right));
  }
  for (const foodCandidate of foodCandidates) {
    if (foodAssigned >= foodTableCount) break;
    const physicalId = getPhysicalFloorPlanAreaId(foodCandidate.id);
    if (
      areaUnavailable(physicalId, "food-table") ||
      savedSeatingPhysicalIds.has(physicalId) ||
      foodPhysicalIds.has(physicalId)
    ) {
      continue;
    }
    generated.push(reservation(event, foodCandidate.id, "food-table", "F"));
    existingFoodAreaIds.add(foodCandidate.id);
    foodPhysicalIds.add(physicalId);
    foodAssigned += 1;
  }
  const foodTables = [...existingFoodAreaIds].flatMap((id) => {
    const area = getFloorPlanArea(id);
    return area?.canBeFoodTable ? [area] : [];
  });
  const existingSeatingAreaIds = new Set(
    existing.flatMap((item) =>
      item.floorPlanEventId === event.id && (item.reservationType === "seating" || item.reservationType === "room")
        ? [getPhysicalFloorPlanAreaId(item.areaId)]
        : [],
    ),
  );
  const existingEventReservations = [
    ...existing.filter((item) => item.floorPlanEventId === event.id),
    ...generated,
  ];
  const existingSeatingCapacity = summarizeEventSeating(event, existingEventReservations).coveredCapacity;
  const reservedSeating = [...new Set(existingEventReservations.flatMap((item) =>
    item.reservationType === "room" || item.reservationType === "seating" ? [item.areaId] : [],
  ))].flatMap((id) => {
    // Separately booked VIP rooms count toward capacity, not the dining tables' adjacency.
    if (onParBookingAreaIds.has(id)) return [];
    const area = getFloorPlanArea(id);
    return area && area.capacity > 0 && eventSeatingAreaEligible(event, area.id) ? [area] : [];
  });
  const availableTablesFor = (sectionIds: readonly string[]) => [...new Set(sectionIds)].flatMap((areaId) =>
    seatingInventoryForArea(areaId).filter(
      (table) =>
        !areaUnavailable(table.id, "seating") &&
        !existingSeatingAreaIds.has(getPhysicalFloorPlanAreaId(table.id)) &&
        !foodPhysicalIds.has(getPhysicalFloorPlanAreaId(table.id)),
    ),
  );
  const vip1Only = !buyout && seatingContractedAreas.length === 1 && seatingContractedAreas[0] === "vip-1";
  function addTables(candidates: readonly FloorPlanArea[], guests: number, shortage: string, ordered = false) {
    if (!guests) return 0;
    // Keep the wall free until the adjacent VIP tables have all been used.
    const walls = candidates.filter((table) => table.id === VIP1_CONVERSATION_WALL_AREA_ID || table.id === "vip1-conversation-wall");
    const tables = candidates.filter((table) => !walls.includes(table));
    const needsWall = walls.length > 0 && seatingCapacity(tables) < guests;
    if (walls.length) candidates = needsWall ? [...tables, ...walls] : tables;
    // VIP 1 has a separate approved overflow group spanning Level Up and Clubhouse.
    const vipBase = (area: FloorPlanArea) => floorPlanAreaBelongsToSection(area.id, "vip-1");
    const anchors = vip1Only && event.guestCount > VIP1_BASE_SEATING_CAPACITY
      ? reservedSeating.filter((table) => vipBase(table) === candidates.some(vipBase))
      : reservedSeating;
    let orderedSeats = 0;
    const orderedTables = ordered || needsWall ? candidates.filter((table) => {
      if (orderedSeats >= guests) return false;
      orderedSeats += table.capacity;
      return true;
    }) : [];
    const selection = orderedSeats >= guests && isConnectedSeating([...anchors, ...orderedTables])
      ? { tables: orderedTables, status: "complete" }
      : searchSeatingCombination(candidates, guests, anchors, foodTables, undefined, priorAreaIds);
    if (selection.status === "search-incomplete") {
      issues.push({ eventId: event.id, code: "search-incomplete", message: `${event.name}: a sufficient table group was found, but the bounded search could not finish comparing every grouping. Review the proposed placement.`, blocking: false });
    } else if (selection.status === "no-valid-combination") {
      if (vip1Only && areaUnavailable(VIP1_CONVERSATION_WALL_AREA_ID, "seating")) {
        issues.push({ eventId: event.id, code: "preferred-wall-unavailable", blocking: false,
          message: `${event.name}: the lower VIP 1 conversation wall was unavailable; no karaoke-side wall was substituted.` });
      }
      issues.push({ eventId: event.id, code: "no-valid-combination", message: `${event.name}: ${shortage}`, blocking: true });
    }
    for (const table of selection.tables) {
      const purpose = table.id === VIP1_CONVERSATION_WALL_AREA_ID ? "room" : "seating";
      generated.push(reservation(event, table.id, purpose, table.shortLabel));
      existingSeatingAreaIds.add(getPhysicalFloorPlanAreaId(table.id));
      reservedSeating.push(table);
    }
    if (selection.tables.length) {
      issues.push({ eventId: event.id, code: "seating-selection", blocking: false,
        message: `${event.name}: add ${selection.tables.map((table) => table.name).join(", ")} (${seatingCapacity(selection.tables)} seats) for ${guests} remaining guests. ${ordered ? "Level Up starts at the Clubhouse end." : "Eligible tables account for food access and setup and cleanup availability."}` });
    }
    return seatingCapacity(selection.tables);
  }
  const contractedShortage = "no connected table group can seat the party together in the contracted area for the full seating interval, including setup and cleanup occupancy.";
  if (!vip1Only || event.guestCount <= VIP1_BASE_SEATING_CAPACITY) {
    const tables = availableTablesFor(seatingContractedAreas);
    const levelUpOnly = seatingContractedAreas.length === 1 && seatingContractedAreas[0] === "level-up-seating";
    addTables(levelUpOnly ? levelUpInOrder(tables) : tables, Math.max(0, event.guestCount - existingSeatingCapacity), contractedShortage, levelUpOnly);
    return generated;
  }

  const baseCapacity = summarizeEventSeating(event, existingEventReservations.filter((item) =>
    item.reservationType === "food-table" || floorPlanAreaBelongsToSection(item.areaId, "vip-1")),
  ).coveredCapacity;
  const baseNeeded = Math.max(0, VIP1_BASE_SEATING_CAPACITY - baseCapacity);
  if (addTables(availableTablesFor(seatingContractedAreas), baseNeeded, contractedShortage) < baseNeeded) return generated;

  const savedOverflow = existingSeatingCapacity - baseCapacity;
  const overflowNeeded = Math.max(0, event.guestCount - VIP1_BASE_SEATING_CAPACITY - savedOverflow);
  const [levelUp, clubhouse] = VIP1_OVERFLOW_SECTIONS;
  const levelUpTables = levelUpInOrder(availableTablesFor([levelUp]));
  const clubhouseTables = availableTablesFor([clubhouse]);
  const overflowShortage = "not enough verified VIP 1 overflow seats are available in Level Up and Clubhouse for the full seating interval.";
  if (seatingCapacity([...levelUpTables, ...clubhouseTables]) < overflowNeeded) {
    issues.push({ eventId: event.id, code: "no-valid-combination", message: `${event.name}: ${overflowShortage}`, blocking: true });
    return generated;
  }
  const levelUpSeats = overflowNeeded > 0 && levelUpTables.length > 0
    ? addTables(levelUpTables, Math.min(overflowNeeded, seatingCapacity(levelUpTables)), overflowShortage, true)
    : 0;
  addTables(clubhouseTables, Math.max(0, overflowNeeded - levelUpSeats), overflowShortage);
  return generated;
}

function generateInOrder(
  plan: FloorPlanDocument,
  mode: FloorPlanGenerationMode,
  selectedEventId: string | undefined,
  eventOrder: readonly FloorPlanEvent[],
  fixedReservations?: readonly FloorPlanReservation[],
  priorAreaIds?: ReadonlySet<string>,
) {
  const approved = ["Approved", "Updated After Approval", "Completed", "Archived"].includes(plan.status);
  const preserved = fixedReservations ? [...fixedReservations] : plan.reservations.flatMap((item) => {
    if (selectedEventId && item.floorPlanEventId !== selectedEventId) return [item];
    const event = plan.events.find(
      (candidate) => candidate.id === item.floorPlanEventId,
    );
    if (event) {
      const current = reservationForCurrentFloorPlanEvent(event, item);
      if (!current) return [];
      if (!approved && obsoleteAutomaticVip1Wall(event, item)) return [];
      if (mode === "fill-missing" || approved) return [current];
      if (mode === "replace-generated") {
        return item.source === "manual" || item.lockedByUser || item.placementOverride || item.timingSource === "staff-override" ? [current] : [];
      }
      return [];
    }
    if (mode === "fill-missing") return [item];
    if (mode === "replace-generated") {
      return item.source === "manual" || item.lockedByUser || item.timingSource === "staff-override" ? [item] : [];
    }
    return [];
  });
  const next = [...preserved];
  const issues: FloorPlanGenerationIssue[] = [];
  for (const event of eventOrder) {
    if (selectedEventId && event.id !== selectedEventId) continue;
    const generated = eventBaseReservations(plan, event, next, issues, undefined, priorAreaIds);
    for (const item of generated) {
      if (
        next.some(
          (existing) =>
            existing.id === item.id ||
            (existing.floorPlanEventId === item.floorPlanEventId &&
              getPhysicalFloorPlanAreaId(existing.areaId) === getPhysicalFloorPlanAreaId(item.areaId) &&
              existing.reservationType === item.reservationType),
        )
      ) {
        continue;
      }
      next.push(item);
    }
  }
  return { reservations: next, issues };
}

function eventSatisfied(event: FloorPlanEvent, reservations: readonly FloorPlanReservation[]) {
  const summary = summarizeEventSeating(event, reservations, { allReservations: reservations });
  return summary.fullEventCoverage && summary.foodAssigned >= summary.foodRequired;
}

/** Suggestions only: callers retain checked-save/version/publication protections. */
export function generateFloorPlanReservationProposal(
  plan: FloorPlanDocument,
  mode: FloorPlanGenerationMode,
  selectedEventId?: string,
  priorAreaIds?: ReadonlySet<string>,
): FloorPlanGenerationProposal {
  const selectedEvents = plan.events.filter((event) => !selectedEventId || event.id === selectedEventId);
  if (selectedEventId && selectedEvents.length === 0) throw new Error("Choose an event on this floor plan before repairing seating.");
  const priorPhysicalIds = priorAreaIds ? new Set([...priorAreaIds].map(getPhysicalFloorPlanAreaId)) : undefined;
  let result = generateInOrder(plan, mode, selectedEventId, selectedEvents, undefined, priorPhysicalIds);
  const satisfied = (reservations: readonly FloorPlanReservation[], issues: readonly FloorPlanGenerationIssue[]) =>
    !issues.some((issue) => issue.blocking) &&
    selectedEvents.every((event) => eventSatisfied(event, reservations)) &&
    !detectFloorPlanConflicts({ ...plan, reservations: [...reservations] }).some((conflict) =>
      !selectedEventId || conflict.eventIds.includes(selectedEventId));
  const mayReallocate = !selectedEventId && !["Approved", "Updated After Approval", "Completed", "Archived"].includes(plan.status);
  if (!satisfied(result.reservations, result.issues) && mayReallocate && selectedEvents.length > 1 &&
    !result.issues.some((issue) => issue.code === "missing-source")) {
    // Reconsider only unlocked generated choices. Staff/approved choices are constraints.
    const fixed = plan.reservations.filter((item) => item.source === "manual" || item.lockedByUser || item.placementOverride || item.timingSource === "staff-override");
    const order = [...selectedEvents].sort((left, right) => {
      const options = (event: FloorPlanEvent) => event.contractedAreaIds.reduce((total, id) => total + seatingInventoryForArea(id).length, 0);
      return options(left) - options(right) || right.guestCount - left.guestCount || left.id.localeCompare(right.id);
    });
    let explored = 0;
    let searchIncomplete = false;
    function allocate(index: number, reservations: FloorPlanReservation[], issues: FloorPlanGenerationIssue[]): typeof result | null {
      if (index === order.length) return satisfied(reservations, issues) ? { reservations, issues } : null;
      if (explored >= 256) { searchIncomplete = true; return null; }
      const event = order[index];
      const exclusions: Set<string>[] = [new Set()];
      const seen = new Set([""]);
      for (let variant = 0; variant < exclusions.length && variant < 24; variant += 1) {
        if (explored >= 256) { searchIncomplete = true; break; }
        explored += 1;
        const variantIssues: FloorPlanGenerationIssue[] = [];
        const additions = eventBaseReservations(plan, event, reservations, variantIssues, exclusions[variant], priorPhysicalIds);
        const next = [...reservations];
        for (const addition of additions) {
          if (!next.some((existing) => existing.floorPlanEventId === event.id &&
            existing.reservationType === addition.reservationType &&
            getPhysicalFloorPlanAreaId(existing.areaId) === getPhysicalFloorPlanAreaId(addition.areaId))) next.push(addition);
        }
        if (!variantIssues.some((issue) => issue.blocking) && eventSatisfied(event, next)) {
          const complete = allocate(index + 1, next, [...issues, ...variantIssues]);
          if (complete) return complete;
        }
        // Alternate only new choices, never the fixed records supplied by staff.
        for (const addition of additions.filter((item) => item.reservationType === "seating" || item.reservationType === "food-table")) {
          const alternate = new Set([...exclusions[variant], `${addition.reservationType}:${getPhysicalFloorPlanAreaId(addition.areaId)}`]);
          const key = [...alternate].sort().join("|");
          if (!seen.has(key)) { seen.add(key); exclusions.push(alternate); }
        }
      }
      if (exclusions.length > 24) searchIncomplete = true;
      return null;
    }
    const alternative = allocate(0, [...fixed], []);
    if (alternative) {
      result = alternative;
      result.issues.push({ eventId: "", code: "joint-reallocation", blocking: false,
        message: "An alternate combination of unlocked generated tables meets the overlapping parties’ requirements. Contracted areas, food proximity and seating buffers were retained; staff-selected and locked tables were not moved." });
    } else if (searchIncomplete) {
      result.issues = result.issues.filter((issue) => issue.code !== "no-valid-combination");
      result.issues.push({ eventId: "", code: "search-incomplete", blocking: true,
        message: "The bounded joint allocation search could not finish. Existing assignments were retained; this is not proof that no valid table combination exists." });
    }
  }
  // Never discard an existing event assignment in favor of an unsuccessful rework.
  for (const event of selectedEvents) {
    const savedRows = plan.reservations.filter((item) => item.floorPlanEventId === event.id);
    const replacingObsoleteWall = savedRows.some((item) => obsoleteAutomaticVip1Wall(event, item) &&
      !result.reservations.some((candidate) => candidate.id === item.id));
    if (mode !== "fill-missing" || replacingObsoleteWall) {
      const eventConflicts = detectFloorPlanConflicts({ ...plan, reservations: result.reservations }).some((conflict) => conflict.eventIds.includes(event.id));
      if ((!eventSatisfied(event, result.reservations) || eventConflicts || result.issues.some((issue) => issue.blocking && issue.eventId === event.id)) &&
        savedRows.length > 0) {
        result.reservations = [...result.reservations.filter((item) => item.floorPlanEventId !== event.id),
          ...savedRows];
        result.issues.push({ eventId: event.id, code: "assignments-preserved", blocking: true,
          message: `${event.name}: the replacement does not meet the full seating and food-table requirements, so existing assignments were retained.` });
      }
    }
  }
  const oldIds = new Set(plan.reservations.map((item) => item.id));
  const newIds = new Set(result.reservations.map((item) => item.id));
  return {
    ...result,
    addedReservationIds: result.reservations.filter((item) => !oldIds.has(item.id)).map((item) => item.id),
    movedReservationIds: plan.reservations.filter((item) => !newIds.has(item.id)).map((item) => item.id),
    complete: satisfied(result.reservations, result.issues),
  };
}

export function generateFloorPlanReservations(
  plan: FloorPlanDocument,
  mode: FloorPlanGenerationMode,
  selectedEventId?: string,
) {
  return generateFloorPlanReservationProposal(plan, mode, selectedEventId).reservations;
}

export function reservationAllowedForFloorPlanEvent(
  event: FloorPlanEvent,
  reservation: FloorPlanReservation,
) {
  if (!isVipOnlyFloorPlanEvent(event)) return true;
  return (
    reservation.reservationType === "room" &&
    event.contractedAreaIds.includes(reservation.areaId)
  );
}

export function reservationForCurrentFloorPlanEvent(
  event: FloorPlanEvent,
  reservation: FloorPlanReservation,
) {
  if (!reservationAllowedForFloorPlanEvent(event, reservation)) return null;
  if (reservationTimingSource(reservation, event) === "staff-override") {
    return reservation;
  }
  return {
    ...reservation,
    startAt: event.startAt,
    endAt: event.endAt,
  };
}

export function isVipOnlyFloorPlanEvent(event: FloorPlanEvent) {
  const onParBookingAreaIds = event.source.onParBookingAreaIds ?? [];
  return event.tripleseatEventId.startsWith("vip-") &&
    (onParBookingAreaIds.length === 0 ||
      event.contractedAreaIds.every((areaId) =>
        onParBookingAreaIds.includes(areaId),
      ));
}
