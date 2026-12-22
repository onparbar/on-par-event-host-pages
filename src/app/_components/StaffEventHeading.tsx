"use client";

import { useRef, useState } from "react";
import { ArrowLeftRight, CalendarDays, Clock3, MapPin, Pencil, UserPlus, Users } from "lucide-react";
import type { SelectedOperationalEvent } from "@/lib/operations/event-context";
import { useEventContext } from "./EventContext";
import { EventStaffingPicker } from "./EventStaffingPicker";
import { useEventWorkspace } from "./EventWorkspace";

const dayLabel = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York", weekday: "short", month: "short", day: "numeric",
});

export function StaffEventHeading({ event, beforeNavigate }: {
  event: SelectedOperationalEvent;
  beforeNavigate?: () => boolean;
}) {
  const { switchEvent } = useEventContext();
  const workspace = useEventWorkspace();
  const [editing, setEditing] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const payload = workspace?.payload;
  const team = payload?.assignedStaffNames ?? [];
  const staff = team.join(", ");
  const initials = team[0]?.trim().split(/\s+/).map((part) => part[0]).slice(0, 2).join("");
  const now = workspace?.now.getTime() ?? 0;
  const status = payload?.cancelled ? ["red", "Cancelled"]
    : payload?.record?.status === "submitted" ? ["green", "Completed"]
    : !payload?.eventStartAt || !payload.eventEndAt ? null
    : now < Date.parse(payload.eventStartAt) ? ["gray", "Upcoming"]
    : now < Date.parse(payload.eventEndAt) ? ["blue", "In progress"] : ["gray", "Ended"];
  function closePicker() {
    setEditing(false);
    trigger.current?.focus();
  }
  return <section aria-label="Selected event workspace" className="portal-event-context staff-heading">
    <div className="op-ui">
      <div className="op-workhead">
        <div>
          <div className="op-line">
            <h1>{event.eventName}</h1>
            {status && <span className={`op-badge op-${status[0]}`}>{status[1]}</span>}
          </div>
          <div className="op-meta">
            <span><CalendarDays aria-hidden />{dayLabel.format(new Date(event.date + "T12:00:00Z"))}</span>
            <span><Clock3 aria-hidden />{event.time || "Time needs review"}</span>
            <span><MapPin aria-hidden />{event.area || "Reserved area needs review"}</span>
            <span><Users aria-hidden />{event.guestCount ? `${event.guestCount} guests` : "Guest count needs review"}</span>
          </div>
          {(event.foodRunner || event.poc) && <div className="op-small">Food Runner: {event.foodRunner || "Not assigned"} · POC: {event.poc || "Not assigned"}</div>}
        </div>
        <div className="op-line">
          {payload?.canAssignStaff && payload.record?.status !== "submitted" ? (
            <button type="button" className={staff ? "op-person" : "op-assign"} ref={trigger}
              aria-label={staff ? "Edit assigned staff: " + staff : "Assign Staff"}
              aria-expanded={editing} aria-controls={editing ? "workspace-team" : undefined}
              onClick={() => setEditing(!editing)}>
              {staff ? <><span className="op-avatar" aria-hidden>{initials}</span>{staff}<Pencil aria-hidden /></> : <><UserPlus aria-hidden />Assign Staff</>}
            </button>
          ) : staff && <span>{staff}</span>}
          <button className="op-outline" type="button" onClick={() => { if (beforeNavigate?.() !== false) switchEvent(); }}>
            <ArrowLeftRight aria-hidden />Switch Event
          </button>
        </div>
      </div>
      {editing && payload?.canAssignStaff && payload.record?.status !== "submitted" && (
        <EventStaffingPicker id="workspace-team" eventId={event.eventId} date={event.date}
          onClose={closePicker} onSaved={() => { closePicker(); workspace?.refresh(); }} />
      )}
    </div>
  </section>;
}
