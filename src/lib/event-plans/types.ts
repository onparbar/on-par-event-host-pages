import type { EntertainmentSourceItem, EntertainmentStartTimeSource } from "@/lib/entertainment/types";
import type { KitchenSourceSelection } from "@/lib/kitchen/types";
import type { ItineraryEdit } from "@/lib/itineraries/edits";
import type { OriginalContractSnapshot } from "@/lib/operations/contract-source";

export const EVENT_PLAN_TIME_ZONE = "America/New_York" as const;
export const EVENT_PLAN_RULE_VERSION = "event-plan-v1.2.1" as const;

export type EventPlanOperationalNote = {
  source: "event-note";
  sourceId: string | null;
  sourceCreatedAt: string | null;
  sourceUpdatedAt: string | null;
  text: string;
};

export type EventPlanEntertainmentItem = {
  name: string;
  quantity: string;
  time: string;
  duration: string;
  startTimeSource?: EntertainmentStartTimeSource;
  contractedDurationMinutes?: number;
};

export type EventPlan = {
  id: number;
  /** Qualified source identity for navigation; numeric id remains legacy storage. */
  source_event_id?: string;
  name: string;
  date: string;
  day: string;
  time: string;
  guest_count: number;
  rooms: string[];
  color: string;
  food: string[];
  drink_options: string[];
  entertainment: EventPlanEntertainmentItem[];
  special_instructions?: string[];
  operational_notes?: EventPlanOperationalNote[];
  verification_status: string;
  needs_review?: boolean;
  review_reasons?: string[];
  tripleseat_booking_id?: string | null;
  source_updated_at?: string | null;
  synced_at?: string | null;
  rule_version?: string;
};

export type ItineraryAsset = EventPlan & {
  itinerary_edit?: ItineraryEdit;
  pdf?: string;
  /** Evidence recorded when a PDF is generated; an event ID alone is not evidence. */
  pdf_fingerprint?: string;
  revision?: {
    fingerprint: string;
    label: string;
    generatedAt: string;
    sourceUpdatedAt: string | null;
    lastSourceSyncAt: string | null;
    lastEntertainmentSyncAt: string | null;
    floorPlanVersion: number | null;
    floorPlanStatus: string | null;
    ready: boolean;
    reasons: string[];
    sections: Record<"event" | "food" | "entertainment" | "seating" | "notes", string>;
    savedPdfStatus: "none" | "unverified" | "outdated" | "matching";
  };
};

export type TripleseatEventPlanSource = {
  eventId: string;
  bookingId: string | null;
  eventName: string;
  localDate: string;
  eventStartAt: string | null;
  eventEndAt: string | null;
  guestCount: number | null;
  status: string | null;
  fullBuyout?: boolean;
  rooms: string[];
  selections: KitchenSourceSelection[];
  documentItems: EntertainmentSourceItem[];
  operationalNotes: EventPlanOperationalNote[];
  operationalNotesAvailable?: boolean;
  operationalNotesTruncated?: boolean;
  omittedOperationalNoteFragmentCount?: number;
  shortenedOperationalNoteFragmentCount?: number;
  sourceUpdatedAt: string | null;
  sourceSystem?: "tripleseat" | "contract-evidence";
  staffContractDocument?: OriginalContractSnapshot;
};

export type EventPlanSyncState = {
  windowStart: string;
  windowEnd: string;
  status: "running" | "success" | "error";
  eventCount: number;
  startedAt: string;
  completedAt: string | null;
  lastSuccessfulSyncAt: string | null;
  errorMessage: string | null;
};

export type StoredEventPlanWindow = {
  plans: EventPlan[];
  sync: EventPlanSyncState | null;
};
