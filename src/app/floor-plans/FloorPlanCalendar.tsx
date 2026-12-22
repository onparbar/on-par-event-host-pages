import { useEffect, useState } from "react";
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import { addCalendarDays, formatFullDate } from "@/lib/entertainment/time";
import styles from "./StaffFloorPlans.module.css";

const short = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "America/New_York" });
const weekdays = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const weekCount = 6;

function monday(day: string) {
  return addCalendarDays(day, -((new Date(day + "T12:00:00Z").getUTCDay() + 6) % 7));
}

function label(day: string) {
  return short.format(new Date(day + "T12:00:00Z"));
}

export default function FloorPlanCalendar({ today, date, plans, notes, onChoose }: {
  today: string; date?: string; plans: Set<string>; notes: Set<string>; onChoose: (day: string) => void;
}) {
  const selected = monday(date ?? today);
  const current = monday(today);
  const size = weekCount * 7;
  const [start, setStart] = useState(() => selected < current ? addCalendarDays(selected, 7 - size) :
    selected >= addCalendarDays(current, size) ? selected : current);
  const [open, setOpen] = useState<string | null>(selected);
  const [mobileOpen, setMobileOpen] = useState(false);
  const end = addCalendarDays(start, size - 1);
  const years = start.slice(0, 4) === end.slice(0, 4) ? start.slice(0, 4) : start.slice(0, 4) + " – " + end.slice(0, 4);

  useEffect(() => {
    setStart(first => selected < first || selected >= addCalendarDays(first, size) ? selected : first);
    setOpen(selected);
    setMobileOpen(false);
  }, [date, selected, size]);

  function move(days: number) {
    const first = addCalendarDays(start, days);
    setStart(first);
    setOpen(selected >= first && selected < addCalendarDays(first, size) ? selected : null);
  }
  function choose(day: string) {
    setMobileOpen(false);
    if (day === date) {
      setStart(selected < start || selected > end ? selected : start);
      setOpen(selected);
    } else onChoose(day);
  }

  return <nav className={styles.calendar} aria-label="Floor plan calendar">
    <button className={styles.mobileToggle} type="button" aria-expanded={mobileOpen} aria-controls="plan-weeks"
      onClick={() => setMobileOpen(!mobileOpen)}><CalendarDays />Browse by week<ChevronDown /></button>
    <div id="plan-weeks" className={styles.weeks} data-open={mobileOpen}>
      <div className={styles.calendarTitle}>
        <h2><CalendarDays />Calendar</h2>
        <button type="button" onClick={() => choose(today)}>Today</button>
      </div>
      <div className={styles.years}>
        <button type="button" aria-label="Earlier weeks" onClick={() => move(-size)}><ChevronLeft /></button>
        <strong aria-live="polite">{years}</strong>
        <button type="button" aria-label="Later weeks" onClick={() => move(size)}><ChevronRight /></button>
      </div>
      {Array.from({ length: weekCount }, (_, i) => {
        const first = addCalendarDays(start, 7 * i);
        const days = weekdays.map((_, j) => addCalendarDays(first, j));
        const count = days.filter(d => plans.has(d)).length;
        const expanded = open === first;
        return <div key={first} className={styles.week}>
          <button type="button" className={styles.weekToggle} aria-controls={"days-" + first}
            aria-expanded={expanded} onClick={() => setOpen(expanded ? null : first)}>
            {expanded ? <ChevronDown /> : <ChevronRight />}
            {label(first)} – {label(days[6])}
            {count > 0 && <small>{count} {count === 1 ? "plan" : "plans"}</small>}
          </button>
          <div id={"days-" + first} hidden={!expanded}>
            {expanded && days.map((day, j) => {
              const tag = plans.has(day) ? "Plan" : notes.has(day) ? "Notes" : "";
              return <button key={day} className={styles.day} type="button"
                aria-label={formatFullDate(day) + (tag ? " · " + tag : "")}
                aria-current={day === today ? "date" : undefined} aria-pressed={day === date}
                onClick={() => choose(day)}>
                <span>{weekdays[j]}</span>{label(day)}
                {tag && <small>{tag}</small>}
              </button>;
            })}
          </div>
        </div>;
      })}
    </div>
  </nav>;
}
