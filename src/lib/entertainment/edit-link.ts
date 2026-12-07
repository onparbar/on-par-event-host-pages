import { isValidEntertainmentDate } from "./time";
import type { EntertainmentDayPayload, EntertainmentReservation } from "./types";

export type EntertainmentEditRequest = {
  date: string;
  reservationId: string;
  eventId: string | null;
};

type EditQuery = { date?: string | string[]; reservationId?: string | string[]; eventId?: string | string[] };

function isSourceId(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9:_-]{0,199}$/.test(value);
}

export function entertainmentEditRequest(query: EditQuery): EntertainmentEditRequest | null {
  if (typeof query.date !== "string" || !isValidEntertainmentDate(query.date) || !isSourceId(query.reservationId)) return null;
  if (query.eventId !== undefined && !isSourceId(query.eventId)) return null;
  return { date: query.date, reservationId: query.reservationId, eventId: query.eventId ?? null };
}

/** A deep link identifies an existing block; it never creates or guesses one. */
export function findEntertainmentEditReservation(payload: EntertainmentDayPayload, request: EntertainmentEditRequest): EntertainmentReservation | null {
  if (!payload.canEdit || payload.date !== request.date) return null;
  const matches = payload.reservations.filter((reservation) => reservation.id === request.reservationId);
  if (matches.length !== 1) return null;
  const reservation = matches[0];
  if (!reservation.active || reservation.operatingDate !== request.date) return null;
  if (request.eventId && request.eventId !== (reservation.tripleseatEventId || reservation.localEventId)) return null;
  return reservation;
}
