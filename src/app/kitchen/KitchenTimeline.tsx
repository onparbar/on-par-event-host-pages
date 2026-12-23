"use client";

import { ChefHat, CookingPot, Flag, Flame, Timer } from "lucide-react";
import { useEffect, useState } from "react";
import { appetizerDropReminder, kitchenLocalMinute } from "@/lib/kitchen/appetizer-drop";
import { minutesUntil } from "@/lib/kitchen/focus";
import { kitchenEventInterval } from "@/lib/kitchen/lifecycle";
import { KITCHEN_TIME_ZONE, type KitchenChecklist } from "@/lib/kitchen/types";
import styles from "./KitchenTimeline.module.css";

const clock = new Intl.DateTimeFormat("en-US", { timeZone: KITCHEN_TIME_ZONE, hour: "numeric", minute: "2-digit" });
const date = new Intl.DateTimeFormat("en-US", { timeZone: KITCHEN_TIME_ZONE, month: "short", day: "numeric" });

function scheduledMinute(value: string | null, eventDate: string) {
  // Prep and ready timestamps can belong to the day before an event.
  const localDate = value?.match(/^\d{4}-\d{2}-\d{2}(?=T)/)?.[0] ?? eventDate;
  return kitchenEventInterval({ localDate, startTime: value, endTime: null }).startAt;
}

function displayTime(at: number | null, eventDate: string) {
  if (at === null) return "Needs review";
  const otherDay = !kitchenLocalMinute(at).startsWith(eventDate);
  return (otherDay ? date.format(at) + " · " : "") + clock.format(at);
}

export function kitchenReadyByLabel({ timing, event }: KitchenChecklist) {
  return displayTime(scheduledMinute(timing.foodReadyBy, event.localDate), event.localDate);
}

function countdown(minutes: number, at: number) {
  if (minutes >= 1440) return date.format(at);
  if (minutes >= 60) return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
  return minutes > 0 ? `${minutes} min` : "Now";
}

export function kitchenTimelineState(checklist: KitchenChecklist, now: Date) {
  const { event, timing } = checklist;
  const { startAt, endAt } = kitchenEventInterval({ ...event, startTime: event.startTime ?? timing.startTime });
  const drop = appetizerDropReminder(checklist);
  const steps = [
    { label: "Earliest prep", icon: ChefHat, at: scheduledMinute(timing.earliestPrepTime, event.localDate) },
    ...(drop ? [{ label: "Drop appetizers", icon: Flame, at: scheduledMinute(drop.scheduledAt, event.localDate) }] : []),
    { label: "Ready by", icon: CookingPot, at: scheduledMinute(timing.foodReadyBy, event.localDate) },
    { label: "Event starts", icon: Flag, at: startAt },
  ];
  const result = (value: string, label: string, next: number | null = null) => ({
    value, label, steps: steps.map(step => ({ ...step, time: displayTime(step.at, event.localDate), current: step.at !== null && step.at === next })),
  });
  if (startAt === null || checklist.warnings.some(w => w.code === "INVALID_EVENT_DATE")) {
    return result("Needs review", "Event timing");
  }
  if (endAt !== null && endAt > startAt && now.getTime() >= endAt) return result("Ended", displayTime(endAt, event.localDate));
  // Contract drop overrides can follow the start time. Pick the next actual minute.
  const upcoming = steps.flatMap(({ label, at }) => {
    const minutes = minutesUntil(at, now);
    return at !== null && minutes !== null && minutes >= 0 ? [{ label, at, minutes }] : [];
  }).sort((a, b) => a.at - b.at);
  const next = upcoming[0];
  if (next) {
    const tasks = upcoming.filter(step => step.at === next.at).map(step => step.label);
    return result(countdown(next.minutes, next.at), tasks.join(" · "), next.at);
  }
  if (endAt === null || endAt <= startAt) return result("Started", "End needs review");
  return result("In progress", "Ends at " + displayTime(endAt, event.localDate));
}

export function KitchenTimeline({ checklist }: { checklist: KitchenChecklist }) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    let timer: number;
    function tick() {
      window.clearTimeout(timer);
      const time = new Date();
      setNow(time);
      timer = window.setTimeout(tick, 60_000 - time.getTime() % 60_000);
    }
    tick();
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, []);

  const { steps, value, label } = kitchenTimelineState(checklist, now);
  return <section className={styles.timeline} aria-label="Preparation timeline">
    <div className={styles.steps}>
      {steps.map(({ label, time, current, icon: Icon }) => (
        <div key={label} aria-current={current ? "step" : undefined}>
          <Icon aria-hidden="true" />
          <span>{label}<strong>{time}</strong></span>
        </div>
      ))}
    </div>
    <div className={styles.countdown} aria-live="polite" aria-atomic="true">
      <Timer aria-hidden="true" /><span><strong>{value}</strong>{label}</span>
    </div>
  </section>;
}
