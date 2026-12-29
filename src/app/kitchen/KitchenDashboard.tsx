"use client";

import Image from "next/image";
import { CalendarDays, ChevronDown, ChevronRight, Clock3, CookingPot, History, ListChecks, Maximize2, Menu, Minimize2, Monitor, PanelLeftClose, PanelLeftOpen, Printer, TriangleAlert, Users } from "lucide-react";
import { kitchenReadyByLabel, KitchenTimeline } from "./KitchenTimeline";
import { KitchenTickets } from "./KitchenTickets";
import { KitchenPrepTable } from "./KitchenPrepTable";
import sheet from "./KitchenSheet.module.css";
import { EventSelectionBridge, useEventContext } from "@/app/_components/EventContext";
import { operationalKitchenEventId } from "@/lib/vip-prep/identity";
import { kitchenProgress } from "@/lib/kitchen/production";
import { FoodDeliveryPanel, KitchenExpoPanel, KitchenProductionPanel } from "./KitchenOperationsPanel";
import type { EventFoodDelivery } from "@/lib/gotab/delivery";
import { KitchenSheetViewport } from "./KitchenSheetViewport";
import { kitchenAssignedEventStaff, kitchenFoodRunnerPrefill, type KitchenSheetChecklist } from "./staff-prefill";
import { subscribeStaffingUpdates } from "@/lib/staffing/live-updates";
import { servingChafingSetup, type ServingChafingSetup } from "@/lib/operations/setup";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import {
  PortalFrame,
  PortalHeader,
  PortalNavigation,
} from "@/app/_components/PortalShell";
import {
  AUDIO_ALERT_ERROR,
  ensureAudioContextRunning,
  playAlertTone,
  soundAlertButtonLabel,
  type SoundAlertState,
} from "../../lib/kitchen/alert-sound";
import {
  dueKitchenAlerts,
  easternMinuteKey,
  kitchenTimedAlerts,
  newlyObservedDueKitchenAlerts,
  type KitchenDashboardAlert,
  type KitchenLiveAddOnAlert,
  type KitchenTimedAlert,
} from "../../lib/kitchen/alerts";
import { quantityAwareReadinessKey } from "../../lib/kitchen/readiness";
import { appetizerDropReminder } from "../../lib/kitchen/appetizer-drop";
import type {
  KitchenAddOnActivity,
  KitchenAddOnCompletion,
  KitchenCategory,
  KitchenChecklist,
  KitchenChecklistRow,
  KitchenChecklistSection,
  KitchenFoodNoteSource,
  KitchenLiveFoodAddOn,
} from "@/lib/kitchen/types";

type KitchenDayResponse = {
  date: string;
  serverTime: string;
  events: KitchenSheetChecklist[];
  bwaOptions: string[];
  archivedEventCount: number;
  addOnActivity: KitchenAddOnActivity[];
  addOnCompletions: KitchenAddOnCompletion[];
  lastSyncedAt: string | null;
  sourceMode: string;
  syncStatus: "running" | "success" | "error" | "never";
  syncError: string | null;
  warnings: string[];
  missingEnvironmentVariables: string[];
  foodDelivery?: EventFoodDelivery[];
  foodDeliveryError?: string | null;
  vipBookingSync?: {
    status: "success" | "error" | "unconfigured";
    lastSuccessfulRefreshAt: string | null;
    error: string | null;
    reservationCount: number | null;
  };
};

export function printableEventChecklists<T extends KitchenChecklist>(events: readonly T[]) {
  return [...events];
}

export function vipKitchenArrivalLabel(checklist: KitchenChecklist) {
  if (!checklist.vipArrival || checklist.vipArrival.foodStatus === "STATUS_UNAVAILABLE") return "VIP check-in status unavailable — food release unverified.";
  if (!checklist.vipArrival.checkedInAt) return "Awaiting VIP check-in — food not released.";
  switch (checklist.vipArrival.foodStatus) {
    case "FOOD_SENT": return "VIP checked in — preordered food accepted by GoTab.";
    case "NO_FOOD_ITEMS": return "VIP checked in — no preordered food.";
    case "FOOD_SCHEDULED": return `VIP checked in — food scheduled${checklist.vipArrival.scheduledReleaseAt ? ` for ${formatTime(checklist.vipArrival.scheduledReleaseAt)}` : "; release time needs verification"}.`;
    case "FOOD_PARTIAL": return "VIP checked in — food partially accepted; remaining items need attention.";
    case "FOOD_HELD": return "VIP checked in — food held; review the item-level issue before retrying.";
    case "FOOD_UNCERTAIN": return "VIP checked in — food delivery uncertain; do not resubmit blindly.";
    case "FOOD_SEND_FAILED": return "VIP checked in — food send failed; review before retrying.";
    default: return "VIP checked in — food release pending; acceptance not yet confirmed.";
  }
}

export function VipKitchenPreorder({ checklist }: { checklist: KitchenChecklist }) {
  const booking = checklist.event.vipBooking;
  if (!booking && !String(checklist.event.eventId).startsWith("vip-")) return null;
  return <section className="kitchen-vip-preorder" aria-label="VIP booked food and arrival gate" style={{ border: "2px solid #18332F", padding: "12px 16px", margin: "8px 0", breakInside: "avoid" }}>
    <strong>{vipKitchenArrivalLabel(checklist)}</strong>
    {booking ? <>
      <p>On Par Bookings · Confirmation {booking.confirmationCode} · Source updated {formatPreppedTimestamp(booking.updatedAt)}</p>
      <h3>Purchased food — booking quantities</h3>
      {booking.foodPrep.length ? <ul>{booking.foodPrep.map((item, index) => <li key={`${item.code}:${index}`}>{item.quantity} × {item.label}</li>)}</ul> : <p>No preordered food. This remains a valid VIP booking.</p>}
      {booking.preorderChange ? <div role="note" aria-label="VIP preorder change" style={{ border: "1px solid currentColor", padding: "8px" }}>
        <strong>Preorder changed · {formatPreppedTimestamp(booking.preorderChange.sourceUpdatedAt)}</strong>
        <p>{booking.preorderChange.message}</p>
        <p>Previous: {booking.preorderChange.previous.map((item) => `${item.quantity} × ${item.label}`).join("; ") || "No preordered food"}.</p>
        <p>Current: {booking.preorderChange.current.map((item) => `${item.quantity} × ${item.label}`).join("; ") || "No preordered food"}.</p>
        <p>Food is not released by this update. If the initial order was already released, use the correction/additional-order workflow; do not resend the original order.</p>
      </div> : null}
      {booking.mappingIssues?.length ? <ul aria-label="VIP food mapping issues">{booking.mappingIssues.map((issue, index) => <li key={`${issue.code}:${index}`}><strong>{issue.quantity} × {issue.label}:</strong> {issue.message}</li>)}</ul> : null}
      <p>Preparation quantities below are calculated pieces, trays, bags and pans—not additional purchased platters. Preparing or printing this sheet does not release food.</p>
    </> : <p>Refresh On Par Bookings to verify the exact purchased food. Preparation totals below must not be treated as booked platter quantities.</p>}
    {checklist.vipArrival?.checkedInAt ? <p>Arrival confirmed in Event Host by {checklist.vipArrival.checkedInBy || "employee not recorded"} · {formatPreppedTimestamp(checklist.vipArrival.checkedInAt)}</p> : null}
    {checklist.vipArrival?.itemIssues.length ? <ul aria-label="VIP food release issues">{checklist.vipArrival.itemIssues.map((issue, index) => <li key={`${issue}:${index}`}>{issue}</li>)}</ul> : null}
  </section>;
}

type LoadState = "loading" | "ready" | "error";
type SyncState = "idle" | "syncing" | "error";
type BwaSaveState = "idle" | "saving" | "saved" | "error" | "conflict";
type StaffAssignmentDraft = {
  setup: string[];
  foodRunners: string[];
  pocs: string[];
  preppedBy: string;
  verifiedBy: string;
  /** Local edit intent only; never stored as a kitchen assignment. */
  foodRunnerEdited?: true;
};
type FoodDescriptionItem = {
  foodName: string;
  description: string;
  quantity: number | null;
  unit: string;
  numberOfPans: number | null;
  panSize: string | null;
};

const DISMISSED_ALERTS_STORAGE_KEY = "ope-kitchen-dismissed-alerts-v1";
const KITCHEN_ZOOM_STORAGE_KEY = "ope-kitchen-dashboard-zoom-v1";
const KITCHEN_ZOOM_MIN = 40;
const KITCHEN_ZOOM_MAX = 130;
const KITCHEN_ZOOM_STEP = 10;
const LIVE_REFRESH_INTERVAL_MS = 3_000;
const ALERT_CHECK_INTERVAL_MS = 10_000;
const EMPTY_READINESS_KEYS: ReadonlySet<string> = new Set();

export {
  ensureAudioContextRunning,
  soundAlertButtonLabel,
} from "../../lib/kitchen/alert-sound";
export type { SoundAlertState } from "../../lib/kitchen/alert-sound";

const categoryOrder: KitchenCategory[] = ["dessert", "taco", "wing", "appetizer", "platters", "sauces"];

const categoryLabels: Record<KitchenCategory, string> = {
  dessert: "Assorted Desserts",
  taco: "Taco Bar",
  wing: "Wing Bar",
  appetizer: "Appetizer Bar",
  platters: "Platters",
  sauces: "Sauce Bowls",
};

const categoryClassNames: Record<KitchenCategory, string> = {
  dessert: "dessert",
  taco: "taco",
  wing: "wing",
  appetizer: "appetizer",
  platters: "platter",
  sauces: "sauce",
};

const foodNoteSourceLabels: Record<KitchenFoodNoteSource, string> = {
  "event-description": "Event description",
  "event-note": "Event note",
  "event-document": "Event contract",
  "booking-note": "Booking note",
  "booking-document": "Booking contract",
};

