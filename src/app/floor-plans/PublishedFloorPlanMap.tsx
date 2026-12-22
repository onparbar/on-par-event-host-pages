"use client";

import { useState } from "react";
import { EventSelectionBridge, useEventContext } from "@/app/_components/EventContext";
import { findOperationalFloorPlanEvent, operationalFloorPlanEventId } from "@/lib/operations/floor-plan-context";
import {
  DISPLAY_AREAS,
  getFloorPlanArea,
} from "@/lib/floor-plans/configuration/areas";
import { readableOverlayText } from "@/lib/floor-plans/configuration/colors";
import { floorPlanEventView } from "@/lib/floor-plans/event-view";
import {
  displayEventForFloorPlanArea,
  entertainmentMultipleReservationOutlines,
  entertainmentTimingLabel,
  floorPlanCustomGeometry,
  floorPlanOverlayLabel,
  isEntertainmentTimeAnchor,
  primaryLocalFloorPlanReservation,
  visibleEntertainmentReservations,
} from "@/lib/floor-plans/presentation";
import { STAFF_FLOOR_PLAN_INCOMPLETE, type StaffFloorPlanPayload } from "@/lib/floor-plans/staff-publication";
import FloorPlanEventLegend from "./FloorPlanEventLegend";
import FloorPlanLocalOutlines from "./FloorPlanLocalOutlines";
import { formatClock } from "@/lib/entertainment/time";
import type { AdminAssetOverlay } from "@/lib/admin-types";
import FloorPlanDayHighlights, { FloorPlanDayHighlightNotice } from "./FloorPlanDayHighlights";

export default function PublishedFloorPlanMap({
  payload,
  zoom = 100,
  focusEventId,
  highlights = [],
}: {
  payload: StaffFloorPlanPayload;
  zoom?: number;
  focusEventId?: string;
  highlights?: readonly AdminAssetOverlay[];
}) {
  const context = useEventContext();
  const [visibleEventId, setVisibleEventId] = useState<string | null>(null);
  const requestedId = focusEventId ?? visibleEventId;
  const selected = findOperationalFloorPlanEvent(payload.plan.events, requestedId);
  const contextEvent = selected ? {
    eventId: operationalFloorPlanEventId(selected), eventName: selected.name, date: payload.plan.eventDate,
    area: selected.contractedAreaIds.map((id) => getFloorPlanArea(id)?.name ?? id).join(" · "), guestCount: selected.guestCount,
    time: selected.startAt && selected.endAt ? `${formatClock(selected.startAt)} – ${formatClock(selected.endAt)}` : "Time not confirmed",
  } : null;
  if (focusEventId && (!selected || (context.requestedDate && context.requestedDate !== payload.plan.eventDate))) return <p className="floor-plan-warning-copy" role="alert">No floor plan assigned. The selected event cannot be uniquely matched to this saved floor plan. No other party was substituted. <button onClick={context.switchEvent} type="button">Switch Event</button></p>;
  return (
    <>
    <EventSelectionBridge event={focusEventId ? contextEvent : null} />
    <PublishedFloorPlanMapView
      onSelectEvent={setVisibleEventId}
      payload={payload}
      selectedEventId={selected?.id ?? null}
      focused={Boolean(focusEventId)}
      highlights={highlights}
      zoom={zoom}
    />
    </>
  );
}

