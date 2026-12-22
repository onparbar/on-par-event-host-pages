"use client";

import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import type { AdminAssetOverlay } from "@/lib/admin-types";
import { getAreaForEntertainmentResource, getFloorPlanArea, getPhysicalFloorPlanAreaId } from "@/lib/floor-plans/configuration/areas";
import { readableOverlayText } from "@/lib/floor-plans/configuration/colors";
import { eventForFloorPlanEntertainment, floorPlanCustomGeometry } from "@/lib/floor-plans/presentation";
import type { StaffFloorPlanPayload } from "@/lib/floor-plans/staff-publication";
import { assignedVipRoom } from "@/lib/floor-plans/staff-day-view";
import { FLOOR_PLAN_BASE_HEIGHT as H, FLOOR_PLAN_BASE_WIDTH as W, type FloorPlanArea } from "@/lib/floor-plans/types";
import { PublishedFloorPlanMapView } from "./PublishedFloorPlanMap";
import styles from "./StaffVenueMap.module.css";

type Box = Pick<FloorPlanArea, "x" | "y" | "width" | "height">;
// The original drawing has a large empty legend column. Never crop an actual note.
const venue = { x: 600, y: 0, width: 974, height: H };

function bounds(boxes: Box[]): Box {
  const x = Math.min(...boxes.map(b => b.x));
  const y = Math.min(...boxes.map(b => b.y));
  return {
    x, y,
    width: Math.max(...boxes.map(b => b.x + b.width)) - x,
    height: Math.max(...boxes.map(b => b.y + b.height)) - y,
  };
}

/** Use the saved assignments, not the requested rooms, to center and label each party. */
export function mapGroups({ plan, entertainmentReservations }: StaffFloorPlanPayload) {
  const groups = new Map<string, { eventId: string; label: string; boxes: Box[]; lanes: Set<number> }>();
  function add(eventId: string, area: FloorPlanArea | null, custom?: Box | null) {
    if (!area) return;
    const wallRoom = area.id === "vip1-conversation-wall" ? assignedVipRoom(plan, eventId) : null;
    const section = wallRoom ?? getFloorPlanArea(area.parentAreaId ?? area.id) ?? area;
    const lane = !custom && (area.type === "bowling" || area.type === "darts");
    const key = eventId + ":" + (custom ? "note" : lane ? area.type : section.id);
    const label = custom ? "Note" : lane ? (area.type === "bowling" ? "Lane" : "Dart") : section.shortLabel || section.name;
    if (!groups.has(key)) groups.set(key, { eventId, label, boxes: [], lanes: new Set() });
    const group = groups.get(key)!;
    if (lane) group.lanes.add(Number(area.shortLabel));
    group.boxes.push(custom ?? (area.id === "facility" ? venue : area));
  }
  for (const event of plan.events) {
    if (event.fullBuyout) add(event.id, getFloorPlanArea("facility"));
  }
  for (const row of plan.reservations) {
    const area = getFloorPlanArea(getPhysicalFloorPlanAreaId(row.areaId));
    add(row.floorPlanEventId, area, row.reservationType === "custom" ? floorPlanCustomGeometry(row) : null);
  }
  for (const row of entertainmentReservations) {
    const event = row.active && eventForFloorPlanEntertainment(plan, row);
    if (event) add(event.id, getAreaForEntertainmentResource(row.resourceId));
  }
  return Array.from(groups, ([key, { label, lanes, boxes, eventId }]) => {
    const numbers = [...lanes].sort((a, b) => a - b);
    if (numbers.length) {
      const first = numbers[0], last = numbers[numbers.length - 1];
      const range = last - first + 1 === numbers.length ? `${first}–${last}` : numbers.join(", ");
      label += numbers.length === 1 ? ` ${first}` : `s ${range}`;
    }
    return { key, eventId, boxes, label, box: bounds(boxes) };
  });
}