const SIMPLE_TIME_PATTERN = /^(\d{1,2}):(\d{2})(?::\d{2})?(?:\s*([AP]M))?$/i;
const LOCAL_DATE_TIME_PATTERN =
  /^\d{4}-\d{2}-\d{2}T(\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?$/;

export function clockParts(value: string) {
  const match = value.match(SIMPLE_TIME_PATTERN) ?? value.match(LOCAL_DATE_TIME_PATTERN);
  if (!match) {
    return null;
  }
  const originalHours = Number(match[1]);
  const minutes = Number(match[2]);
  const suppliedSuffix = match[3]?.toUpperCase();
  if (
    minutes > 59 ||
    (suppliedSuffix
      ? originalHours < 1 || originalHours > 12
      : originalHours > 23)
  ) {
    return null;
  }
  const hours =
    suppliedSuffix === "PM" && originalHours < 12
      ? originalHours + 12
      : suppliedSuffix === "AM" && originalHours === 12
        ? 0
        : originalHours;
  return { hours, minutes };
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

function shiftDate(date: string, days: number) {
  const value = new Date(`${date}T12:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

function dateLabel(date: string) {
  const value = new Date(`${date}T12:00:00Z`);
  if (Number.isNaN(value.getTime())) {
    return date;
  }
  return new Intl.DateTimeFormat("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  }).format(value);
}

export function formatTime(value: string | null) {
  if (!value) {
    return "Needs review";
  }

  const clock = clockParts(value);
  if (clock) {
    const suffix = clock.hours >= 12 ? "PM" : "AM";
    const displayHours = clock.hours % 12 || 12;
    return `${displayHours}:${String(clock.minutes).padStart(2, "0")} ${suffix}`;
  }

  const parsed = new Date(value);
  if (!Number.isNaN(parsed.getTime())) {
    return new Intl.DateTimeFormat("en-US", {
      hour: "numeric",
      minute: "2-digit",
      timeZone: "America/New_York",
    }).format(parsed);
  }

  return "Needs review";
}

function formatTimestamp(value: string | null) {
  if (!value) {
    return "Not synced yet";
  }
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    return value;
  }
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "America/New_York",
  }).format(parsed);
}

export function formatPreppedTimestamp(value: string | null) {
  if (!value) {
    return "Time not recorded";
  }
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    return "Time not recorded";
  }
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "America/New_York",
  }).format(parsed);
}

export function timeSortValue(value: string | null) {
  if (!value) {
    return Number.POSITIVE_INFINITY;
  }
  // Compare zoned timestamps and local clock strings in the same venue minutes.
  const clock = clockParts(value) ?? clockParts(formatTime(value));
  return clock ? clock.hours * 60 + clock.minutes : Number.POSITIVE_INFINITY;
}

function sameEventId(left: string | number | null, right: string | number) {
  return left !== null && String(left) === String(right);
}

export function focusedKitchenChecklist(events: readonly KitchenChecklist[], preferredEventId: string | null) {
  if (!preferredEventId) return null;
  const matches = events.filter((event) => preferredEventId.startsWith("vip-")
    ? String(event.event.eventId) === preferredEventId
    : operationalKitchenEventId(event.event.eventId) === preferredEventId);
  return matches.length === 1 ? matches[0] : null;
}

function formatCount(value: number | null, singular: string, plural = `${singular}s`) {
  if (value === null) {
    return "Needs review";
  }
  return `${value} ${value === 1 ? singular : plural}`;
}

function formatQuantity(
  row: Pick<KitchenChecklistRow | KitchenLiveFoodAddOn, "quantity" | "unit">,
) {
  if (row.quantity === null) {
    return "Needs review";
  }
  const unit =
    row.quantity === 1 && row.unit === "pretzel plates"
      ? "pretzel plate"
      : row.unit;
  return `${row.quantity} ${unit}`.trim();
}

function readinessRequestKey(eventId: string | number, itemKey: string) {
  return `${String(eventId)}::${itemKey}`;
}

export function shouldApplyKitchenDayResponse(
  requestedDate: string,
  requestGeneration: number,
  selectedDate: string,
  currentGeneration: number,
) {
  return (
    requestedDate === selectedDate &&
    requestGeneration === currentGeneration
  );
}

function safeStoredAlertIds() {
  try {
    const parsed = JSON.parse(
      window.localStorage.getItem(DISMISSED_ALERTS_STORAGE_KEY) ?? "[]",
    ) as unknown;
    return new Set(
      Array.isArray(parsed)
        ? parsed.filter((value): value is string => typeof value === "string")
        : [],
    );
  } catch {
    return new Set<string>();
  }
}

function persistDismissedAlertIds(ids: ReadonlySet<string>) {
  window.localStorage.setItem(
    DISMISSED_ALERTS_STORAGE_KEY,
    JSON.stringify([...ids]),
  );
}

export function clampKitchenZoom(value: number) {
  if (!Number.isFinite(value)) {
    return 100;
  }
  const stepped = Math.round(value / KITCHEN_ZOOM_STEP) * KITCHEN_ZOOM_STEP;
  return Math.min(KITCHEN_ZOOM_MAX, Math.max(KITCHEN_ZOOM_MIN, stepped));
}

export function nextKitchenZoom(current: number, direction: -1 | 1) {
  return clampKitchenZoom(current + direction * KITCHEN_ZOOM_STEP);
}

function safeStoredKitchenZoom() {
  try {
    const stored = window.localStorage.getItem(KITCHEN_ZOOM_STORAGE_KEY);
    return stored === null ? 100 : clampKitchenZoom(Number(stored));
  } catch {
    return 100;
  }
}

function persistKitchenZoom(value: number) {
  try {
    window.localStorage.setItem(KITCHEN_ZOOM_STORAGE_KEY, String(value));
  } catch {
    // The selected zoom still applies for this session if storage is blocked.
  }
}

function sourceModeLabel(mode: string) {
  if (mode.toLowerCase() === "mock") {
    return "Mock data";
  }
  if (mode.toLowerCase() === "live") {
    return "Live Tripleseat";
  }
  return mode || "Unknown source";
}

export default function KitchenDashboard() {
  const eventContext = useEventContext();
  const [selectedDate, setSelectedDate] = useState(easternToday);
  const [operationsView, setOperationsView] = useState<"events" | "production" | "expo">("events");
  const [day, setDay] = useState<KitchenDayResponse | null>(null);
  const [loadState, setLoadState] = useState<LoadState>("loading");
  const [syncState, setSyncState] = useState<SyncState>("idle");
  const [bookingSyncState, setBookingSyncState] = useState<SyncState>("idle");
  const [bookingSyncMessage, setBookingSyncMessage] = useState("");
  const [error, setError] = useState("");
  const [selectedEventId, setSelectedEventId] = useState<string | number | null>(null);
  const checklistTriggerRef = useRef<HTMLElement | null>(null);
  const [pendingPrintId, setPendingPrintId] = useState<string | number | null>(null);
  const [staffDrafts, setStaffDrafts] = useState<
    Record<string, StaffAssignmentDraft>
  >({});
  const staffDraftsRef = useRef<Record<string, StaffAssignmentDraft>>({});
  const dirtyStaffRef = useRef(new Set<string>());
  const savingStaffRef = useRef(new Set<string>());
  const staffRevisionRef = useRef<Record<string, string | null>>({});
  const [staffConflicts, setStaffConflicts] = useState<string[]>([]);
  const [bwaSaveStates, setBwaSaveStates] = useState<Record<string, BwaSaveState>>({});
  const [readinessPending, setReadinessPending] = useState<Set<string>>(
    () => new Set(),
  );
  const [completionPending, setCompletionPending] = useState<Set<string>>(
    () => new Set(),
  );
  const [preppedPending, setPreppedPending] = useState<Set<string>>(
    () => new Set(),
  );
  const [descriptionItem, setDescriptionItem] =
    useState<FoodDescriptionItem | null>(null);
  const [soundAlertState, setSoundAlertState] =
    useState<SoundAlertState>("waiting");
  const [dashboardZoom, setDashboardZoom] = useState(100);
  const [alertQueue, setAlertQueue] = useState<KitchenTimedAlert[]>([]);
  const [addOnAlertQueue, setAddOnAlertQueue] = useState<
    KitchenLiveAddOnAlert[]
  >([]);
  const [liveRefreshHealthy, setLiveRefreshHealthy] = useState(true);
  const [signOffFailure, setSignOffFailure] = useState<{ key: string; message: string } | null>(null);
  const [lastLiveRefreshAt, setLastLiveRefreshAt] = useState<string | null>(
    null,
  );
  const audioContextRef = useRef<AudioContext | null>(null);
  const soundActivationInFlightRef = useRef(false);
  const dismissedAlertIdsRef = useRef<Set<string>>(new Set());
  const knownTimedAlertIdsRef = useRef<Set<string>>(new Set());
  const knownTimedAlertDateRef = useRef<string | null>(null);
  const lastAlertCheckAtRef = useRef<string | null>(null);
  const selectedDateRef = useRef(selectedDate);
  const dayLoadGenerationRef = useRef(0);
  const ignoredRequestedDateRef = useRef<string | null>(null);
  selectedDateRef.current = selectedDate;

  const selectKitchenDate = useCallback((nextDate: string, preserveContext = false) => {
    if (!preserveContext) {
      ignoredRequestedDateRef.current = eventContext.requestedDate ?? eventContext.selectedEvent?.date ?? null;
      eventContext.clearEvent();
    }
    if (!nextDate || nextDate === selectedDateRef.current) {
      return;
    }
    selectedDateRef.current = nextDate;
    dayLoadGenerationRef.current += 1;
    setAddOnAlertQueue([]);
    setSelectedEventId(null);
    checklistTriggerRef.current = null;
    setSelectedDate(nextDate);
    setSyncState("idle");
    setBookingSyncState("idle");
    setBookingSyncMessage("");
    setError("");
  }, [eventContext.clearEvent, eventContext.requestedDate, eventContext.selectedEvent?.date]);

  useEffect(() => {
    const preferredDate = eventContext.requestedDate ?? eventContext.selectedEvent?.date;
    if (!preferredDate) { ignoredRequestedDateRef.current = null; return; }
    if (preferredDate === ignoredRequestedDateRef.current) return;
    if (eventContext.ready && preferredDate && /^\d{4}-\d{2}-\d{2}$/.test(preferredDate)) {
      selectKitchenDate(preferredDate, true);
    }
  }, [eventContext.ready, eventContext.requestedDate, eventContext.selectedEvent?.date, selectKitchenDate]);

  const loadDay = useCallback(async (
    date: string,
    signal?: AbortSignal,
    background = false,
  ) => {
    if (date !== selectedDateRef.current) {
      return false;
    }
    const requestGeneration = ++dayLoadGenerationRef.current;
    if (!background) {
      setLoadState("loading");
      setError("");
    }

    try {
      const response = await fetch(`/api/kitchen/day?date=${encodeURIComponent(date)}`, {
        cache: "no-store",
        signal,
      });
      const payload = (await response.json().catch(() => null)) as (KitchenDayResponse & { error?: string }) | null;
      if (!response.ok || !payload) {
        throw new Error(payload?.error || "Unable to load the kitchen day.");
      }
      if (
        !shouldApplyKitchenDayResponse(
          date,
          requestGeneration,
          selectedDateRef.current,
          dayLoadGenerationRef.current,
        )
      ) {
        return false;
      }

      const visiblePayload = {
        ...payload,
        events: printableEventChecklists(payload.events),
      };

      // Event add-ons are delivered to GoTab KDS directly; they are not
      // duplicated as kitchen-sheet alerts.
      const nextAddOnAlerts: KitchenLiveAddOnAlert[] = [];
      setAddOnAlertQueue((current) => {
        const applicableIds = new Set(
          nextAddOnAlerts.map((alert) => alert.id),
        );
        const stillApplicable = current.filter((alert) =>
          applicableIds.has(alert.id),
        );
        const queuedIds = new Set(
          stillApplicable.map((alert) => alert.id),
        );
        const additions = nextAddOnAlerts.filter(
          (alert) => !queuedIds.has(alert.id),
        );
        return additions.length
          ? [...stillApplicable, ...additions]
          : stillApplicable;
      });
      setDay(visiblePayload);
      setLiveRefreshHealthy(true);
      setLastLiveRefreshAt(new Date().toISOString());
      setStaffDrafts((current) => {
        const retained = Object.entries(current).filter(([eventId]) =>
          dirtyStaffRef.current.has(eventId) || savingStaffRef.current.has(eventId),
        );
        const next = { ...Object.fromEntries(retained), ...Object.fromEntries(
          visiblePayload.events.map((checklist) => {
            const eventKey = String(checklist.event.eventId);
            const keepDraft = dirtyStaffRef.current.has(eventKey) || savingStaffRef.current.has(eventKey);
            if (!keepDraft) staffRevisionRef.current[eventKey] = checklist.assignmentUpdatedAt ?? null;
            return [
              eventKey,
              keepDraft && Object.hasOwn(current, eventKey)
                ? current[eventKey]
                  : {
                    setup: checklist.setup ?? [],
                    foodRunners: checklist.foodRunners ?? (
                      checklist.foodRunnerOrBwa
                        ? [checklist.foodRunnerOrBwa]
                        : []
                    ),
                    pocs: checklist.pocs ?? [],
                    preppedBy: checklist.preppedBy ?? "",
                    verifiedBy: checklist.verifiedBy ?? "",
                  },
            ];
          }),
        ) };
        staffDraftsRef.current = next;
        return next;
      });
      if (!background) {
        setBwaSaveStates({});
      }
      setSelectedEventId((current) => {
        if (current !== null && payload.events.some((checklist) => sameEventId(current, checklist.event.eventId))) {
          return current;
        }
        return null;
      });
      setLoadState("ready");
      return true;
    } catch (loadError) {
      if (loadError instanceof DOMException && loadError.name === "AbortError") {
        return false;
      }
      if (
        !shouldApplyKitchenDayResponse(
          date,
          requestGeneration,
          selectedDateRef.current,
          dayLoadGenerationRef.current,
        )
      ) {
        return false;
      }
      if (background) {
        setLiveRefreshHealthy(false);
        return false;
      }
      setLoadState("error");
      setError(loadError instanceof Error ? loadError.message : "Unable to load the kitchen day.");
      return false;
    }
  }, []);

  useEffect(() => {
    setDashboardZoom(safeStoredKitchenZoom());
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void loadDay(selectedDate, controller.signal);
    return () => controller.abort();
  }, [loadDay, selectedDate]);

  useEffect(() => {
    if (loadState !== "ready") {
      return;
    }

    let refreshing = false;
    let pendingStaffingRefresh = false;
    let cancelled = false;
    const refresh = async () => {
      if (cancelled || refreshing || document.visibilityState !== "visible") {
        return;
      }
      refreshing = true;
      pendingStaffingRefresh = false;
      try {
        await loadDay(selectedDate, undefined, true);
      } finally {
        refreshing = false;
        if (pendingStaffingRefresh && !cancelled) void refresh();
      }
    };
    const interval = window.setInterval(
      () => void refresh(),
      LIVE_REFRESH_INTERVAL_MS,
    );
    const refreshOnVisible = () => {
      if (document.visibilityState === "visible") {
        void refresh();
      }
    };
    const stopStaffingUpdates = subscribeStaffingUpdates(({ date }) => {
      if (date === selectedDate && !cancelled) {
        pendingStaffingRefresh = true;
        void refresh();
      }
    });
    window.addEventListener("focus", refreshOnVisible);
    window.addEventListener("online", refreshOnVisible);
    document.addEventListener("visibilitychange", refreshOnVisible);
    return () => {
      cancelled = true;
      pendingStaffingRefresh = false;
      stopStaffingUpdates();
      window.clearInterval(interval);
      window.removeEventListener("focus", refreshOnVisible);
      window.removeEventListener("online", refreshOnVisible);
      document.removeEventListener("visibilitychange", refreshOnVisible);
    };
  }, [loadDay, loadState, selectedDate]);

  const sortedEvents = useMemo(
    () =>
      [...(day?.events ?? [])].sort(
        (left, right) =>
          timeSortValue(left.timing.startTime ?? left.event.startTime) -
            timeSortValue(right.timing.startTime ?? right.event.startTime) ||
          left.event.name.localeCompare(right.event.name),
      ),
    [day?.events],
  );

  const selectedChecklist =
    sortedEvents.find((checklist) => sameEventId(selectedEventId, checklist.event.eventId)) ?? null;
  const focusedEvent = focusedKitchenChecklist(sortedEvents, eventContext.preferredEventId);
  const visibleKitchenEvents = operationsView === "events" || !eventContext.preferredEventId
    ? sortedEvents : focusedEvent ? [focusedEvent] : [];
  const openedContextEventRef = useRef<string | null>(null);
  useEffect(() => {
    if (!eventContext.preferredEventId) {
      openedContextEventRef.current = null;
    } else if (focusedEvent && day?.date === selectedDate && openedContextEventRef.current !== eventContext.preferredEventId) {
      openedContextEventRef.current = eventContext.preferredEventId;
      checklistTriggerRef.current = null;
      setSelectedEventId(focusedEvent.event.eventId);
    }
  }, [day?.date, eventContext.preferredEventId, focusedEvent, selectedDate]);
  const retainedStaffDraftCount = Object.keys(staffDrafts).filter((eventId) =>
    dirtyStaffRef.current.has(eventId) && !sortedEvents.some((event) => String(event.event.eventId) === eventId),
  ).length;
  const eventSelection = (checklist: KitchenChecklist) => ({
    eventId: String(checklist.event.eventId), eventName: checklist.event.name,
    date: checklist.event.localDate, area: checklist.event.room ?? "", guestCount: checklist.event.guestCount ?? undefined,
    foodRunner: checklist.foodRunners?.join(", ") || checklist.foodRunnerOrBwa,
    poc: checklist.pocs?.join(", "),
  });
  const warningCount = sortedEvents.reduce((sum, checklist) => sum + checklist.warnings.length, 0);
  const reviewCount = sortedEvents.filter((checklist) => checklist.needsReview).length;
  const timedAlerts = useMemo(
    () => kitchenTimedAlerts(sortedEvents, selectedDate),
    [selectedDate, sortedEvents],
  );
  const timedAlertsRef = useRef(timedAlerts);
  timedAlertsRef.current = timedAlerts;
  const activeAlert =
    addOnAlertQueue[0] ?? alertQueue[0] ?? null;
  const activeAlertId = activeAlert?.id ?? null;

  useEffect(() => {
    if (pendingPrintId === null || !sameEventId(selectedEventId, pendingPrintId)) {
      return;
    }
    const frame = window.requestAnimationFrame(() => {
      window.print();
      setPendingPrintId(null);
      setSelectedEventId(null);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [pendingPrintId, selectedEventId]);

  useEffect(() => {
    dismissedAlertIdsRef.current = safeStoredAlertIds();
  }, []);

  useEffect(() => {
    let active = true;
    const removeActivationListeners = () => {
      window.removeEventListener("pointerdown", activateFromInteraction, true);
      window.removeEventListener("keydown", activateFromInteraction, true);
    };
    const activate = async (reportFailure: boolean) => {
      const enabled = await enableSoundAlerts(reportFailure);
      if (active && enabled) {
        removeActivationListeners();
      }
    };
    function activateFromInteraction() {
      void activate(true);
    }

    window.addEventListener("pointerdown", activateFromInteraction, true);
    window.addEventListener("keydown", activateFromInteraction, true);
    void activate(false);

    return () => {
      active = false;
      removeActivationListeners();
    };
  }, []);

  useEffect(() => {

    const scanForAlerts = () => {
      const currentMinute = easternMinuteKey(new Date());
      const lastCheckedAt = lastAlertCheckAtRef.current ?? currentMinute;
      const selectedDateChanged =
        knownTimedAlertDateRef.current !== selectedDate;
      const newlyOverdue = selectedDateChanged
        ? []
        : newlyObservedDueKitchenAlerts(
            timedAlerts,
            knownTimedAlertIdsRef.current,
            currentMinute,
            dismissedAlertIdsRef.current,
          );
      knownTimedAlertDateRef.current = selectedDate;
      for (const alert of timedAlerts) {
        knownTimedAlertIdsRef.current.add(alert.id);
      }
      const due = dueKitchenAlerts(
        timedAlerts,
        lastCheckedAt,
        currentMinute,
        dismissedAlertIdsRef.current,
      );
      const dueThisMinute = timedAlerts.filter(
        (alert) =>
          alert.scheduledAt === currentMinute &&
          (!alert.expiresAt || alert.expiresAt > currentMinute) &&
          !dismissedAlertIdsRef.current.has(alert.id),
      );
      setAlertQueue((current) => {
        const currentAlertIds = new Set(
          timedAlerts.map((alert) => alert.id),
        );
        const stillApplicable = current.filter(
          (alert) => currentAlertIds.has(alert.id) &&
            (!alert.expiresAt || alert.expiresAt > currentMinute),
        );
        const existingIds = new Set(
          stillApplicable.map((alert) => alert.id),
        );
        const additions = [
          ...newlyOverdue,
          ...due,
          ...dueThisMinute,
        ].filter(
          (alert, index, candidates) =>
            !existingIds.has(alert.id) &&
            candidates.findIndex((candidate) => candidate.id === alert.id) ===
              index,
        );
        return additions.length
          ? [...stillApplicable, ...additions]
          : stillApplicable;
      });
      lastAlertCheckAtRef.current = currentMinute;
    };

    scanForAlerts();
    const interval = window.setInterval(
      scanForAlerts,
      ALERT_CHECK_INTERVAL_MS,
    );
    const scanWhenVisible = () => {
      if (document.visibilityState === "visible") {
        scanForAlerts();
      }
    };
    window.addEventListener("focus", scanWhenVisible);
    document.addEventListener("visibilitychange", scanWhenVisible);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener("focus", scanWhenVisible);
      document.removeEventListener("visibilitychange", scanWhenVisible);
    };
  }, [selectedDate, timedAlerts]);

  useEffect(() => {
    const context = audioContextRef.current;
    if (
      soundAlertState !== "on" ||
      activeAlertId === null ||
      context === null
    ) {
      return;
    }

    let active = true;
    const play = async () => {
      try {
        await playAlertTone(context);
      } catch {
        if (active) {
          setSoundAlertState("error");
          setError(AUDIO_ALERT_ERROR);
        }
      }
    };
    void play();
    const interval = window.setInterval(
      () => void play(),
      2_500,
    );
    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, [activeAlertId, soundAlertState]);

  const closeChecklist = useCallback(() => {
    setSelectedEventId(null);
    window.requestAnimationFrame(() => checklistTriggerRef.current?.focus({ preventScroll: true }));
  }, []);

  function printChecklist(eventId: string | number) {
    setSelectedEventId(eventId);
    setPendingPrintId(eventId);
  }

  async function enableSoundAlerts(reportFailure = true) {
    if (audioContextRef.current?.state === "running") {
      setSoundAlertState("on");
      return true;
    }
    if (soundActivationInFlightRef.current) {
      return false;
    }
    soundActivationInFlightRef.current = true;
    setSoundAlertState("enabling");
    setError((current) =>
      current === AUDIO_ALERT_ERROR ? "" : current,
    );
    try {
      const context =
        audioContextRef.current?.state === "closed"
          ? new window.AudioContext()
          : (audioContextRef.current ?? new window.AudioContext());
      audioContextRef.current = context;
      await ensureAudioContextRunning(context);
      lastAlertCheckAtRef.current = easternMinuteKey(new Date());
      knownTimedAlertDateRef.current = selectedDateRef.current;
      knownTimedAlertIdsRef.current = new Set(
        timedAlertsRef.current.map((alert) => alert.id),
      );
      setSoundAlertState("on");
      return true;
    } catch {
      if (reportFailure) {
        setSoundAlertState("error");
        setError(AUDIO_ALERT_ERROR);
      } else {
        setSoundAlertState("waiting");
      }
      return false;
    } finally {
      soundActivationInFlightRef.current = false;
    }
  }

  function dismissActiveAlert() {
    if (!activeAlert) {
      return;
    }
    dismissedAlertIdsRef.current.add(activeAlert.id);
    try {
      persistDismissedAlertIds(dismissedAlertIdsRef.current);
    } catch {
      // The alert remains dismissed for this page even if storage is blocked.
    }
    if (activeAlert.kind === "add-on") {
      setAddOnAlertQueue((current) =>
        current.filter((alert) => alert.id !== activeAlert.id),
      );
    } else {
      setAlertQueue((current) =>
        current.filter((alert) => alert.id !== activeAlert.id),
      );
    }
  }

  async function syncDay() {
    const syncDate = selectedDateRef.current;
    setSyncState("syncing");
    setError("");
    try {
      const response = await fetch("/api/kitchen/sync", {
        method: "POST",
        headers: {
          "content-type": "application/json",
        },
        body: JSON.stringify({ date: syncDate }),
      });
      const payload = (await response.json().catch(() => null)) as { error?: string } | null;
      if (!response.ok) {
        throw new Error(payload?.error || "Unable to sync this kitchen day.");
      }
      if (selectedDateRef.current !== syncDate) {
        return;
      }
      await loadDay(syncDate);
      if (selectedDateRef.current !== syncDate) {
        return;
      }
      setSyncState("idle");
    } catch (syncError) {
      if (selectedDateRef.current !== syncDate) {
        return;
      }
      const message =
        syncError instanceof Error
          ? syncError.message
          : "Unable to sync this kitchen day.";
      await loadDay(syncDate);
      if (selectedDateRef.current !== syncDate) {
        return;
      }
      setSyncState("error");
      setError(message);
    }
  }

  async function syncBookings() {
    const syncDate = selectedDateRef.current;
    setBookingSyncState("syncing");
    setBookingSyncMessage("");
    setError("");
    try {
      const response = await fetch("/api/kitchen/bookings/sync", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ date: syncDate }),
      });
      const payload = (await response.json().catch(() => null)) as { error?: string; bookingCount?: number } | null;
      if (!response.ok) {
        throw new Error(payload?.error || "Unable to refresh OnPar bookings.");
      }
      if (selectedDateRef.current !== syncDate) return;
      await loadDay(syncDate);
      if (selectedDateRef.current !== syncDate) return;
      setBookingSyncState("idle");
      const count = payload?.bookingCount ?? 0;
      setBookingSyncMessage(`Booking Sync complete: ${formatCount(count, "VIP booking")}.`);
    } catch (syncError) {
      if (selectedDateRef.current !== syncDate) return;
      await loadDay(syncDate);
      if (selectedDateRef.current !== syncDate) return;
      setBookingSyncState("error");
      setError(syncError instanceof Error ? syncError.message : "Unable to refresh OnPar bookings.");
    }
  }

  async function saveStaffAssignments(checklist: KitchenChecklist) {
    const eventKey = String(checklist.event.eventId);
    if (savingStaffRef.current.has(eventKey) || staffConflicts.includes(eventKey)) return;
    const draft = staffDrafts[eventKey] ?? {
      setup: [],
      foodRunners: [],
      pocs: [],
      preppedBy: "",
      verifiedBy: "",
    };
    const { foodRunnerEdited: _foodRunnerEdited, ...assignments } = draft;
    const expectedUpdatedAt = Object.hasOwn(staffRevisionRef.current, eventKey) ? staffRevisionRef.current[eventKey] : checklist.assignmentUpdatedAt ?? null;
    const submitted = JSON.stringify(draft);
    savingStaffRef.current.add(eventKey);
    setBwaSaveStates((current) => ({ ...current, [eventKey]: "saving" }));

    try {
      const response = await fetch(`/api/kitchen/events/${encodeURIComponent(eventKey)}/manual`, {
        method: "PATCH",
        headers: {
          "content-type": "application/json",
        },
        body: JSON.stringify({ ...assignments, expectedUpdatedAt }),
      });
      const payload = (await response.json().catch(() => null)) as { error?: string; updatedAt?: string | null } | null;
      if (!response.ok) {
        if (response.status === 409) setStaffConflicts((current) => [...new Set([...current, eventKey])]);
        throw new Error(payload?.error || "Unable to save staff assignments.");
      }
      staffRevisionRef.current[eventKey] = payload?.updatedAt ?? null;
      setDay((current) =>
        current
          ? {
              ...current,
              events: current.events.map((eventChecklist) =>
                sameEventId(eventChecklist.event.eventId, checklist.event.eventId)
                  ? {
                      ...eventChecklist,
                      foodRunnerOrBwa: assignments.foodRunners.join(", "),
                      setup: assignments.setup,
                      foodRunners: assignments.foodRunners,
                      pocs: assignments.pocs,
                      preppedBy: assignments.preppedBy,
                      verifiedBy: assignments.verifiedBy,
                      assignmentUpdatedAt: payload?.updatedAt ?? null,
                    }
                  : eventChecklist,
              ),
            }
          : current,
      );
      const unchanged = JSON.stringify(staffDraftsRef.current[eventKey]) === submitted;
      if (unchanged) dirtyStaffRef.current.delete(eventKey);
      setBwaSaveStates((current) => ({ ...current, [eventKey]: unchanged ? "saved" : "idle" }));
    } catch (saveError) {
      setBwaSaveStates((current) => ({ ...current, [eventKey]: "error" }));
      setError(saveError instanceof Error ? saveError.message : "Staff save was not confirmed. Reload the latest assignments before retrying.");
    } finally {
      savingStaffRef.current.delete(eventKey);
    }
  }

  function updateStaffDraft(checklist: KitchenChecklist, value: StaffAssignmentDraft) {
    const key = String(checklist.event.eventId);
    if (!dirtyStaffRef.current.has(key)) staffRevisionRef.current[key] = checklist.assignmentUpdatedAt ?? null;
    dirtyStaffRef.current.add(key);
    staffDraftsRef.current = { ...staffDraftsRef.current, [key]: value };
    setStaffDrafts(staffDraftsRef.current);
    setBwaSaveStates((current) => ({ ...current, [key]: "idle" }));
  }

  async function reloadStaffConflicts() {
    if (!window.confirm("Discard the conflicting staff-assignment drafts and reload the latest saved assignments?")) return;
    for (const key of staffConflicts) dirtyStaffRef.current.delete(key);
    if (await loadDay(selectedDate)) setStaffConflicts([]);
  }

  async function saveItemReadiness(
    checklist: KitchenChecklist,
    itemKey: string,
    ready: boolean,
  ) {
    const eventId = String(checklist.event.eventId);
    const requestKey = readinessRequestKey(eventId, itemKey);
    const wasReady = (checklist.completedItemKeys ?? []).includes(itemKey);
    const updateLocalState = (nextReady: boolean) => {
      setDay((current) =>
        current
          ? {
              ...current,
              events: current.events.map((eventChecklist) => {
                if (!sameEventId(eventChecklist.event.eventId, eventId)) {
                  return eventChecklist;
                }
                const completed = new Set(
                  eventChecklist.completedItemKeys ?? [],
                );
                if (nextReady) {
                  completed.add(itemKey);
                } else {
                  completed.delete(itemKey);
                }
                return {
                  ...eventChecklist,
                  completedItemKeys: [...completed].sort(),
                };
              }),
            }
          : current,
      );
    };

    updateLocalState(ready);
    setReadinessPending((current) => new Set(current).add(requestKey));
    try {
      const response = await fetch(
        `/api/kitchen/events/${encodeURIComponent(eventId)}/items/${encodeURIComponent(itemKey)}`,
        {
          method: "PATCH",
          headers: {
            "content-type": "application/json",
          },
          body: JSON.stringify({ ready }),
        },
      );
      const payload = (await response.json().catch(() => null)) as {
        error?: string;
      } | null;
      if (!response.ok) {
        throw new Error(
          payload?.error || "Unable to save item readiness.",
        );
      }
      setSignOffFailure(current => current?.key === requestKey ? null : current);
    } catch {
      updateLocalState(wasReady);
      setSignOffFailure({ key: requestKey, message: `Could not save the Ready checkbox for ${checklist.event.name}. Try again.` });
    } finally {
      setReadinessPending((current) => {
        const next = new Set(current);
        next.delete(requestKey);
        return next;
      });
    }
  }

  async function saveItemCompletion(
    checklist: KitchenChecklist,
    itemKey: string,
    completed: boolean,
  ) {
    const eventId = String(checklist.event.eventId);
    const requestKey = readinessRequestKey(eventId, itemKey);
    const wasCompleted = (
      checklist.finalCompletedItemKeys ?? []
    ).includes(itemKey);
    const updateLocalState = (nextCompleted: boolean) => {
      setDay((current) =>
        current
          ? {
              ...current,
              events: current.events.map((eventChecklist) => {
                if (!sameEventId(eventChecklist.event.eventId, eventId)) {
                  return eventChecklist;
                }
                const finalCompleted = new Set(
                  eventChecklist.finalCompletedItemKeys ?? [],
                );
                if (nextCompleted) {
                  finalCompleted.add(itemKey);
                } else {
                  finalCompleted.delete(itemKey);
                }
                return {
                  ...eventChecklist,
                  finalCompletedItemKeys: [...finalCompleted].sort(),
                };
              }),
            }
          : current,
      );
    };

    updateLocalState(completed);
    setCompletionPending((current) =>
      new Set(current).add(requestKey),
    );
    try {
      const response = await fetch(
        `/api/kitchen/events/${encodeURIComponent(eventId)}/items/${encodeURIComponent(itemKey)}`,
        {
          method: "PATCH",
          headers: {
            "content-type": "application/json",
          },
          body: JSON.stringify({ completed }),
        },
      );
      const payload = (await response.json().catch(() => null)) as {
        error?: string;
      } | null;
      if (!response.ok) {
        throw new Error(
          payload?.error || "Unable to save item completion.",
        );
      }
      setSignOffFailure(current => current?.key === requestKey ? null : current);
    } catch {
      updateLocalState(wasCompleted);
      setSignOffFailure({ key: requestKey, message: `Could not save the Verified checkbox for ${checklist.event.name}. Try again.` });
    } finally {
      setCompletionPending((current) => {
        const next = new Set(current);
        next.delete(requestKey);
        return next;
      });
    }
  }

  async function saveItemPrepped(
    checklist: KitchenChecklist,
    itemKey: string,
    prepped: boolean,
    employeeName: string,
  ) {
    if (prepped && !employeeName) {
      setError(
        `Select the employee responsible for prep before marking ${checklist.event.name} items Prepped.`,
      );
      return;
    }
    const eventId = String(checklist.event.eventId);
    const requestKey = readinessRequestKey(eventId, itemKey);
    const wasPrepped = (checklist.preppedItemKeys ?? []).includes(itemKey);
    const previousDetail = checklist.preppedItemDetails?.[itemKey];
    const updateLocalState = (
      nextPrepped: boolean,
      detail?: { employeeName: string | null; preppedAt: string | null },
    ) => {
      setDay((current) =>
        current
          ? {
              ...current,
              events: current.events.map((eventChecklist) => {
                if (!sameEventId(eventChecklist.event.eventId, eventId)) {
                  return eventChecklist;
                }
                const preppedKeys = new Set(
                  eventChecklist.preppedItemKeys ?? [],
                );
                const preppedItemDetails = {
                  ...(eventChecklist.preppedItemDetails ?? {}),
                };
                if (nextPrepped) preppedKeys.add(itemKey);
                else preppedKeys.delete(itemKey);
                if (nextPrepped && detail) {
                  preppedItemDetails[itemKey] = detail;
                } else if (!nextPrepped) {
                  delete preppedItemDetails[itemKey];
                }
                return {
                  ...eventChecklist,
                  preppedItemKeys: [...preppedKeys].sort(),
                  preppedItemDetails,
                };
              }),
            }
          : current,
      );
    };

    updateLocalState(
      prepped,
      prepped ? { employeeName, preppedAt: null } : undefined,
    );
    setPreppedPending((current) => new Set(current).add(requestKey));
    try {
      const response = await fetch(
        `/api/kitchen/events/${encodeURIComponent(eventId)}/items/${encodeURIComponent(itemKey)}`,
        {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            prepped,
            ...(prepped ? { preppedBy: employeeName } : {}),
          }),
        },
      );
      const payload = (await response.json().catch(() => null)) as {
        error?: string;
        employeeName?: string | null;
        preppedAt?: string | null;
      } | null;
      if (!response.ok) {
        throw new Error(payload?.error || "Unable to save item preparation.");
      }
      updateLocalState(
        prepped,
        prepped
          ? {
              employeeName: payload?.employeeName ?? employeeName,
              preppedAt: payload?.preppedAt ?? null,
            }
          : undefined,
      );
      setSignOffFailure(current => current?.key === requestKey ? null : current);
    } catch {
      updateLocalState(wasPrepped, previousDetail);
      setSignOffFailure({ key: requestKey, message: `Could not save the Prepped checkbox for ${checklist.event.name}. Try again.` });
    } finally {
      setPreppedPending((current) => {
        const next = new Set(current);
        next.delete(requestKey);
        return next;
      });
    }
  }

  function changeDashboardZoom(direction: -1 | 1) {
    setDashboardZoom((current) => {
      const next = nextKitchenZoom(current, direction);
      persistKitchenZoom(next);
      return next;
    });
  }

  function resetDashboardZoom() {
    setDashboardZoom(100);
    persistKitchenZoom(100);
  }

  function beforeNavigate() {
    if (savingStaffRef.current.size || readinessPending.size || completionPending.size || preppedPending.size) {
      window.alert("Kitchen changes are still saving. Please wait before leaving.");
      return false;
    }
    return !dirtyStaffRef.current.size || window.confirm("Leave the kitchen without saving your staff changes?");
  }

  const hasBlockingOverlay =
    selectedChecklist !== null ||
    descriptionItem !== null ||
    activeAlert !== null;
  const tripleseatReconnectRequired = [day?.syncError, error].some(
    (message) => message?.includes("Reconnect Tripleseat"),
  );

  return (
    <PortalFrame
      className={`kitchen-dashboard-shell${selectedChecklist ? " kitchen-dashboard-shell-focus" : ""}`}
    >
      <EventSelectionBridge event={focusedEvent ? eventSelection(focusedEvent) : null} />
      <PortalHeader
        actions={
          <>
            <div
              aria-label="Dashboard zoom"
              className="kitchen-zoom-controls"
              role="group"
            >
              <button
                aria-label="Zoom out"
                className="kitchen-zoom-button"
                disabled={dashboardZoom === KITCHEN_ZOOM_MIN}
                onClick={() => changeDashboardZoom(-1)}
                type="button"
              >
                −
              </button>
              <button
                aria-label={`Reset dashboard zoom from ${dashboardZoom}% to 100%`}
                className="kitchen-zoom-value"
                disabled={dashboardZoom === 100}
                onClick={resetDashboardZoom}
                type="button"
              >
                {dashboardZoom}%
              </button>
              <button
                aria-label="Zoom in"
                className="kitchen-zoom-button"
                disabled={dashboardZoom === KITCHEN_ZOOM_MAX}
                onClick={() => changeDashboardZoom(1)}
                type="button"
              >
                +
              </button>
            </div>
            <button
              className="portal-header-button kitchen-sound-button"
              disabled={
                soundAlertState === "on" ||
                soundAlertState === "enabling"
              }
              onClick={() => void enableSoundAlerts(true)}
              type="button"
            >
              {soundAlertButtonLabel(soundAlertState)}
            </button>
          </>
        }
        allowFullscreen
        navigation={false}
        beforeNavigate={beforeNavigate}
        blocked={hasBlockingOverlay}
        sectionSubtitle="Prep dashboard"
        sectionTitle="Event Kitchen"
      />

      <main
        aria-hidden={hasBlockingOverlay ? true : undefined}
        className="kitchen-dashboard-main"
        inert={hasBlockingOverlay ? true : undefined}
        style={
          {
            "--kitchen-dashboard-zoom": dashboardZoom / 100,
            "--kitchen-dashboard-zoom-height": `calc(${10000 / dashboardZoom}dvh - ${8200 / dashboardZoom}px)`,
            "--kitchen-dashboard-zoom-width": `${10000 / dashboardZoom}%`,
          } as CSSProperties
        }
      >
        <section className="kitchen-dashboard-intro">
          <div>
            <span className="kitchen-eyebrow">Daily production view</span>
            <h1>{dateLabel(selectedDate)}</h1>
            <p>Event kitchen prep requirements. VIP food is sent to KDS after check-in.</p>
          </div>
          <div className="kitchen-day-summary" aria-live="polite">
            <span className="kitchen-summary-chip">{formatCount(sortedEvents.length, "event")}</span>
            <span className="kitchen-summary-chip">{formatCount(warningCount, "warning")}</span>
            {reviewCount ? (
              <span className="kitchen-summary-chip kitchen-summary-chip-review">
                {formatCount(reviewCount, "Needs Review event", "Needs Review events")}
              </span>
            ) : null}
          </div>
        </section>

        <section className="kitchen-day-toolbar" aria-label="Kitchen day controls">
          <div className="kitchen-date-controls">
            <button
              aria-label="Previous day"
              className="kitchen-icon-button"
              onClick={() => selectKitchenDate(shiftDate(selectedDate, -1))}
              type="button"
            >
              ←
            </button>
            <label className="kitchen-visually-hidden" htmlFor="kitchen-date">
              Selected kitchen date
            </label>
            <input
              className="kitchen-date-input"
              id="kitchen-date"
              onChange={(event) => {
                if (event.target.value) {
                  selectKitchenDate(event.target.value);
                }
              }}
              type="date"
              value={selectedDate}
            />
            <button
              aria-label="Next day"
              className="kitchen-icon-button"
              onClick={() => selectKitchenDate(shiftDate(selectedDate, 1))}
              type="button"
            >
              →
            </button>
            <button className="kitchen-secondary-button kitchen-today-button" onClick={() => selectKitchenDate(easternToday())} type="button">
              Today
            </button>
          </div>

          <div className="kitchen-sync-controls">
            <div className="kitchen-sync-copy" aria-live="polite">
              <strong>Last synced: {formatTimestamp(day?.lastSyncedAt ?? null)}</strong>
              <span className="kitchen-source-note">{sourceModeLabel(day?.sourceMode ?? "")}</span>
              {day?.vipBookingSync ? <span className="kitchen-source-note" role="status">
                On Par Bookings: {day.vipBookingSync.status === "success" ? `${day.vipBookingSync.reservationCount ?? 0} active reservation${day.vipBookingSync.reservationCount === 1 ? "" : "s"}` : day.vipBookingSync.status === "error" ? "source unavailable — saved bookings shown" : "not configured"} · Last successful refresh: {formatTimestamp(day.vipBookingSync.lastSuccessfulRefreshAt)}
              </span> : null}
              {bookingSyncMessage ? <span className="kitchen-source-note" role="status">{bookingSyncMessage}</span> : null}
            </div>
            <button
              className="kitchen-primary-button"
              disabled={syncState === "syncing" || bookingSyncState === "syncing"}
              onClick={() => void syncDay()}
              type="button"
            >
              {syncState === "syncing" ? "Syncing…" : "Sync now"}
            </button>
            <button
              className="kitchen-secondary-button"
              disabled={syncState === "syncing" || bookingSyncState === "syncing"}
              onClick={() => void syncBookings()}
              type="button"
            >
              {bookingSyncState === "syncing" ? "Syncing bookings…" : "Booking Sync"}
            </button>
          </div>
        </section>

        {day?.missingEnvironmentVariables.length ? (
          <section className="kitchen-alert" role="status">
            <span className="kitchen-alert-icon" aria-hidden="true">
              !
            </span>
            <div>
              <strong>Live kitchen data is not fully configured</strong>
              <p>
                Missing environment variables: {day.missingEnvironmentVariables.join(", ")}.
                Local mock mode remains available; database-backed mock sync is blocked to protect real event data.
              </p>
            </div>
          </section>
        ) : null}

        {day?.syncError ? (
          <section className="kitchen-alert" role="alert">
            <span className="kitchen-alert-icon" aria-hidden="true">
              !
            </span>
            <div>
              <strong>Latest Tripleseat sync failed</strong>
              <p>{day.syncError} Stored checklists are marked Needs Review until a successful sync.</p>
            </div>
          </section>
        ) : null}

        {!liveRefreshHealthy ? (
          <section className="kitchen-alert" role="alert">
            <span className="kitchen-alert-icon" aria-hidden="true">
              !
            </span>
            <div>
              <strong>Live add-on updates are temporarily paused</strong>
              <p>
                The dashboard is retrying automatically. Last successful
                refresh: {formatTimestamp(lastLiveRefreshAt)}.
              </p>
            </div>
          </section>
        ) : null}

        {error ? (
          <section className="kitchen-alert" role="alert">
            <span className="kitchen-alert-icon" aria-hidden="true">
              !
            </span>
            <div>
              <strong>{bookingSyncState === "error" ? "Booking Sync failed" : syncState === "error" ? "Sync failed" : "Kitchen data unavailable"}</strong>
              <p>{error}</p>
            </div>
          </section>
        ) : null}

        {tripleseatReconnectRequired ? (
          <section className="kitchen-reconnect-panel" aria-label="Tripleseat reconnection required">
            <div>
              <strong>Tripleseat authorization expired</strong>
              <span>Ask an administrator to reconnect Tripleseat, then use Sync now again for the selected date.</span>
            </div>
          </section>
        ) : null}

        {loadState === "loading" ? (
          <StateCard icon="…" title="Loading kitchen events" message="Building the selected day’s prep checklists." />
        ) : null}

        {loadState === "error" ? (
          <StateCard
            action={<button className="kitchen-primary-button" onClick={() => void loadDay(selectedDate)} type="button">Try again</button>}
            icon="!"
            message="The day could not be loaded. Try again or choose another date."
            title="Kitchen data unavailable"
          />
        ) : null}

        {loadState === "ready" && sortedEvents.length === 0 ? (
          <StateCard
            icon="✓"
            message={
              day?.archivedEventCount
                ? "All scheduled kitchen events for this date have ended and were archived."
                : "No event kitchen checklists are scheduled for this date."
            }
            title={
              day?.archivedEventCount
                ? "Events archived"
                : "No kitchen events"
            }
          />
        ) : null}

        {loadState === "ready" && eventContext.preferredEventId ? <section className="kitchen-event-focus-banner" role="status">
          <span>{focusedEvent
            ? operationsView === "events" ? `Selected ${focusedEvent.event.name}. All parties for this date are listed below.` : `Showing ${focusedEvent.event.name}`
            : "The selected event is not available on this kitchen date. No other party was substituted."}</span>
          <button className="kitchen-secondary-button" onClick={eventContext.clearEvent} type="button">{operationsView === "events" ? "Clear event selection" : "Show all events"}</button>
        </section> : null}
        {retainedStaffDraftCount > 0 ? <p className="kitchen-event-focus-banner" role="status">{retainedStaffDraftCount} unsaved staff-assignment draft(s) are retained for events not shown on this date. Return to the original event to review and save. They have not been sent and will be lost if this page is closed.</p> : null}
        {staffConflicts.length > 0 ? <section className="kitchen-event-focus-banner" role="alert"><span>Staff assignments changed on another tablet. Your drafts were kept and are blocked from overwriting the newer record.</span><button className="kitchen-secondary-button" onClick={() => void reloadStaffConflicts()} type="button">Reload latest staff assignments</button></section> : null}
        {loadState === "ready" && sortedEvents.length ? <div className="kitchen-view-switch" aria-label="Kitchen work view">
          {([ ["events", "Event sheets"], ["production", "Production totals"], ["expo", "Expo / Food Runner"] ] as const).map(([view, label]) => <button aria-pressed={operationsView === view} className={operationsView === view ? "is-active" : ""} key={view} onClick={() => setOperationsView(view)} type="button">{label}</button>)}
        </div> : null}
        {loadState === "ready" && operationsView === "production" ? <KitchenProductionPanel events={visibleKitchenEvents} /> : null}
        {loadState === "ready" && operationsView === "expo" ? <KitchenExpoPanel events={visibleKitchenEvents} /> : null}
        {loadState === "ready" && sortedEvents.length > 0 && operationsView === "events" ? (
          <div className="kitchen-party-controls" aria-label="Party sheet controls">
            <p>Open a party for its prep sheet, kitchen tickets and team. Select the event heading to return to this list.</p>
          </div>
        ) : null}
        {loadState === "ready" && sortedEvents.length && operationsView === "events" ? (
          <section
            className="kitchen-event-grid kitchen-event-checklist-grid kitchen-event-accordion-list"
            aria-label="Event kitchen checklists"
          >
            {visibleKitchenEvents.map((checklist) => {
              const eventKey = String(checklist.event.eventId);
              return (
                <KitchenEventAccordion
                  checklist={checklist}
                  key={eventKey}
                  onOpen={(trigger) => {
                    checklistTriggerRef.current = trigger;
                    setSelectedEventId(checklist.event.eventId);
                  }}
                >
                  <KitchenChecklistSheet
                    staffDraft={
                      staffDrafts[eventKey] ?? {
                        setup: [],
                        foodRunners: [],
                        pocs: [],
                        preppedBy: "",
                        verifiedBy: "",
                      }
                    }
                    bwaOptions={day?.bwaOptions ?? []}
                    bwaSaveState={staffConflicts.includes(eventKey) ? "conflict" : bwaSaveStates[eventKey] ?? "idle"}
                    checklist={checklist}
                    completionPending={completionPending}
                    hideEventIdentity
                    inline
                    onStaffChange={(value) => {
                      updateStaffDraft(checklist, value);
                    }}
                    onOpenDescription={setDescriptionItem}
                    onOpenSheet={() => setSelectedEventId(checklist.event.eventId)}
                    onPrint={() => printChecklist(checklist.event.eventId)}
                    onCompletedChange={(itemKey, completed) =>
                      void saveItemCompletion(
                        checklist,
                        itemKey,
                        completed,
                      )
                    }
                    onReadyChange={(itemKey, ready) =>
                      void saveItemReadiness(checklist, itemKey, ready)
                    }
                    onPreppedChange={(itemKey, prepped, employeeName) =>
                      void saveItemPrepped(
                        checklist,
                        itemKey,
                        prepped,
                        employeeName,
                      )
                    }
                    preppedPending={preppedPending}
                    onSaveStaff={() => void saveStaffAssignments(checklist)}
                    readinessPending={readinessPending}
                  />
                </KitchenEventAccordion>
              );
            })}
          </section>
        ) : null}
        {loadState === "ready" && sortedEvents.length ? <FoodDeliveryPanel
          events={visibleKitchenEvents}
          items={(day?.foodDelivery ?? []).filter((item) => visibleKitchenEvents.some((event) => String(event.event.eventId) === item.eventId))}
          error={day?.foodDeliveryError}
        /> : null}
      </main>

      {selectedChecklist && !activeAlert ? (
        <ChecklistPanel
          beforeNavigate={beforeNavigate}
          eventList={{ events: sortedEvents, select: setSelectedEventId }}
          staffDraft={
            staffDrafts[String(selectedChecklist.event.eventId)] ?? {
              setup: [],
              foodRunners: [],
              pocs: [],
              preppedBy: "",
              verifiedBy: "",
            }
          }
          bwaOptions={day?.bwaOptions ?? []}
          bwaSaveState={staffConflicts.includes(String(selectedChecklist.event.eventId)) ? "conflict" : bwaSaveStates[String(selectedChecklist.event.eventId)] ?? "idle"}
          checklist={selectedChecklist}
          day={day}
          refreshHealthy={liveRefreshHealthy}
          error={signOffFailure?.key.startsWith(`${selectedChecklist.event.eventId}::`) ? signOffFailure.message : undefined}
          onReloadStaff={reloadStaffConflicts}
          completionPending={completionPending}
          onStaffChange={(value) => {
            updateStaffDraft(selectedChecklist, value);
          }}
          onClose={closeChecklist}
          onCompletedChange={(itemKey, completed) =>
            void saveItemCompletion(
              selectedChecklist,
              itemKey,
              completed,
            )
          }
          onOpenDescription={setDescriptionItem}
          onPrint={() => printChecklist(selectedChecklist.event.eventId)}
          onReadyChange={(itemKey, ready) =>
            void saveItemReadiness(selectedChecklist, itemKey, ready)
          }
          onPreppedChange={(itemKey, prepped, employeeName) =>
            void saveItemPrepped(
              selectedChecklist,
              itemKey,
              prepped,
              employeeName,
            )
          }
          preppedPending={preppedPending}
          onSaveStaff={() => void saveStaffAssignments(selectedChecklist)}
          readinessPending={readinessPending}
        />
      ) : null}

      {descriptionItem && !activeAlert ? (
        <FoodDescriptionDialog
          item={descriptionItem}
          onClose={() => setDescriptionItem(null)}
        />
      ) : null}

      {activeAlert ? (
        <KitchenAlertDialog
          alert={activeAlert}
          onEnableSound={() => void enableSoundAlerts(true)}
          onDismiss={dismissActiveAlert}
          soundAlertState={soundAlertState}
        />
      ) : null}
    </PortalFrame>
  );
}

function StateCard({
  action,
  icon,
  message,
  title,
}: {
  action?: React.ReactNode;
  icon: string;
  message: string;
  title: string;
}) {
  return (
    <section className="kitchen-state-card" aria-live="polite">
      <div>
        <span className="kitchen-state-icon" aria-hidden="true">
          {icon}
        </span>
        <h2>{title}</h2>
        <p>{message}</p>
        {action}
      </div>
    </section>
  );
}

function KitchenMenu({ event, beforeNavigate }: {
  event: KitchenChecklist["event"];
  beforeNavigate?: () => boolean;
}) {
  const [open, setOpen] = useState(false);
  const container = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    function dismiss(event: Event) {
      if (!container.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("focusin", dismiss);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("focusin", dismiss);
    };
  }, [open]);

  return <div className={sheet.menu} ref={container} onKeyDown={(key) => {
    if (open && key.key === "Escape") {
      key.stopPropagation();
      setOpen(false);
      trigger.current?.focus();
    }
  }}>
    <button ref={trigger} type="button" aria-expanded={open} aria-controls={open ? "kitchen-menu" : undefined}
      onClick={() => setOpen(!open)}>
      <Menu size={17} aria-hidden />Menu
    </button>
    {open && <div id="kitchen-menu" className={sheet.menuPanel}>
      <PortalNavigation mobile beforeNavigate={beforeNavigate} onCurrentTab={() => setOpen(false)}
        eventScope={{ eventId: String(event.eventId), date: event.localDate }} />
    </div>}
  </div>;
}

export function ChecklistPanel({
  beforeNavigate,
  day,
  eventList,
  error,
  refreshHealthy = true,
  onReloadStaff,
  staffDraft,
  bwaOptions,
  bwaSaveState,
  checklist,
  completionPending,
  onStaffChange,
  onClose,
  onCompletedChange,
  onOpenDescription,
  onPrint,
  onPreppedChange,
  onReadyChange,
  onSaveStaff,
  readinessPending,
  preppedPending,
}: {
  day?: Pick<KitchenDayResponse, "lastSyncedAt" | "syncError" | "foodDelivery" | "foodDeliveryError" | "vipBookingSync"> | null;
  beforeNavigate?: () => boolean;
  eventList?: { events: readonly KitchenSheetChecklist[]; select: (id: string | number) => void };
  error?: string;
  refreshHealthy?: boolean;
  onReloadStaff?: () => void;
  staffDraft: StaffAssignmentDraft;
  bwaOptions: readonly string[];
  bwaSaveState: BwaSaveState;
  checklist: KitchenSheetChecklist;
  completionPending?: ReadonlySet<string>;
  onStaffChange: (value: StaffAssignmentDraft) => void;
  onClose: () => void;
  onCompletedChange?: (itemKey: string, completed: boolean) => void;
  onOpenDescription: (item: FoodDescriptionItem) => void;
  onPrint: () => void;
  onPreppedChange?: (
    itemKey: string,
    prepped: boolean,
    employeeName: string,
  ) => void;
  onReadyChange: (itemKey: string, ready: boolean) => void;
  onSaveStaff: () => void;
  readinessPending: ReadonlySet<string>;
  preppedPending?: ReadonlySet<string>;
}) {
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const [fitSheet, setFitSheet] = useState(true);
  const [focus, setFocus] = useState(false);
  const [preview, setPreview] = useState(false);
  const [listHidden, setListHidden] = useState(false);
  const showEventsRef = useRef<HTMLButtonElement>(null);
  const [view, setView] = useState<"prep" | "tickets" | "team">("prep");
  const { event } = checklist;
  const setup = servingChafingSetup(checklist);
  const dishes = setup ? setup.chafingDishes : checklist.chafingDishes.total;
  const activeView = focus ? "prep" : view;
  const isVip = event.vipBooking || String(event.eventId).startsWith("vip-");
  const syncTime = isVip ? day?.vipBookingSync?.lastSuccessfulRefreshAt : day?.lastSyncedAt;
  const syncError = isVip ? day?.vipBookingSync?.error : day?.syncError;
  const printButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => closeButtonRef.current?.focus());
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !document.querySelector(".kitchen-modal-backdrop")) {
        onClose();
      }
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [onClose]);

  return (
    <section
      aria-labelledby="kitchen-focus-view-title"
      aria-modal="true"
      className={`kitchen-checklist-wrap ${sheet.workspace}`}
      data-focus={focus}
      data-sidebar={Boolean(eventList && !preview && !listHidden)}
      data-preview={preview}
      id="kitchen-selected-checklist"
      role="dialog"
    >
      <div className={sheet.top}>
      {!focus && <div className={sheet.brand}>
        <Image src="/brand/on-par-logo-white-transparent.png" alt="On Par Entertainment" width={78} height={42} />
        <span>Event Host</span><span aria-hidden>›</span><strong>Kitchen</strong>
      </div>}
      <div className="kitchen-checklist-toolbar">
        <h2>
          <button
            aria-expanded="true"
            aria-label={`Collapse ${checklist.event.name} kitchen sheet`}
            className="kitchen-event-collapse-toggle"
            onClick={onClose}
            ref={closeButtonRef}
            type="button"
          >
            <span className="kitchen-event-collapse-identity">
              <strong aria-live="polite" id="kitchen-focus-view-title">{event.name}</strong>
              <span className={sheet.facts}>
                <span><CalendarDays size={15} />{dateLabel(event.localDate)}</span>
                <span><Clock3 size={15} />{formatTime(checklist.timing.startTime ?? event.startTime)}{event.endTime ? `–${formatTime(event.endTime)}` : ""} · {event.room || "Area not listed"}</span>
                <span><Users size={15} />{formatCount(event.guestCount, "guest")}</span>
                <span><CookingPot size={15} />{dishes === null ? "Chafing dishes: review" : formatCount(dishes, "chafing dish", "chafing dishes")}</span>
              </span>
            </span>
            <span className="kitchen-event-collapse-action">Collapse <span aria-hidden="true">⌃</span></span>
          </button>
        </h2>
        <div className="kitchen-checklist-toolbar-actions">
          {preview ? <>
            <button type="button" onClick={() => { setPreview(false); requestAnimationFrame(() => printButton.current?.focus()); }}>Back to kitchen</button>
            <button type="button" className={sheet.action} onClick={onPrint}><Printer size={16} />Print this event</button>
          </> : <>
          {eventList && listHidden && <button type="button" ref={showEventsRef} onClick={() => {
            setListHidden(false);
            requestAnimationFrame(() => document.querySelector<HTMLButtonElement>("#kitchen-day-events [aria-current]")?.focus({ preventScroll: true }));
          }}>
            <PanelLeftOpen size={17} aria-hidden />Show events ({eventList.events.length})
          </button>}
          {activeView === "prep" &&
          <button
            aria-pressed={fitSheet}
            className="kitchen-secondary-button kitchen-fit-toggle"
            onClick={() => setFitSheet((current) => !current)}
            type="button"
          >
            {fitSheet ? "Fit entire sheet ✓" : "Fit entire sheet"}
          </button>}
          <button ref={printButton} aria-label="Print this event · Preview" onClick={() => setPreview(true)} type="button">
            <Printer size={16} />Print preview
          </button>
          <button className={sheet.action} aria-pressed={focus} onClick={() => setFocus(!focus)} type="button">
            {focus ? <><Minimize2 size={16} />Exit kitchen mode</> : <><Maximize2 size={16} />Kitchen mode</>}
          </button>
          </>}
          <KitchenMenu event={event} beforeNavigate={beforeNavigate} />
        </div>
      </div>
      {error && <p className={sheet.issue} role="alert">{error}</p>}
      {!refreshHealthy && <p className={sheet.issue} role="alert">Live updates paused. This sheet may be out of date. Retrying…</p>}
      {syncError && <p className={sheet.issue} role="alert">Latest sync failed. Verify the saved sheet before prep.</p>}
      </div>

      {eventList && !listHidden && !preview && <KitchenDaySidebar
        events={eventList.events}
        selectedId={event.eventId}
        onHide={() => {
          setListHidden(true);
          requestAnimationFrame(() => showEventsRef.current?.focus());
        }}
        onChoose={id => {
          setView("prep");
          eventList.select(id);
        }}
      />}
      <KitchenSheetViewport key={String(event.eventId)} fit={!preview && activeView === "prep" && fitSheet}>
      <KitchenChecklistSheet
        workspace={{
          activeView, focus, onReloadStaff,
          navigation: <>
            <div className={sheet.nav}>
              <nav aria-label="Event kitchen">
                <button type="button" aria-pressed={view === "prep"} onClick={() => setView("prep")}><ListChecks size={16} />Prep sheet</button>
                <button type="button" aria-pressed={view === "tickets"} onClick={() => setView("tickets")}><Monitor size={16} />KDS tickets</button>
                <button type="button" aria-pressed={view === "team"} onClick={() => setView("team")}><Users size={16} />Team</button>
              </nav>
              <details>
                <summary><History size={15} />Sync details <ChevronDown size={14} /></summary>
                <div>{isVip ? "On Par Bookings" : "Tripleseat"} · Last sync: {formatTimestamp(syncTime ?? null)}
                  {event.sourceUpdatedAt && <span>Source updated: {formatTimestamp(event.sourceUpdatedAt)}</span>}
                  <span>Rule version: {checklist.ruleVersion}</span>
                </div>
              </details>
            </div>
          </>,
          tickets: <KitchenTickets eventId={String(event.eventId)} items={day?.foodDelivery} error={day?.foodDeliveryError} />,
        }}
        staffDraft={staffDraft}
        bwaOptions={bwaOptions}
        bwaSaveState={bwaSaveState}
        checklist={checklist}
        fitToScreen={fitSheet}
        completionPending={completionPending}
        onStaffChange={onStaffChange}
        onCompletedChange={onCompletedChange}
        onOpenDescription={onOpenDescription}
        onPreppedChange={onPreppedChange}
        onReadyChange={onReadyChange}
        onSaveStaff={onSaveStaff}
        readinessPending={readinessPending}
        preppedPending={preppedPending}
      />
      </KitchenSheetViewport>
    </section>
  );
}

function eventTimeRange({ event, timing }: KitchenChecklist) {
  const start = formatTime(timing.startTime ?? event.startTime);
  return event.endTime ? `${start}–${formatTime(event.endTime)}` : start;
}

function KitchenDaySidebar({ events, selectedId, onChoose, onHide }: {
  events: readonly KitchenSheetChecklist[];
  selectedId: string | number;
  onChoose: (id: string | number) => void;
  onHide: () => void;
}) {
  const current = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLElement>(null);
  const selectedIndex = events.findIndex(item => sameEventId(selectedId, item.event.eventId));
  useEffect(() => {
    if (!list.current) return;
    // Keep the active party visible when the list moves above the sheet on narrow screens.
    const observer = new ResizeObserver(() => current.current?.scrollIntoView({ block: "nearest", inline: "nearest" }));
    observer.observe(list.current);
    return () => observer.disconnect();
  }, [selectedId, selectedIndex]);

  return <aside className={sheet.sidebar} aria-label="Day’s events">
    <div className={sheet.listHeader}>
      <h3>Day’s events <span>{events.length}</span></h3>
      <button type="button" onClick={onHide} aria-label="Hide event list"><PanelLeftClose size={20} aria-hidden /></button>
    </div>
    <nav ref={list} id="kitchen-day-events" aria-label="Choose a kitchen event">
      {events.map((item, index) => {
        const { event } = item;
        const selected = index === selectedIndex;
        const { ready, total } = kitchenProgress(item);
        const deadline = kitchenReadyByLabel(item);
        return <button type="button" key={event.eventId} className={sheet.eventCard}
          ref={selected ? current : null} aria-current={selected || undefined}
          onClick={() => onChoose(event.eventId)}>
          <span className={sheet.eventTime}>{eventTimeRange(item)}<ChevronRight size={16} aria-hidden /></span>
          <strong>{event.name}</strong>
          <span>{event.room || "Area not listed"} · {formatCount(event.guestCount, "guest")}</span>
          <span className={sheet.eventCounts}>
            <span>{deadline === "Needs review" ? "Time needs review" : `By ${deadline}`}</span>
            <b>{total ? `${ready === total ? "✓ " : ""}${ready}/${total} ready` : "No prep items"}</b>
          </span>
          {total > 0 && <progress aria-hidden="true" value={ready} max={total} />}
        </button>;
      })}
    </nav>
  </aside>;
}

export function KitchenEventAccordion({
  checklist,
  children,
  onOpen,
}: {
  checklist: KitchenSheetChecklist;
  children?: ReactNode;
  onOpen?: (trigger: HTMLElement) => void;
}) {
  const progress = kitchenProgress(checklist);
  const eventTime = eventTimeRange(checklist);

  return (
    <details
      className="kitchen-event-accordion"
      data-kitchen-event-accordion={String(checklist.event.eventId)}
    >
      <summary
        aria-haspopup={onOpen ? "dialog" : undefined}
        className="kitchen-event-accordion-summary"
        onClick={onOpen ? (event) => {
          event.preventDefault();
          onOpen(event.currentTarget);
        } : undefined}
      >
        <span className="kitchen-event-accordion-identity">
          <strong>{checklist.event.name}</strong>
          <span className="kitchen-event-area">Area reserved: {checklist.event.room || "Area not listed"}</span>
          {checklist.event.vipBooking || String(checklist.event.eventId).startsWith("vip-") ? <span className="kitchen-event-readiness">{vipKitchenArrivalLabel(checklist)}</span> : null}
          <span className="kitchen-event-readiness">Prepped {progress.prepped}/{progress.total} · Ready {progress.ready}/{progress.total}{checklist.needsReview ? " · Needs review" : ""}{!(checklist.foodRunners?.length || checklist.foodRunnerOrBwa || kitchenFoodRunnerPrefill(checklist)) ? " · Food Runner unassigned" : ""}</span>
        </span>
        <span className="kitchen-event-accordion-time">{eventTime}</span>
      </summary>
      <div className="kitchen-event-accordion-content">{children}</div>
    </details>
  );
}

function StaffMultiSelect({
  label,
  className = "kitchen-staff-select",
  defaultLabel,
  onChange,
  options,
  selected,
}: {
  label: string;
  className?: string;
  defaultLabel?: string;
  onChange: (values: string[]) => void;
  options: readonly string[];
  selected: readonly string[];
}) {
  const selectedSet = new Set(selected);
  return (
    <details className={className} name="kitchen-staff-assignment">
      <summary>
        <span>{label}</span>
        <strong style={!selected.length && defaultLabel ? { whiteSpace: "normal", overflowWrap: "anywhere" } : undefined}>
          {selected.length ? selected.join(", ") : defaultLabel || "Select employees"}
        </strong>
      </summary>
      <fieldset>
        <legend>{label}</legend>
        {options.map((option) => (
          <label key={option}>
            <input
              checked={selectedSet.has(option)}
              onChange={(event) =>
                onChange(
                  event.target.checked
                    ? [...selected, option]
                    : selected.filter((value) => value !== option),
                )
              }
              type="checkbox"
            />
            <span>{option}</span>
          </label>
        ))}
      </fieldset>
    </details>
  );
}

export function KitchenChecklistSheet({
  workspace,
  staffDraft = { setup: [], foodRunners: [], pocs: [], preppedBy: "", verifiedBy: "" },
  bwaDraft: _legacyBwaDraft,
  bwaOptions = [],
  bwaSaveState,
  checklist,
  completionPending = EMPTY_READINESS_KEYS,
  fitToScreen = false,
  hideEventIdentity = false,
  inline = false,
  onStaffChange = () => {},
  onBwaChange: _legacyOnBwaChange,
  onCompletedChange,
  onOpenDescription,
  onOpenSheet,
  onPrint,
  onPreppedChange,
  onReadyChange,
  onSaveStaff = () => {},
  onSaveBwa: _legacyOnSaveBwa,
  readinessPending = EMPTY_READINESS_KEYS,
  preppedPending = EMPTY_READINESS_KEYS,
}: {
  workspace?: {
    activeView: "prep" | "tickets" | "team";
    focus: boolean;
    navigation: ReactNode;
    tickets: ReactNode;
    onReloadStaff?: () => void;
  };
  staffDraft?: StaffAssignmentDraft;
  bwaDraft?: string;
  bwaOptions?: readonly string[];
  bwaSaveState: BwaSaveState;
  checklist: KitchenSheetChecklist;
  completionPending?: ReadonlySet<string>;
  fitToScreen?: boolean;
  hideEventIdentity?: boolean;
  inline?: boolean;
  onStaffChange?: (value: StaffAssignmentDraft) => void;
  onBwaChange?: (value: string) => void;
  onCompletedChange?: (itemKey: string, completed: boolean) => void;
  onOpenDescription?: (item: FoodDescriptionItem) => void;
  onOpenSheet?: () => void;
  onPrint?: () => void;
  onPreppedChange?: (
    itemKey: string,
    prepped: boolean,
    employeeName: string,
  ) => void;
  onReadyChange?: (itemKey: string, ready: boolean) => void;
  onSaveStaff?: () => void;
  onSaveBwa?: () => void;
  readinessPending?: ReadonlySet<string>;
  preppedPending?: ReadonlySet<string>;
}) {
  const visibleSections = [...checklist.sections]
    .filter((section) => section.rows.length > 0)
    .sort((left, right) => categoryOrder.indexOf(left.category) - categoryOrder.indexOf(right.category));
  const dropReminder = appetizerDropReminder(checklist);
  const servingSetup = servingChafingSetup(checklist);
  const automaticFoodRunner = kitchenFoodRunnerPrefill(checklist);
  const foodRunnerPrefill = kitchenFoodRunnerPrefill(checklist, staffDraft.foodRunnerEdited);
  const reviewMessages = [
    ...new Set([
      ...checklist.warnings.map((warning) => warning.message),
      ...checklist.referenceConflicts.map((conflict) => `${conflict.title}: ${conflict.currentResolution}`),
    ]),
  ];
  const bwaChanged = Boolean(staffDraft.foodRunnerEdited && automaticFoodRunner && !staffDraft.foodRunners.length) ||
    JSON.stringify(staffDraft.setup) !== JSON.stringify(checklist.setup ?? []) ||
    JSON.stringify(staffDraft.foodRunners) !==
      JSON.stringify(checklist.foodRunners ?? []) ||
    JSON.stringify(staffDraft.pocs) !== JSON.stringify(checklist.pocs ?? []) ||
    staffDraft.preppedBy !== (checklist.preppedBy ?? "") ||
    staffDraft.verifiedBy !== (checklist.verifiedBy ?? "");
  const availableBwaOptions = [
    ...new Set(
      [...bwaOptions]
        .map((value) => value.trim())
        .filter(Boolean),
    ),
  ].sort((left, right) =>
    left.localeCompare(right, "en", { sensitivity: "base" }),
  );
  const completedItemKeys = new Set(checklist.completedItemKeys ?? []);
  const preppedItemKeys = new Set(checklist.preppedItemKeys ?? []);
  const preppedItemDetails = checklist.preppedItemDetails ?? {};
  const finalCompletedItemKeys = new Set(
    checklist.finalCompletedItemKeys ?? [],
  );
  const eventId = checklist.event.eventId;
  const isCompletionPending = (itemKey: string) =>
    completionPending.has(readinessRequestKey(eventId, itemKey));
  const isReadinessPending = (itemKey: string) =>
    readinessPending.has(readinessRequestKey(eventId, itemKey));
  const isPreppedPending = (itemKey: string) =>
    preppedPending.has(readinessRequestKey(eventId, itemKey));

  const roles = <>
    <StaffMultiSelect
      className="kitchen-staff-select kitchen-setup-select"
      label="Set Up"
      onChange={(setup) => onStaffChange({ ...staffDraft, setup })}
      options={availableBwaOptions}
      selected={staffDraft.setup}
    />
    <StaffMultiSelect
      defaultLabel={foodRunnerPrefill}
      label="Food Runner"
      onChange={(foodRunners) =>
        onStaffChange({ ...staffDraft, foodRunners, foodRunnerEdited: true })
      }
      options={availableBwaOptions}
      selected={staffDraft.foodRunners}
    />
    <StaffMultiSelect
      label="POC"
      onChange={(pocs) => onStaffChange({ ...staffDraft, pocs })}
      options={availableBwaOptions}
      selected={staffDraft.pocs}
    />
  </>;
  const saveStaff = (
    <button
      className="kitchen-primary-button kitchen-bwa-save"
      disabled={!bwaChanged || bwaSaveState === "saving" || bwaSaveState === "conflict"}
      onClick={onSaveStaff}
      type="button"
    >
      {bwaSaveState === "saving" ? "Saving…" : bwaSaveState === "conflict" ? "Reload required" : "Save"}
    </button>
  );
  const status = (
    <span className="kitchen-bwa-status" role="status">
      {bwaSaveState === "saved"
        ? "Staff assignments saved separately from Tripleseat."
        : bwaSaveState === "conflict"
          ? "Draft kept. Reload and review the newer staff assignments before saving."
          : bwaSaveState === "error"
          ? "Save failed. Try again."
          : bwaChanged
            ? "Unsaved staff changes"
            : ""}
    </span>
  );
  const tableProps = {
    sections: visibleSections, labels: categoryLabels, checklist, servingSetup, formatQuantity, formatTimestamp: formatPreppedTimestamp,
    pending: (key: string) => isPreppedPending(key) || isCompletionPending(key) || isReadinessPending(key),
  };
  const paper = (
    <article
      aria-label={`${checklist.event.name} kitchen checklist`}
      className={`kitchen-checklist${inline ? " kitchen-checklist-inline" : ""}`}
      data-kitchen-event-id={String(checklist.event.eventId)}
    >
      <header
        className={`kitchen-checklist-heading${hideEventIdentity ? " kitchen-checklist-heading-accordion" : ""}`}
        data-kitchen-checklist-header
      >
        {!hideEventIdentity ? (
          <div className="kitchen-checklist-event-name">
            <span>{workspace ? dateLabel(checklist.event.localDate) : "Event name"}</span>
            <div className="kitchen-event-name-line">
              <h2>{checklist.event.name}</h2>
              {checklist.needsReview ? (
                <strong className="kitchen-needs-review-badge">
                  Needs review
                </strong>
              ) : null}
            </div>
            <p>
              {formatTime(checklist.timing.startTime ?? checklist.event.startTime)}
              {checklist.event.endTime ? `–${formatTime(checklist.event.endTime)}` : ""}
              {checklist.selectedCategories.length
                ? ` · ${checklist.selectedCategories
                    .map((category) => categoryLabels[category])
                    .join(", ")}`
                : ""}
            </p>
          </div>
        ) : null}
        <div className="kitchen-checklist-header-fact kitchen-reserved-area">
          <span>Area reserved</span>
          <strong>{checklist.event.room || "Area not listed"}</strong>
        </div>
        <div className="kitchen-checklist-header-fact">
          <span>Number of guests</span>
          <strong>{checklist.event.guestCount ?? "Needs review"}</strong>
        </div>
        <div className="kitchen-checklist-header-fact">
          <span>{servingSetup ? "Serving chafing dishes" : "Chafing dishes"}</span>
          <strong>{servingSetup ? servingSetup.chafingDishes : checklist.chafingDishes.total ?? "—"}</strong>
        </div>
        <div className="kitchen-checklist-brand-actions">
          <Image
            alt="On Par Entertainment"
            className="kitchen-print-logo"
            height={235}
            src="/brand/on-par-logo-black-on-white.jpg"
            width={432}
          />
          {inline && onOpenSheet ? (
            <button className="kitchen-card-button" onClick={onOpenSheet} type="button">
              Open full sheet
            </button>
          ) : null}
          {inline && onPrint ? (
            <button
              aria-label={`Print checklist for ${checklist.event.name}`}
              className="kitchen-card-button kitchen-card-button-secondary"
              onClick={onPrint}
              type="button"
            >
              Print
            </button>
          ) : null}
        </div>
      </header>

      <VipKitchenPreorder checklist={checklist} />

      {kitchenAssignedEventStaff(checklist) ? <div className="kitchen-assigned-event-staff" style={{ padding: "0.4rem 0.75rem", borderBottom: "1px solid #969E74", color: "#18332F" }}><strong>Assigned event staff: </strong>{kitchenAssignedEventStaff(checklist)}</div> : null}

      <div className="kitchen-checklist-schedule">
        {workspace ? <div className={sheet.paperRoles}>
          <span>Set up: {staffDraft.setup.join(", ") || "________"}</span>
          <span>Runner: {staffDraft.foodRunners.join(", ") || foodRunnerPrefill || "________"}</span>
          <span>POC: {staffDraft.pocs.join(", ") || "________"}</span>
        </div> : <div className="kitchen-checklist-bwa">
          <div className="kitchen-bwa-field">{roles}{saveStaff}</div>
          {status}
        </div>}
        <ChecklistFact
          label="Start time"
          tone="start"
          value={formatTime(checklist.timing.startTime ?? checklist.event.startTime)}
        />
        <ChecklistFact
          label="Earliest prep time"
          tone="prep"
          value={formatTime(checklist.timing.earliestPrepTime)}
        />
        <ChecklistFact
          label="Food ready by"
          tone="prep"
          value={formatTime(checklist.timing.foodReadyBy)}
        />
      </div>

      {servingSetup ? <section aria-label="Serving chafing setup"><strong>Serving setup — extra pans are refills</strong><ul>{servingSetup.instructions.map((instruction) => <li key={instruction}>{instruction}</li>)}</ul></section> : null}

      {dropReminder ? (
        <section
          className={`kitchen-drop-reminder${dropReminder.source === "needs-review" ? " kitchen-drop-reminder-review" : ""}`}
          aria-label="Appetizer drop reminder"
        >
          <strong>
            {dropReminder.scheduledAt
              ? `Drop appetizers at ${formatTime(dropReminder.scheduledAt)}`
              : "Appetizer drop time needs review"}
          </strong>
          <span>
            {dropReminder.source === "default"
              ? "30 minutes before the event."
              : dropReminder.source === "contract"
                ? "Uses the contract's food timing instruction."
                : "Confirm the food timing notes before dropping appetizers; no automatic drop alert is scheduled."}
          </span>
          <span>{dropReminder.itemNames.join(", ")}</span>
          {dropReminder.sourceNotes.length ? (
            <details>
              <summary>Food timing notes</summary>
              {dropReminder.sourceNotes.map((note) => <p key={note}>{note}</p>)}
            </details>
          ) : null}
        </section>
      ) : null}

      {workspace ? <>
        <KitchenPrepTable {...tableProps} print />
        <p className={sheet.signatures}>Prepped by: {staffDraft.preppedBy || "____________"} · Verified by: {staffDraft.verifiedBy || "____________"}</p>
      </> : <div className="kitchen-table-scroll">
        <table className="kitchen-checklist-table">
          <thead>
            <tr>
              <th scope="col">
                <span className="kitchen-verified-heading">Prepped</span>
                <select
                  aria-label="Employee responsible for prep"
                  className="kitchen-column-staff-select"
                  onChange={(event) =>
                    onStaffChange({
                      ...staffDraft,
                      preppedBy: event.target.value,
                    })
                  }
                  value={staffDraft.preppedBy}
                >
                  <option value="">Employee</option>
                  {availableBwaOptions.map((employee) => (
                    <option key={employee} value={employee}>
                      {employee}
                    </option>
                  ))}
                </select>
              </th>
              <th scope="col">
                <span className="kitchen-verified-heading">Verified</span>
                <small className="kitchen-verified-subheading">
                  Different person
                </small>
                <select
                  aria-label="Employee responsible for verification"
                  className="kitchen-column-staff-select"
                  onChange={(event) =>
                    onStaffChange({
                      ...staffDraft,
                      verifiedBy: event.target.value,
                    })
                  }
                  value={staffDraft.verifiedBy}
                >
                  <option value="">Employee</option>
                  {availableBwaOptions.map((employee) => (
                    <option key={employee} value={employee}>
                      {employee}
                    </option>
                  ))}
                </select>
              </th>
              <th scope="col">Ready</th>
              <th scope="col">Food Name</th>
              <th scope="col">Number of Pans</th>
              <th scope="col">Pan Size</th>
              <th scope="col">Quantity</th>
            </tr>
          </thead>
          <tbody>
            {visibleSections.map((section) => (
              <ChecklistSection
                completedItemKeys={completedItemKeys}
                preppedItemKeys={preppedItemKeys}
                preppedItemDetails={preppedItemDetails}
                preppedBy={staffDraft.preppedBy}
                finalCompletedItemKeys={finalCompletedItemKeys}
                isCompletionPending={isCompletionPending}
                isReadinessPending={isReadinessPending}
                isPreppedPending={isPreppedPending}
                key={section.category}
                onCompletedChange={onCompletedChange}
                onOpenDescription={onOpenDescription}
                onReadyChange={onReadyChange}
                onPreppedChange={onPreppedChange}
                ruleVersion={checklist.ruleVersion}
                servingSetup={servingSetup}
                section={section}
              />
            ))}
          </tbody>
        </table>
      </div>}

      <div className="kitchen-review-area" data-kitchen-review-area>
        <section className="kitchen-review-panel kitchen-addon-panel kitchen-addon-panel-hidden" aria-hidden="true">
          <span>Live food add-ons are sent directly to GoTab KDS.</span>
        </section>
        {!workspace ? (
          <div className="kitchen-addon-panel-hidden">
              {checklist.liveFoodAddOns.map((item) => {
                const readinessKey = quantityAwareReadinessKey({
                  ...item,
                  ruleVersion: checklist.ruleVersion,
                });
                const isReady = completedItemKeys.has(readinessKey);
                const isPrepped = preppedItemKeys.has(readinessKey);
                const isCompleted =
                  finalCompletedItemKeys.has(readinessKey);
                return (
                  <div
                    className={`kitchen-addon-item${isReady ? " kitchen-item-complete" : ""}`}
                    key={item.itemKey}
                  >
                    <label className="kitchen-ready-control">
                      <input
                        aria-label={`Mark add-on ${item.foodName} ready`}
                        checked={isReady}
                        disabled={
                          !onReadyChange ||
                          isReadinessPending(readinessKey)
                        }
                        onChange={(event) =>
                          onReadyChange?.(
                            readinessKey,
                            event.target.checked,
                          )
                        }
                        type="checkbox"
                      />
                      <span>Ready</span>
                    </label>
                    <div className="kitchen-addon-prepped-control">
                      <label className="kitchen-ready-control">
                        <input
                          aria-label={`Mark add-on ${item.foodName} prepped`}
                          checked={isPrepped}
                          disabled={
                            !onPreppedChange ||
                            isPreppedPending(readinessKey)
                          }
                          onChange={(event) =>
                            onPreppedChange?.(
                              readinessKey,
                              event.target.checked,
                              staffDraft.preppedBy,
                            )
                          }
                          type="checkbox"
                        />
                        <span>Prepped</span>
                      </label>
                      {isPrepped ? (
                        <PreppedAudit
                          detail={preppedItemDetails[readinessKey]}
                          pending={isPreppedPending(readinessKey)}
                        />
                      ) : null}
                    </div>
                    <button
                      aria-haspopup="dialog"
                      className="kitchen-food-button"
                      onClick={() =>
                        onOpenDescription?.({
                          foodName: item.foodName,
                          description: item.description,
                          quantity: item.quantity,
                          unit: item.unit,
                          numberOfPans: item.numberOfPans,
                          panSize: item.panSize,
                        })
                      }
                      type="button"
                    >
                      {item.foodName}
                    </button>
                    <span className="kitchen-addon-quantity">
                      {formatQuantity(item)}
                      {item.numberOfPans === null
                        ? ""
                        : ` · ${item.numberOfPans} × ${item.panSize} pans`}
                    </span>
                    <label className="kitchen-completed-control">
                      <input
                        aria-label={`Mark add-on ${item.foodName} verified by a different person`}
                        checked={isCompleted}
                        disabled={
                          !onCompletedChange ||
                          isCompletionPending(readinessKey)
                        }
                        onChange={(event) =>
                          onCompletedChange?.(
                            readinessKey,
                            event.target.checked,
                          )
                        }
                        type="checkbox"
                      />
                      <span>Verified (different person)</span>
                    </label>
                  </div>
                );
              })}
          </div>
        ) : null}
        <section className="kitchen-review-panel">
          <h3>Food contract notes</h3>
          {(checklist.event.foodNotes ?? []).length ? (
            <ul>
              {(checklist.event.foodNotes ?? []).map((note, index) => (
                <li key={`${note.source}-${note.sourceId ?? index}-${index}`}>
                  <strong>{foodNoteSourceLabels[note.source]}:</strong>{" "}
                  {note.text}
                </li>
              ))}
            </ul>
          ) : (
            <p>No food notes found in the contract Special Instructions section.</p>
          )}
        </section>
        <details
          className={`kitchen-review-panel kitchen-safety-details${reviewMessages.length > 0 && checklist.needsReview ? " kitchen-review-panel-warning" : ""}`}
          open={Boolean(workspace) || (!inline && !fitToScreen && checklist.needsReview)}
        >
          <summary>
            {reviewMessages.length
              ? `Needs review: ${reviewMessages[0]}${
                  reviewMessages.length > 1
                    ? ` (+${reviewMessages.length - 1} more)`
                    : ""
                }`
              : "Safety and calculation review (0)"}
          </summary>
          {reviewMessages.length ? (
            <ul>
              {reviewMessages.map((message) => (
                <li key={message}>{message}</li>
              ))}
            </ul>
          ) : (
            <p>No calculation warnings.</p>
          )}
        </details>
      </div>
    </article>
  );
  if (!workspace) return paper;

  const { activeView, navigation, tickets, focus, onReloadStaff } = workspace;
  const notes = checklist.event.foodNotes ?? [];
  const needsReview = checklist.needsReview || dropReminder?.source === "needs-review";
  const firstWarning = checklist.warnings.find(warning => warning.requiresReview)?.message;
  const reviewSummary = dropReminder?.source === "needs-review" ? "Appetizer drop time needs review."
    : firstWarning || checklist.warnings[0]?.message || "Check the contract before prep.";
  const assigned = kitchenAssignedEventStaff(checklist);
  const cookPicker = (field: "preppedBy" | "verifiedBy", label: string) => (
    <label>{label}
      <select
        aria-label={field === "preppedBy" ? "Employee responsible for prep" : "Employee responsible for verification"}
        value={staffDraft[field]}
        onChange={(e) => onStaffChange({ ...staffDraft, [field]: e.target.value })}
      >
        <option value="">Select employee</option>
        {availableBwaOptions.map(name => <option key={name}>{name}</option>)}
      </select>
    </label>
  );

  return <>
    <div className={sheet.screen}>
      <VipKitchenPreorder checklist={checklist} />
      <details className={sheet.review} data-warning={Boolean(needsReview)}>
        <summary>
          {needsReview && <TriangleAlert size={16} />}
          <strong>{needsReview ? "Needs review" : "Food notes"}</strong>
          <span>{needsReview ? reviewSummary : notes[0]?.text || "No special food instructions."}</span>
          <b>Review notes</b><ChevronDown size={15} />
        </summary>
        {reviewMessages.length > 0 && <ul>{reviewMessages.map(message => <li key={message}>{message}</li>)}</ul>}
        <h3>Food contract notes</h3>
        {notes.length ? notes.map((note, i) => <p key={i}><strong>{foodNoteSourceLabels[note.source]}:</strong> {note.text}</p>)
          : <p>No food notes found in the contract Special Instructions section.</p>}
        {dropReminder && <p><strong>{dropReminder.scheduledAt ? `Drop appetizers at ${formatTime(dropReminder.scheduledAt)}` : "Appetizer drop time needs review"}:</strong> {dropReminder.itemNames.join(", ")}
          {dropReminder.source === "needs-review" && " · No automatic drop alert is scheduled."}</p>}
        {dropReminder?.sourceNotes.map(note => <p key={note}>{note}</p>)}
      </details>
      {servingSetup && <div className={sheet.serving}><strong>Serving setup — extra pans are refills</strong>
        {servingSetup.instructions.map(line => <p key={line}>{line}</p>)}</div>}
      <KitchenTimeline checklist={checklist} />
      {!focus && navigation}
      {activeView === "tickets" ? tickets : <div className={sheet.surface}>
        {activeView === "team" && <section className={sheet.team}>
          <h3>Event team</h3>
          <p>Assigned event staff: {assigned || "Not confirmed"}</p>
          <div className={sheet.roles}>{roles}</div>
        </section>}
        <div className={sheet.cooks}>
          <Users size={16} aria-hidden />
          {cookPicker("preppedBy", "Prep")}
          {cookPicker("verifiedBy", "Verify")}
          <span>Verify with a different person</span>
          {(bwaChanged || bwaSaveState !== "idle" || activeView === "team") && <>{saveStaff}{status}</>}
          {bwaSaveState === "conflict" && <button type="button" onClick={onReloadStaff}>Reload latest assignments</button>}
        </div>
        {activeView === "prep" && <KitchenPrepTable
          {...tableProps}
          prep={staffDraft.preppedBy}
          verifier={staffDraft.verifiedBy}
          onPrep={onPreppedChange}
          onVerify={onCompletedChange}
          onReady={onReadyChange}
        />}
      </div>}
    </div>
    <div className={sheet.paper}>{paper}</div>
  </>;
}

function ChecklistFact({
  label,
  tone,
  value,
}: {
  label: string;
  tone: "start" | "prep";
  value: string;
}) {
  return (
    <div className={`kitchen-checklist-fact kitchen-checklist-fact-${tone}`}>
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

function PreppedAudit({
  detail,
  pending,
}: {
  detail:
    | { employeeName: string | null; preppedAt: string | null }
    | undefined;
  pending: boolean;
}) {
  return (
    <span className="kitchen-prepped-audit">
      <strong>{detail?.employeeName ?? "Employee not recorded"}</strong>
      {pending && !detail?.preppedAt ? (
        <span>Saving…</span>
      ) : detail?.preppedAt ? (
        <time dateTime={detail.preppedAt}>
          {formatPreppedTimestamp(detail.preppedAt)}
        </time>
      ) : (
        <span>Time not recorded</span>
      )}
    </span>
  );
}

function ChecklistSection({
  completedItemKeys,
  preppedItemKeys,
  preppedItemDetails,
  preppedBy,
  finalCompletedItemKeys,
  isCompletionPending,
  isReadinessPending,
  isPreppedPending,
  onCompletedChange,
  onOpenDescription,
  onReadyChange,
  onPreppedChange,
  ruleVersion,
  servingSetup,
  section,
}: {
  completedItemKeys: ReadonlySet<string>;
  preppedItemKeys: ReadonlySet<string>;
  preppedItemDetails: Record<
    string,
    { employeeName: string | null; preppedAt: string | null }
  >;
  preppedBy: string;
  finalCompletedItemKeys: ReadonlySet<string>;
  isCompletionPending: (itemKey: string) => boolean;
  isReadinessPending: (itemKey: string) => boolean;
  isPreppedPending: (itemKey: string) => boolean;
  onCompletedChange?: (itemKey: string, completed: boolean) => void;
  onOpenDescription?: (item: FoodDescriptionItem) => void;
  onReadyChange?: (itemKey: string, ready: boolean) => void;
  onPreppedChange?: (
    itemKey: string,
    prepped: boolean,
    employeeName: string,
  ) => void;
  ruleVersion: string;
  servingSetup: ServingChafingSetup | null;
  section: KitchenChecklistSection;
}) {
  const categoryClassName = categoryClassNames[section.category];
  return (
    <>
      <tr className={`kitchen-category-heading kitchen-category-${categoryClassName}`}>
        <th colSpan={7} scope="colgroup">
          {section.label || categoryLabels[section.category]}
        </th>
      </tr>
      {section.rows.map((row) => {
        const serving = servingSetup?.pans[row.key] ?? row;
        const readinessKey = quantityAwareReadinessKey({
          itemKey: row.key,
          quantity: row.quantity,
          numberOfPans: row.numberOfPans,
          panSize: row.panSize,
          unit: row.unit,
          ruleVersion,
        });
        const isReady = completedItemKeys.has(readinessKey);
        const isPrepped = preppedItemKeys.has(readinessKey);
        const isCompleted = finalCompletedItemKeys.has(readinessKey);
        return (
          <tr
            className={`kitchen-category-${categoryClassName}${isReady ? " kitchen-item-complete" : ""}`}
            key={row.key}
          >
            <td className="kitchen-ready-cell" data-label="Prepped">
              <div className="kitchen-prepped-control">
                <label className="kitchen-ready-control">
                  <input
                    aria-label={`Mark ${row.foodName} prepped`}
                    checked={isPrepped}
                    disabled={
                      !onPreppedChange || isPreppedPending(readinessKey)
                    }
                    onChange={(event) =>
                      onPreppedChange?.(
                        readinessKey,
                        event.target.checked,
                        preppedBy,
                      )
                    }
                    type="checkbox"
                  />
                  <span className="kitchen-visually-hidden">Prepped</span>
                </label>
                {isPrepped ? (
                  <PreppedAudit
                    detail={preppedItemDetails[readinessKey]}
                    pending={isPreppedPending(readinessKey)}
                  />
                ) : null}
              </div>
            </td>
            <td
              className="kitchen-completed-cell"
              data-label="Verified (different person)"
            >
              <label className="kitchen-completed-control">
                <input
                  aria-label={`Mark ${row.foodName} verified by a different person`}
                  checked={isCompleted}
                  disabled={
                    !onCompletedChange ||
                    isCompletionPending(readinessKey)
                  }
                  onChange={(event) =>
                    onCompletedChange?.(
                      readinessKey,
                      event.target.checked,
                    )
                  }
                  type="checkbox"
                />
                <span className="kitchen-visually-hidden">
                  Verified by a different person
                </span>
              </label>
            </td>
            <td className="kitchen-ready-cell" data-label="Ready">
              <label className="kitchen-ready-control">
                <input
                  aria-label={`Mark ${row.foodName} ready`}
                  checked={isReady}
                  disabled={
                    !onReadyChange || isReadinessPending(readinessKey)
                  }
                  onChange={(event) =>
                    onReadyChange?.(readinessKey, event.target.checked)
                  }
                  type="checkbox"
                />
                <span className="kitchen-visually-hidden">Ready</span>
              </label>
            </td>
            <td data-label="Food name">
              <button
                aria-haspopup="dialog"
                className="kitchen-food-button"
                onClick={() =>
                  onOpenDescription?.({
                    foodName: row.foodName,
                    description:
                      serving.description ||
                      "No additional food description is available.",
                    quantity: row.quantity,
                    unit: row.unit,
                    numberOfPans: serving.numberOfPans,
                    panSize: serving.panSize,
                  })
                }
                type="button"
              >
                {row.foodName}
              </button>
            </td>
            <td data-label="Number of pans">{serving.numberOfPans ?? "—"}</td>
            <td data-label="Pan size">{serving.panSize ?? "—"}</td>
            <td data-label="Quantity">{formatQuantity(row)}</td>
          </tr>
        );
      })}
    </>
  );
}

function FoodDescriptionDialog({
  item,
  onClose,
}: {
  item: FoodDescriptionItem;
  onClose: () => void;
}) {
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    closeButtonRef.current?.focus();
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [onClose]);

  return (
    <div className="kitchen-modal-backdrop kitchen-description-backdrop">
      <section
        aria-labelledby="kitchen-food-description-title"
        aria-modal="true"
        className="kitchen-modal-card kitchen-description-dialog"
        role="dialog"
      >
        <span className="kitchen-eyebrow">Food item details</span>
        <h2 id="kitchen-food-description-title">{item.foodName}</h2>
        <p>{item.description}</p>
        <dl>
          <div>
            <dt>Quantity</dt>
            <dd>{formatQuantity(item)}</dd>
          </div>
          <div>
            <dt>Pan setup</dt>
            <dd>
              {item.numberOfPans === null
                ? "No pan setup listed"
                : `${item.numberOfPans} × ${item.panSize} pans`}
            </dd>
          </div>
        </dl>
        <button
          className="kitchen-primary-button"
          onClick={onClose}
          ref={closeButtonRef}
          type="button"
        >
          Close
        </button>
      </section>
    </div>
  );
}

function KitchenAlertDialog({
  alert,
  onEnableSound,
  onDismiss,
  soundAlertState,
}: {
  alert: KitchenDashboardAlert;
  onEnableSound: () => void;
  onDismiss: () => void;
  soundAlertState: SoundAlertState;
}) {
  const dismissButtonRef = useRef<HTMLButtonElement | null>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    returnFocusRef.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    return () => returnFocusRef.current?.focus();
  }, []);

  useEffect(() => {
    dismissButtonRef.current?.focus();
  }, [alert.id]);

  return (
    <div className="kitchen-modal-backdrop kitchen-alert-backdrop">
      <section
        aria-describedby="kitchen-alert-description"
        aria-labelledby="kitchen-timed-alert-title"
        aria-modal="true"
        className="kitchen-modal-card kitchen-timed-alert-dialog"
        role="alertdialog"
      >
        <span className="kitchen-alert-bell" aria-hidden="true">
          !
        </span>
        <span className="kitchen-eyebrow">
          {alert.kind === "add-on"
            ? "New kitchen order"
            : "Kitchen timed alert"}
        </span>
        <h2 id="kitchen-timed-alert-title">
          {alert.kind === "add-on"
            ? "New or updated food add-on"
            : alert.kind === "prep"
              ? "Start prepping now"
              : alert.kind === "appetizer-drop"
                ? "Drop appetizers now"
                : "Food should be ready"}
        </h2>
        <strong>{alert.eventName}</strong>
        <p id="kitchen-alert-description">
          {alert.kind === "add-on"
            ? `Current add-on order: ${alert.itemNames.join(", ")}.`
            : `Scheduled for ${formatTime(alert.scheduledAt)}`}
        </p>
        {soundAlertState === "error" ? (
          <p role="status">{AUDIO_ALERT_ERROR}</p>
        ) : null}
        <div className="kitchen-alert-dialog-actions">
          {soundAlertState !== "on" ? (
            <button
              className="kitchen-secondary-button"
              disabled={soundAlertState === "enabling"}
              onClick={onEnableSound}
              type="button"
            >
              {soundAlertButtonLabel(soundAlertState)}
            </button>
          ) : null}
          <button
            className="kitchen-alert-dismiss"
            onClick={onDismiss}
            ref={dismissButtonRef}
            type="button"
          >
            Dismiss alert
          </button>
        </div>
      </section>
    </div>
  );
}
