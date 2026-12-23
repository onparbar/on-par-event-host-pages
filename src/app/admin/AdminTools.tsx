import Link from "next/link";
import { useState } from "react";
import {
  Bell, Blocks, CalendarClock, ChefHat, ChevronRight, ClipboardList, FileText, FolderArchive,
  History, LayoutDashboard, ListChecks, Map, Monitor, PencilRuler, Settings, Users, Utensils,
} from "lucide-react";
import type { AdminEventCompleteness } from "@/lib/admin-operations";
import { formatEventDate } from "@/lib/event-format";
import styles from "./AdminDashboard.module.css";

export type AdminTab = "readiness" | "tools" | "settings" | "history" | "completed" | "assets" | "archived-itineraries";
type SelectTab = (view: AdminTab) => void;

const pages = [
  ["readiness", "Overview", LayoutDashboard],
  ["tools", "Tools", Blocks],
  ["history", "Edit history", History],
  ["settings", "Settings", Settings],
] as const;

export function AdminNavigation({ active, onSelect }: { active: AdminTab; onSelect: SelectTab }) {
  const current = pages.some(([key]) => key === active) ? active : "tools";
  return <nav className={styles.nav} aria-label="Admin navigation">
    {pages.map(([key, label, Icon]) => <button key={key} type="button" aria-current={current === key ? "page" : undefined}
      onClick={() => onSelect(key)}><Icon aria-hidden />{label}</button>)}
  </nav>;
}

const tools = [
  ["Event management", [
    ["Floor plans", Map, "/admin/floor-plans"],
    ["Staff assignments", Users, "/admin/staffing"],
    ["Entertainment", CalendarClock, "/entertainment-schedules"],
    ["Edit itineraries", ClipboardList, "/admin/itineraries"],
    ["Contracts", FileText, "contracts"],
  ]],
  ["Kitchen & service", [
    ["Kitchen sheets", ChefHat, "/kitchen"],
    ["Add-ons & refills", Utensils, "/event-host-addons"],
    ["GoTab kitchen dispatch", Monitor, "/admin/integrations/gotab"],
    ["Completed checklists", ListChecks, "completed"],
  ]],
  ["Administration", [
    ["Staff reminders & connections", Bell, "settings"],
    ["Edit history", History, "history"],
    ["Asset Editor", PencilRuler, "assets"],
    ["Past itineraries", FolderArchive, "archived-itineraries"],
  ]],
] as const;

export function AdminTools({ onSelect, events }: { onSelect: SelectTab; events: AdminEventCompleteness[] }) {
  const [contracts, setContracts] = useState(false);
  return <div className={styles.tools}>
    {tools.map(([group, links]) => <section key={group} className={styles.panel}>
      <h2>{group}</h2>
      {links.map(([name, Icon, target]) => {
        const content = <><span className={styles.stamp}><Icon aria-hidden /></span>{name}<ChevronRight aria-hidden /></>;
        if (target === "contracts") return <div key={name}>
          <button type="button" onClick={() => setContracts(!contracts)} aria-expanded={contracts}>{content}</button>
          {contracts && <div className={styles.contracts}>
            <small>Events in the selected overview dates</small>
            {events.map(event => <Link key={event.eventId} prefetch={false}
              href={`/contract?date=${event.date}&eventId=${event.eventId}`}>
              {event.eventName} · {formatEventDate(event.date)}
            </Link>)}
            <button type="button" onClick={() => onSelect("readiness")}>Choose other dates</button>
          </div>}
        </div>;
        return target.startsWith("/")
          ? <Link key={name} prefetch={false} href={target}>{content}</Link>
          : <button key={name} type="button" onClick={() => onSelect(target as AdminTab)}>{content}</button>;
      })}
    </section>)}
  </div>;
}
