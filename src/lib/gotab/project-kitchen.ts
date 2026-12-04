import { zonedDateTimeToIso } from "@/lib/entertainment/time";
import { resolveKitchenLiveFoodAddOns } from "@/lib/kitchen/addons";
import { KITCHEN_RULE_CONFIG } from "@/lib/kitchen/config";
import type { KitchenChecklist } from "@/lib/kitchen/types";
import {
  normalizeEventFoodItem,
  type EventFoodProductMapping,
  type EventFoodSourceType,
  type NormalizedEventFoodItem,
} from "./event-food";

export type EventFoodProjectionException = {
  eventId: string;
  itemKey: string;
  foodName: string;
  reason: string;
};

export type EventFoodProjection = {
  requests: NormalizedEventFoodItem[];
  exceptions: EventFoodProjectionException[];
};

function localTimestamp(value: string | null, label: string) {
  const match = value?.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})$/);
  if (!match) throw new Error(`${label} is missing or invalid.`);
  return zonedDateTimeToIso(match[1], Number(match[2]), Number(match[3]));
}

type ProjectableKitchenRow = {
  key: string;
  foodName: string;
  description: string;
  quantity: number | null;
  orderQuantity?: number | null;
  unit: string;
  numberOfPans: number | null;
  panSize: "1/3" | "1/2" | null;
  selectedPanSize?: "1/3" | "1/2" | null;
  requestNotes?: string;
};

function mappingKey(row: ProjectableKitchenRow) {
  const panSize = row.panSize === "1/3"
    ? "THIRD_PAN"
    : row.panSize === "1/2"
      ? "HALF_PAN"
      : row.unit.toLowerCase().includes("pretzel plate") || (row.key === "addon:dessert-platter" && row.unit.toLowerCase() === "platters")
        ? "TRAY"
        : row.unit.toLowerCase().includes("bowl")
          ? "BOWL"
          : "NOT_APPLICABLE";
  return `${row.key}:${panSize}`;
}

const contractPlatterKinds = new Map<string, string>(
  Object.entries(KITCHEN_RULE_CONFIG.platter.rules).map(([kind, rule]) => [rule.rowKey, kind]),
);

export function isContractPlatterRow(rowKey: string) {
  return contractPlatterKinds.has(rowKey);
}

export function contractPlatterOrderQuantity(checklist: Pick<KitchenChecklist, "normalizedSelections">, rowKey: string) {
  const kind = contractPlatterKinds.get(rowKey);
  if (!kind) return null;
  const selections = (checklist.normalizedSelections ?? []).filter((selection) => selection.kinds.some((value) => value === kind));
  const quantity = selections.reduce((total, selection) => total + selection.quantity, 0);
  if (selections.some((selection) => selection.quantityProvided !== true || !Number.isSafeInteger(selection.quantity) || selection.quantity < 1) ||
      !Number.isSafeInteger(quantity) || quantity < KITCHEN_RULE_CONFIG.platter.minQuantity || quantity > KITCHEN_RULE_CONFIG.platter.maxQuantity) {
    throw new Error("A verified contract platter quantity is required; prep pan counts cannot be sent as ordered platters.");
  }
  return quantity;
}