export function PublishedFloorPlanMapView({
  payload,
  zoom = 100,
  selectedEventId,
  onSelectEvent,
  focused = false,
  highlights = [],
  mapOnly = false,
}: {
  payload: StaffFloorPlanPayload;
  zoom?: number;
  selectedEventId: string | null;
  onSelectEvent: (eventId: string | null) => void;
  focused?: boolean;
  highlights?: readonly AdminAssetOverlay[];
  mapOnly?: boolean;
}) {
  const view = floorPlanEventView(payload.plan, payload.entertainmentReservations, selectedEventId);
  const { plan, entertainmentReservations } = view;
  const visibleEntertainment = visibleEntertainmentReservations(
    plan,
    entertainmentReservations,
  );
  const multipleReservationOutlines = entertainmentMultipleReservationOutlines(
    plan,
    entertainmentReservations,
  );
  // The staff workspace supplies a separate legend and status above the viewport.
  const Area = mapOnly ? "button" : "span";
  function selectArea(id: string) {
    return mapOnly ? {
      type: "button" as const,
      onClick: () => onSelectEvent(id === selectedEventId ? null : id),
    } : {};
  }
  return (
    <div className="published-floor-plan-map">
      {!mapOnly && highlights.length ? <FloorPlanDayHighlightNotice /> : null}
      {!mapOnly && payload.incomplete ? <p className="floor-plan-warning-copy" role="status">{STAFF_FLOOR_PLAN_INCOMPLETE}</p> : null}
      <div
        className="floor-plan-map-canvas"
        style={{
          minWidth: `${9.8 * zoom}px`,
          width: `${zoom}%`,
        }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          alt="On Par Entertainment floor map"
          draggable={false}
          src="/floor-plans/blank-floor-map.png"
        />
        {plan.events
          .filter((event) => event.fullBuyout)
          .map((event) => (
            <span
              aria-label={`Full facility buyout: ${event.name}`}
              className="floor-plan-full-buyout-overlay"
              key={`full-buyout-${event.id}`}
              style={{
                "--event-color": event.color,
                backgroundColor: `${event.color}24`,
                borderColor: event.color,
              } as React.CSSProperties}
            />
          ))}
        {!mapOnly && <FloorPlanEventLegend
          onSelectEvent={onSelectEvent}
          plan={focused ? plan : payload.plan}
          selectedEventId={view.selectedEventId}
          readOnly={focused}
        />}
        <div className="floor-plan-area-layer published-floor-plan-area-layer">
          <FloorPlanDayHighlights highlights={highlights} />
          <FloorPlanLocalOutlines plan={plan} entertainmentReservations={entertainmentReservations} />
          {multipleReservationOutlines.map((outline) => (
            <span
              aria-label={`${outline.resourceNames.join(", ")} also reserved by ${outline.eventName}${outline.timeLabel ? `, ${outline.timeLabel}` : ""}`}
              className="floor-plan-entertainment-multiple-outline"
              key={outline.id}
              role="img"
              style={{
                left: `${(outline.x / 1920) * 100}%`,
                top: `${(outline.y / 1080) * 100}%`,
                width: `${(outline.width / 1920) * 100}%`,
                height: `${(outline.height / 1080) * 100}%`,
                "--event-color": outline.color,
                "--event-fill-color": outline.fillColor,
              } as React.CSSProperties}
            >
              {outline.timeLabel ? (
                <small className="floor-plan-entertainment-outline-time">
                  {outline.timeLabel}
                </small>
              ) : null}
            </span>
          ))}
          {DISPLAY_AREAS.map((area) => {
            const local = primaryLocalFloorPlanReservation(plan, area.id);
            const shared = area.entertainmentResourceId
              ? visibleEntertainment.find(
                  (reservation) =>
                    reservation.resourceId === area.entertainmentResourceId,
                ) ?? null
              : null;
            const event = displayEventForFloorPlanArea(plan, local, shared);
            if (!event) return null;
            const fillColor = event.color;
            const showTime = Boolean(
              shared &&
                area.type !== "mini-golf" &&
                isEntertainmentTimeAnchor(
                  visibleEntertainment,
                  area,
                  shared,
                ),
            );
            const label = floorPlanOverlayLabel(area, local, shared);
            return (
              <Area
                key={area.id}
                {...selectArea(event.id)}
                data-party={mapOnly ? payload.plan.events.findIndex(candidate => candidate.id === event.id) + 1 || undefined : undefined}
                aria-label={`${area.name} assigned to ${event.name}`}
                className={`floor-plan-area is-assigned${showTime ? " has-time-label" : ""}${area.type === "pool" || area.type === "shuffleboard" ? " has-time-below" : ""}`}
                style={{
                  left: `${(area.x / 1920) * 100}%`,
                  top: `${(area.y / 1080) * 100}%`,
                  width: `${(area.width / 1920) * 100}%`,
                  height: `${(area.height / 1080) * 100}%`,
                  "--event-color": event.color,
                  "--event-fill-color": fillColor,
                  backgroundColor: `${fillColor}80`,
                  borderColor: event.color,
                  color: readableOverlayText(fillColor),
                } as React.CSSProperties}
              >
                {label ? <span>{label}</span> : null}
                {showTime && shared ? (
                  <small className="floor-plan-time-label">
                    {entertainmentTimingLabel(shared, event, area)}
                  </small>
                ) : null}
              </Area>
            );
          })}
          {plan.reservations
            .filter((reservation) => reservation.reservationType === "custom")
            .map((reservation) => {
              const event = plan.events.find(
                (candidate) => candidate.id === reservation.floorPlanEventId,
              );
              const geometry = floorPlanCustomGeometry(reservation);
              if (!event || !geometry || !getFloorPlanArea(reservation.areaId)) {
                return null;
              }
              const fillColor = event.color;
              return (
                <Area
                  key={reservation.id}
                  {...selectArea(event.id)}
                  aria-label={`Custom highlight: ${reservation.label}`}
                  className="floor-plan-custom-note"
                  style={{
                    left: `${(geometry.x / 1920) * 100}%`,
                    top: `${(geometry.y / 1080) * 100}%`,
                    width: `${(geometry.width / 1920) * 100}%`,
                    height: `${(geometry.height / 1080) * 100}%`,
                    backgroundColor: `${fillColor}80`,
                    borderColor: event.color,
                    color: readableOverlayText(fillColor),
                  }}
                >
                  {reservation.label}
                </Area>
              );
            })}
        </div>
      </div>
    </div>
  );
}
