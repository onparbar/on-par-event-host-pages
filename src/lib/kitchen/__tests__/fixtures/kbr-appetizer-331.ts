import type { KitchenSourceEvent } from "../../types";

// Contract wording and count are retained; source identifiers and revision are redacted.
export const REDACTED_KBR_APPETIZER_EVENT: KitchenSourceEvent = {
  eventId: "redacted-kbr-event",
  bookingId: "redacted-kbr-booking",
  eventName: "Redacted 331-guest Appetizer Contract",
  localDate: "2026-12-02",
  localDateVerified: true,
  startTime: "18:00",
  endTime: "23:00",
  guestCount: 331,
  status: "TENTATIVE",
  statusVerified: false,
  room: "Entire Facility",
  selections: [{
    name: "The Full Course w/Cookies | APPETIZER BAR - Food + Beverage +Cookies",
    quantity: 331,
    sourceId: "redacted-kbr-selection",
    sourceCategory: "Food",
    isFood: true,
  }],
  specialNotes: [],
  sourceUpdatedAt: "2026-12-02T12:00:00Z",
  sourceState: "fresh",
};