export function projectKitchenChecklist(
  checklist: KitchenChecklist,
  mappings: readonly EventFoodProductMapping[],
  options: {
    sourceType?: EventFoodSourceType;
    sourceVersion: number;
    requesterName?: string | null;
    defaultPrepLeadMinutes?: number;
    bookedFoodQuantities?: ReadonlyMap<string, number>;
    submittedAt?: string;
  },
): EventFoodProjection {
  const eventId = String(checklist.event.eventId);
  const sourceType = options.sourceType ?? (eventId.startsWith("vip-") ? "VIP_ADDON" : "TRIPLESEAT_CONTRACT");
  const liveAddOnOrderQuantities = new Map(
    resolveKitchenLiveFoodAddOns(checklist.liveFoodAddOns).map((effect) => [
      effect.item.itemKey,
      effect.sourceQuantity,
    ]),
  );
  const rows: ProjectableKitchenRow[] = [
    ...checklist.sections.flatMap((section) => section.rows).filter((row) =>
      !options.bookedFoodQuantities || options.bookedFoodQuantities.has(row.key),
    ).map((row) => ({
      ...row,
      orderQuantity: options.bookedFoodQuantities?.get(row.key) ?? null,
    })),
    ...(!options.bookedFoodQuantities ? checklist.liveFoodAddOns : []).map((item) => ({
      key: item.itemKey,
      foodName: item.foodName,
      description: item.description,
      quantity: item.quantity,
      orderQuantity: liveAddOnOrderQuantities.get(item.itemKey) ?? null,
      unit: item.unit,
      numberOfPans: item.numberOfPans,
      panSize: item.panSize,
      selectedPanSize: item.selectedPanSize ?? null,
      ...(item.requestNotes ? { requestNotes: item.requestNotes } : {}),
    })),
  ];
  const mappingByKey = new Map(mappings.map((mapping) => [
    `${mapping.canonicalProductKey}:${mapping.panSize}`,
    mapping,
  ]));
  const requests: NormalizedEventFoodItem[] = [];
  const exceptions: EventFoodProjectionException[] = [];
  let foodServiceAt: string;
  let prepDueAt: string;
  try {
    if (options.submittedAt && rows.every((row) => row.key.startsWith("addon:")) &&
        ["EVENT_HOST_ADDON", "REFILL", "VIP_ADDON"].includes(options.sourceType ?? "")) {
      // A staff refill is needed now, independently of contract-review timing.
      foodServiceAt = new Date(options.submittedAt).toISOString();
      prepDueAt = foodServiceAt;
    } else {
      foodServiceAt = localTimestamp(checklist.timing.foodReadyBy, "Food service time");
      prepDueAt = checklist.timing.earliestPrepTime
        ? localTimestamp(checklist.timing.earliestPrepTime, "Prep due time")
        : new Date(
            Date.parse(foodServiceAt) - (options.defaultPrepLeadMinutes ?? 60) * 60_000,
          ).toISOString();
    }
  } catch (error) {
    const reason = error instanceof Error ? error.message : "Kitchen timing is invalid.";
    return {
      requests,
      exceptions: rows.map((row) => ({ eventId, itemKey: row.key, foodName: row.foodName, reason })),
    };
  }

  for (const row of rows) {
    const quantity = row.numberOfPans ?? row.quantity;
    if (!Number.isSafeInteger(quantity) || quantity == null || quantity <= 0) {
      exceptions.push({
        eventId,
        itemKey: row.key,
        foodName: row.foodName,
        reason: "A positive operational quantity is required.",
      });
      continue;
    }
    const rowMappingKey = mappingKey(row);
    // Reuse only the exact bowl product; retain the prep row's source identity.
    const mapping = mappingByKey.get(rowMappingKey) ??
      (rowMappingKey === "sauce-bbq:BOWL"
        ? mappingByKey.get("addon:bbq-sauce:BOWL")
        : null) ??
      // Both bars use the same BBQ product; keep each refill's source ID distinct.
      (row.key === "addon:appetizer-refill-bbq"
        ? mappingByKey.get(mappingKey({ ...row, key: "addon:wing-refill-bbq" }))
        : null) ?? null;
    if (!mapping || !mapping.gotabProductUuid) {
      exceptions.push({
        eventId,
        itemKey: row.key,
        foodName: row.foodName,
        reason: "A verified GoTab product mapping is required.",
      });
      continue;
    }
    try {
      // Contract platter products are purchased in platters, not in prep pans.
      // Preserve the prep quantities and mapping while giving GoTab the ordered count.
      const orderQuantity = (sourceType === "TRIPLESEAT_CONTRACT" ? contractPlatterOrderQuantity(checklist, row.key) : null) ?? row.orderQuantity;
      const request = normalizeEventFoodItem({ ...row, orderQuantity }, {
        id: `${eventId}-${row.key}-${options.sourceVersion}`,
        eventId,
        tripleseatEventId: eventId.startsWith("vip-") ? null : eventId,
        tripleseatBookingId: checklist.event.bookingId == null ? null : String(checklist.event.bookingId),
        sourceType,
        sourceRecordId: row.key,
        sourceVersion: options.sourceVersion,
        originalSourceName: row.foodName,
        eventName: checklist.event.name,
        eventArea: checklist.event.room,
        foodServiceAt,
        prepDueAt,
        requesterName: options.requesterName ?? null,
        requestNotes: [row.requestNotes, eventId.startsWith("vip-") && checklist.event.startTime &&
          Number.isFinite(Date.parse(checklist.event.startTime))
          ? `Reservation time: ${new Intl.DateTimeFormat("en-US", {
              timeZone: "America/New_York", hour: "numeric", minute: "2-digit",
            }).format(new Date(checklist.event.startTime))}`
          : null].filter(Boolean).join(" | ") || null,
        dietaryNotes: checklist.event.foodNotes?.map((note) => note.text).join(" | ") || null,
        allergyNotes: null,
      }, mapping);
      if (options.submittedAt && row.key.startsWith("addon:") &&
          ["EVENT_HOST_ADDON", "REFILL", "VIP_ADDON"].includes(request.sourceType)) {
        request.approvalStatus = "APPROVED";
        request.dispatchStatus = "QUEUED_FOR_KITCHEN";
      }
      requests.push(request);
    } catch (error) {
      exceptions.push({
        eventId,
        itemKey: row.key,
        foodName: row.foodName,
        reason: error instanceof Error ? error.message : "The food row could not be normalized.",
      });
    }
  }
  return { requests, exceptions };
}