export function StaffVenueMap({ payload, highlights, selectedId, onSelect, zoom, onZoom, expanded }: {
  payload: StaffFloorPlanPayload;
  highlights: readonly AdminAssetOverlay[];
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  zoom: number;
  onZoom: (value: number) => void;
  expanded: boolean;
}) {
  const viewport = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
  const moved = useRef(false);
  const [{ width, height }, resize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const node = viewport.current!;
    const measure = () => resize({ width: node.clientWidth, height: node.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const groups = useMemo(() => mapGroups(payload), [payload]);
  const whole = bounds([venue, ...groups.map(g => g.box), ...highlights.map(h => ({
    x: h.x * W / 100, y: h.y * H / 100, width: h.width * W / 100, height: h.height * H / 100,
  }))]);
  const active = groups.filter(g => g.eventId === selectedId);
  const focus = active.length ? bounds(active.map(g => g.box)) : whole;
  const fit = Math.min(Math.max(width - 56, 1) / whole.width, Math.max(height - 32, 1) / whole.height);
  const scale = fit * zoom / 100;
  const stageWidth = Math.max(width, whole.width * scale + 56);
  const stageHeight = Math.max(height, whole.height * scale + 32);
  const left = (stageWidth - whole.width * scale) / 2 - whole.x * scale;
  const top = (stageHeight - whole.height * scale) / 2 - whole.y * scale;

  const focusZoom = Math.max(100, Math.min(250, Math.floor(100 * Math.min(
    (width - 85) / focus.width, (height - 85) / focus.height,
  ) / fit)));
  useLayoutEffect(() => {
    if (width && height && selectedId) onZoom(focusZoom);
  }, [selectedId, focusZoom, width, height, onZoom]);
  useLayoutEffect(() => {
    const node = viewport.current!;
    node.scrollLeft = left + (focus.x + focus.width / 2) * scale - width / 2;
    node.scrollTop = top + (focus.y + focus.height / 2) * scale - height / 2;
  }, [focus.x, focus.y, focus.width, focus.height, left, top, scale, width, height]);

  const pins: { x: number; y: number; w: number }[] = [];
  return (
    <div
      ref={viewport}
      className={styles.viewport}
      data-expanded={expanded}
      data-pan={zoom > 100}
      role="group"
      aria-label="Floor plan drawing"
      tabIndex={zoom > 100 ? 0 : undefined}
      onPointerDown={e => {
        moved.current = false;
        if (zoom <= 100 || e.button !== 0 || e.pointerType === "touch") return;
        drag.current = { x: e.clientX, y: e.clientY, left: e.currentTarget.scrollLeft, top: e.currentTarget.scrollTop };
      }}
      onPointerMove={e => {
        const start = drag.current;
        if (!start || !(e.buttons & 1)) return;
        const dx = start.x - e.clientX, dy = start.y - e.clientY;
        if (!moved.current && Math.hypot(dx, dy) < 4) return;
        if (!moved.current) e.currentTarget.setPointerCapture(e.pointerId);
        moved.current = true;
        e.currentTarget.scrollLeft = start.left + dx;
        e.currentTarget.scrollTop = start.top + dy;
      }}
      onPointerUp={() => { drag.current = null; }}
      onPointerCancel={() => { drag.current = null; }}
      onClickCapture={e => { if (moved.current && e.detail) e.stopPropagation(); }}
    >
      <div className={styles.stage} style={{
        width: stageWidth, height: stageHeight,
        "--print-ratio": whole.width / whole.height,
        "--print-width": W / whole.width * 100 + "%",
        "--print-left": -whole.x / whole.width * 100 + "%",
      } as CSSProperties}>
        <div className={styles.drawing} style={{ left, top, width: W, transform: `scale(${scale})` }}>
          <PublishedFloorPlanMapView mapOnly payload={payload} selectedEventId={selectedId} onSelectEvent={onSelect} highlights={highlights} />
          {selectedId && groups.filter(g => g.eventId !== selectedId).map(group => {
            const event = payload.plan.events.find(e => e.id === group.eventId);
            return group.boxes.map((box, i) => (
              <span className={styles.muted} key={group.key + i} style={{ left: box.x, top: box.y, width: box.width, height: box.height, backgroundColor: event?.color }} />
            ));
          })}
        </div>
        {width > 0 && (selectedId ? active : groups).map(({ eventId, box, key, label }) => {
          const index = payload.plan.events.findIndex(event => event.id === eventId);
          const event = payload.plan.events[index];
          if (!event) return null;
          const right = box.x + box.width / 2 > whole.x + whole.width / 2;
          const edge = left + (right ? box.x + box.width : box.x) * scale;
          const space = right ? stageWidth - edge : edge;
          const w = space > 112 && label.length < 12 ? 104 : 26;
          const x = right ? edge + 2 : edge - 2 - w;
          let y = Math.min(stageHeight - 27, Math.max(1, top + (box.y + box.height / 2) * scale - 13));
          // Parties may share a section at different times. Stagger nearby markers.
          const collides = (v: number) => pins.some(p => Math.abs(v - p.y) < 27 && x < p.x + p.w && x + w > p.x);
          if (collides(y)) {
            const offset = [28, -28, 56, -56].find(n => y + n >= 0 && y + n + 26 <= stageHeight && !collides(y + n));
            if (!offset) return null;
            y += offset;
          }
          pins.push({ x, y, w });
          return (
            <button
              key={key} type="button" className={styles.pin}
              aria-label={`Focus ${event.name} · ${label}`} aria-pressed={event.id === selectedId}
              title={`${event.name} · ${label}`}
              style={{ left: right ? x : undefined, right: right ? undefined : stageWidth - x - w, top: y, "--tone": event.color, color: readableOverlayText(event.color) } as CSSProperties}
              onClick={() => onSelect(selectedId === eventId ? null : eventId)}
            >
              {index + 1}{w > 26 && <small>{label}</small>}
            </button>
          );
        })}
      </div>
    </div>
  );
}
