"use client";

import Image from "next/image";
import Link, { useLinkStatus } from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { Armchair, ChevronDown, Clock3, FileText, Gamepad2, House, LayoutDashboard, ListChecks, Map, Utensils } from "lucide-react";
import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { formatEventDate } from "@/lib/event-format";
import { useEventContext } from "./EventContext";
import { ConnectivityBanner } from "./ConnectivityBanner";
import { eventSelectionHref, isStaffWorkspaceRoute, STAFF_OVERVIEW, STAFF_WORKSPACE_NAVIGATION } from "@/lib/operations/staff-workspace";
import { StaffEventHeading } from "./StaffEventHeading";
import { EventWorkspaceReminders } from "./EventWorkspace";
import { operationalEventRequestHref } from "@/lib/operations/event-context";

const PORTAL_NAVIGATION = [
  { href: "/", label: "Home" },
  { href: "/floor-plans", label: "Floor Plans" },
  { href: "/entertainment-schedules", label: "Entertainment" },
  { href: "/itineraries", label: "Itineraries" },
  { href: "/checklists", label: "Checklists" },
  { href: "/set-up", label: "Set Up" },
  { href: "/event-host-addons", label: "Add-Ons" },
  { href: "/vip-check-in", label: "VIP CHECK-IN" },
  { href: "/kitchen", label: "Kitchen" },
  { href: "/admin", label: "Admin" },
] as const;

type PortalHeaderProps = {
  actions?: ReactNode;
  navigation?: ReactNode;
  allowFullscreen?: boolean;
  beforeNavigate?: () => boolean;
  blocked?: boolean;
  onLock?: () => void;
  sectionSubtitle: string;
  sectionTitle: string;
  showEventContext?: boolean;
};

function isActiveRoute(pathname: string, href: string) {
  return href === "/"
    ? pathname === href
    : pathname === href || pathname.startsWith(`${href}/`);
}

function PortalLinkPending() {
  const { pending } = useLinkStatus();
  return pending ? <span className="portal-link-pending" role="status">Opening…</span> : null;
}

export function PortalNavigation({
  beforeNavigate,
  mobile = false,
  onCurrentTab,
  eventScope,
}: {
  beforeNavigate?: () => boolean;
  mobile?: boolean;
  onCurrentTab?: () => void;
  eventScope?: { eventId: string; date: string };
}) {
  const pathname = usePathname();
  const { eventHref, requestedDate, selectedEvent } = useEventContext();

  function destination(path: string) {
    if (path === "/set-up") return path;
    if (path === "/floor-plans") return operationalEventRequestHref(path, null, eventScope?.date ?? requestedDate ?? selectedEvent?.date ?? null);
    return eventScope ? operationalEventRequestHref(path, eventScope.eventId, eventScope.date) : eventHref(path);
  }

  return (
    <nav
      aria-label={mobile ? "Mobile portal navigation" : "Portal navigation"}
      className={mobile ? "portal-mobile-navigation" : "portal-navigation"}
    >
      {PORTAL_NAVIGATION.map((item) => {
        const active = isActiveRoute(pathname, item.href);
        return (
          <Link
            aria-current={active ? "page" : undefined}
            className={active ? "is-active" : undefined}
            href={destination(item.href)}
            key={item.href}
            onNavigate={(event) => {
              if (beforeNavigate?.() === false) event.preventDefault();
              else if (active) onCurrentTab?.();
            }}
          >
            {item.label}
            <PortalLinkPending />
          </Link>
        );
      })}
    </nav>
  );
}

export function PortalHeader({
  actions,
  navigation,
  allowFullscreen = false,
  beforeNavigate,
  blocked = false,
  onLock,
  sectionSubtitle,
  sectionTitle,
  showEventContext = true,
}: PortalHeaderProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const headerRef = useRef<HTMLElement>(null);
  const pathname = usePathname();
  const { selectedEvent, requestedEventId, preferredEventId, ready, clearEvent, switchEvent, eventHref } = useEventContext();
  const inWorkspace = isStaffWorkspaceRoute(pathname) && Boolean(selectedEvent || requestedEventId) && (pathname !== "/floor-plans" || requestedEventId);
  const staffHeader = showEventContext && (pathname === "/" || inWorkspace);

  // Keep the destination link (and its pending feedback) visible until navigation commits.
  useEffect(() => setMenuOpen(false), [pathname]);

  useEffect(() => {
    const header = headerRef.current;
    const shell = header?.closest<HTMLElement>(".portal-shell");
    if (!header || !shell || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => shell.style.setProperty("--event-header-height", `${header.getBoundingClientRect().height}px`));
    observer.observe(header);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    function updateFullscreenState() {
      setFullscreen(Boolean(document.fullscreenElement));
    }

    document.addEventListener("fullscreenchange", updateFullscreenState);
    return () =>
      document.removeEventListener(
        "fullscreenchange",
        updateFullscreenState,
      );
  }, []);

  async function toggleFullscreen() {
    if (document.fullscreenElement) {
      await document.exitFullscreen();
      return;
    }
    await document.documentElement.requestFullscreen();
  }

  return (
    <>
    <header
      aria-hidden={blocked ? true : undefined}
      className={staffHeader ? "portal-header staff-header" : "portal-header"}
      inert={blocked ? true : undefined}
      ref={headerRef}
    >
      <Link className="portal-brand" href="/" onNavigate={(event) => {
        if (beforeNavigate?.() === false) event.preventDefault();
        else if (selectedEvent) { event.preventDefault(); switchEvent(); }
      }}>
        <Image
          alt="On Par Entertainment"
          className="portal-brand-logo"
          height={83}
          priority
          src="/brand/on-par-logo-white-transparent.png"
          width={162}
        />
        <span className="portal-brand-copy">
          <strong>{staffHeader ? "Event Host" : sectionTitle}</strong>
          {!staffHeader && <span>{sectionSubtitle}</span>}
        </span>
      </Link>

      {navigation ?? <PortalNavigation beforeNavigate={beforeNavigate} />}
      {staffHeader && <nav aria-label="Staff views" className="staff-views">
        <Link aria-current={pathname === "/" ? "page" : undefined}
          href={eventSelectionHref(selectedEvent?.date ?? "")}
          onNavigate={(event) => { if (beforeNavigate?.() === false) event.preventDefault(); }}>
          <House size={17} aria-hidden />Home
        </Link>
        {selectedEvent || requestedEventId ? (
          <Link aria-current={inWorkspace ? "page" : undefined} href={eventHref(STAFF_OVERVIEW)}
            onNavigate={(event) => { if (beforeNavigate?.() === false) event.preventDefault(); }}>
            <LayoutDashboard size={17} aria-hidden />Event workspace
          </Link>
        ) : <a href="#staff-events"><LayoutDashboard size={17} aria-hidden />Event workspace</a>}
      </nav>}

      <div className="portal-header-actions">
        {actions}
        {allowFullscreen ? (
          <button
            className="portal-header-button portal-fullscreen-button"
            onClick={() => void toggleFullscreen()}
            type="button"
          >
            {fullscreen ? "Exit full screen" : "Full screen"}
          </button>
        ) : null}
        {onLock ? (
          <button
            className="portal-header-button"
            onClick={onLock}
            type="button"
          >
            Lock
          </button>
        ) : null}
        <button
          aria-expanded={menuOpen}
          aria-label="Toggle portal navigation"
          className="portal-menu-button"
          onClick={() => setMenuOpen((current) => !current)}
          type="button"
        >
          <span aria-hidden="true">{menuOpen ? "×" : "☰"}</span>
          <span>Menu</span>
        </button>
      </div>

      {menuOpen ? (
        <div className="portal-mobile-panel">
          <PortalNavigation
            beforeNavigate={beforeNavigate}
            mobile
            onCurrentTab={() => setMenuOpen(false)}
          />
        </div>
      ) : null}
    </header>
    {!blocked ? <ConnectivityBanner /> : null}
    {inWorkspace && showEventContext && ready && selectedEvent && !blocked ? (
      <StaffEventHeading key={selectedEvent.date + ":" + selectedEvent.eventId} event={selectedEvent} beforeNavigate={beforeNavigate} />
    ) : showEventContext && pathname !== "/" && !pathname.startsWith("/admin") && (pathname !== "/floor-plans" || requestedEventId) && !blocked && ready && (selectedEvent || preferredEventId) ? (
      <section aria-label="Selected event workspace" className="portal-event-context">
        <div>
          <span className="portal-event-context-label">Selected event</span>
          <strong>{selectedEvent?.eventName ?? "Requested event is not available in this view"}</strong>
          {selectedEvent ? <span>{formatEventDate(selectedEvent.date)} · {selectedEvent.time || "Time needs review"} · {selectedEvent.guestCount || "Guest count needs review"}{selectedEvent.guestCount ? " guests" : ""} · {selectedEvent.area || "Reserved area needs review"}</span> : <span>Select the matching party before making changes. A different event has not been substituted.</span>}
          {selectedEvent?.foodRunner || selectedEvent?.poc ? <span>Food Runner: {selectedEvent.foodRunner || "Not assigned"} · POC: {selectedEvent.poc || "Not assigned"}</span> : null}
        </div>
        <div className="portal-event-context-actions">
          <button className="secondary" onClick={() => { if (beforeNavigate?.() !== false) (selectedEvent ? switchEvent : clearEvent)(); }} type="button">Switch Event</button>
        </div>
      </section>
    ) : null}
    </>
  );
}

export function PortalFrame({
  beforeNavigate,
  children,
  className = "",
}: {
  beforeNavigate?: () => boolean;
  children: ReactNode;
  className?: string;
}) {
  const pathname = usePathname();
  const { selectedEvent, requestedEventId, ready, switchEvent } = useEventContext();
  const workspace = Boolean(ready && selectedEvent && isStaffWorkspaceRoute(pathname) && (pathname !== "/floor-plans" || requestedEventId));
  const shellRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const shell = shellRef.current;
    if (!workspace || !shell || typeof ResizeObserver === "undefined") return;
    let observed: HTMLElement[] = [];
    const updateSidebarOffset = () => {
      const height = observed.reduce((total, element) => total + element.getBoundingClientRect().height, 0);
      shell.style.setProperty("--staff-sidebar-top", `${Math.ceil(height)}px`);
    };
    const observer = new ResizeObserver(updateSidebarOffset);
    const observeHeader = () => {
      for (const element of observed) observer.unobserve(element);
      observed = Array.from(shell.querySelectorAll<HTMLElement>(":scope > .portal-header, :scope > .portal-event-context"));
      for (const element of observed) observer.observe(element);
      updateSidebarOffset();
    };
    observeHeader();
    // A modal temporarily removes the event strip; remeasure when it returns.
    const mutations = new MutationObserver(observeHeader);
    mutations.observe(shell, { childList: true });
    return () => { observer.disconnect(); mutations.disconnect(); };
  }, [workspace]);
  return (
    <div className={`portal-shell${workspace ? " staff-event-workspace" : ""}${className ? ` ${className}` : ""}`} ref={shellRef}>
      {children}
      {workspace ? <aside aria-label="Event workspace sidebar" className="staff-workspace-sidebar">
        <StaffWorkspaceNavigation beforeNavigate={beforeNavigate} />
        <EventWorkspaceReminders />
        <button className="staff-all-operations" onClick={() => { if (beforeNavigate?.() !== false) switchEvent(); }} type="button">All operations</button>
      </aside> : null}
    </div>
  );
}

const workspaceIcons = {
  [STAFF_OVERVIEW]: LayoutDashboard, "/checklists": ListChecks, "/contract": FileText,
  "/floor-plans": Map, "/set-up": Armchair, "/itineraries": Clock3,
  "/entertainment-schedules": Gamepad2, "/event-host-addons": Utensils,
};

export function StaffWorkspaceNavigation({ beforeNavigate }: { beforeNavigate?: () => boolean }) {
  const pathname = usePathname();
  const query = useSearchParams();
  const active = pathname === "/checklists" && query.get("view") === "overview" ? STAFF_OVERVIEW : pathname;
  const [expanded, setExpanded] = useState(false);
  const { eventHref } = useEventContext();
  function tool({ href, label }: (typeof STAFF_WORKSPACE_NAVIGATION)[number]) {
    const Icon = workspaceIcons[href];
    return <Link aria-current={active === href ? "page" : undefined}
      className={active === href ? "is-active" : undefined} href={eventHref(href)} key={href}
      prefetch={false} onNavigate={(event) => {
        if (beforeNavigate?.() === false) event.preventDefault();
        else setExpanded(false);
      }}><Icon aria-hidden size={17} />{label}<PortalLinkPending /></Link>;
  }
  const otherTool = STAFF_WORKSPACE_NAVIGATION.slice(2).find((item) => item.href === active);
  return <nav aria-label="My event workspace" className="staff-workspace-navigation" data-expanded={expanded}>
    {STAFF_WORKSPACE_NAVIGATION.slice(0, 2).map(tool)}
    <button className={otherTool ? "is-active" : undefined} type="button" aria-expanded={expanded}
      onClick={() => setExpanded(!expanded)}>{expanded ? "Less" : "More"}<ChevronDown aria-hidden size={16} /></button>
    {STAFF_WORKSPACE_NAVIGATION.slice(2).map(tool)}
  </nav>;
}

export function PortalZoomControls({
  label,
  maximum,
  minimum,
  onChange,
  resetValue,
  step,
  value,
}: {
  label: string;
  maximum: number;
  minimum: number;
  onChange: (value: number) => void;
  resetValue: number;
  step: number;
  value: number;
}) {
  return (
    <div aria-label={label} className="portal-zoom-controls" role="group">
      <button
        aria-label={`${label}: zoom out`}
        className="portal-header-button"
        disabled={value <= minimum}
        onClick={() => onChange(Math.max(minimum, value - step))}
        type="button"
      >
        −
      </button>
      <button
        aria-label={`Reset ${label.toLowerCase()} from ${value}% to ${resetValue}%`}
        className="portal-header-button portal-zoom-value"
        disabled={value === resetValue}
        onClick={() => onChange(resetValue)}
        type="button"
      >
        {value}%
      </button>
      <button
        aria-label={`${label}: zoom in`}
        className="portal-header-button"
        disabled={value >= maximum}
        onClick={() => onChange(Math.min(maximum, value + step))}
        type="button"
      >
        +
      </button>
    </div>
  );
}

export function PortalShell({
  actions,
  navigation,
  allowFullscreen,
  beforeNavigate,
  blocked,
  children,
  className = "",
  mainClassName = "",
  onLock,
  sectionSubtitle,
  sectionTitle,
}: PortalHeaderProps & {
  children: ReactNode;
  className?: string;
  mainClassName?: string;
}) {
  return (
    <PortalFrame beforeNavigate={beforeNavigate} className={className}>
      <PortalHeader
        actions={actions}
        navigation={navigation}
        allowFullscreen={allowFullscreen}
        beforeNavigate={beforeNavigate}
        blocked={blocked}
        onLock={onLock}
        sectionSubtitle={sectionSubtitle}
        sectionTitle={sectionTitle}
      />
      <main
        className={`portal-main${mainClassName ? ` ${mainClassName}` : ""}`}
        id={mainClassName?.includes("portal-home-page") ? "staff-events" : undefined}
      >
        {children}
      </main>
    </PortalFrame>
  );
}

export function PortalPageHeader({
  aside,
  description,
  eyebrow,
  title,
}: {
  aside?: ReactNode;
  description: string;
  eyebrow: string;
  title: string;
}) {
  return (
    <section className="portal-page-header">
      <div>
        <span className="portal-eyebrow">{eyebrow}</span>
        <h1>{title}</h1>
        <p>{description}</p>
      </div>
      {aside ? <div className="portal-page-header-aside">{aside}</div> : null}
    </section>
  );
}

export function PortalCard({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`portal-card${className ? ` ${className}` : ""}`}>
      {children}
    </section>
  );
}

export function PortalStatusBadge({
  children,
  tone = "neutral",
}: {
  children: ReactNode;
  tone?: "neutral" | "success" | "warning" | "danger";
}) {
  return (
    <span className={`portal-status-badge is-${tone}`}>{children}</span>
  );
}

export function PortalState({
  description,
  icon,
  title,
}: {
  description: string;
  icon: string;
  title: string;
}) {
  return (
    <section className="portal-state-card">
      <span aria-hidden="true" className="portal-state-icon">
        {icon}
      </span>
      <h2>{title}</h2>
      <p>{description}</p>
    </section>
  );
}

export function PortalAccessGate({
  description,
  passphrase = false,
  productLabel,
  submitLabel,
  title,
}: {
  description: string;
  passphrase?: boolean;
  productLabel: string;
  submitLabel: string;
  title: string;
}) {
  const [pin, setPin] = useState("");
  const [state, setState] = useState<"idle" | "submitting" | "error">(
    "idle",
  );
  const [error, setError] = useState("");
  const inputId = `portal-pin-${productLabel
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")}`;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setState("submitting");
    setError("");

    try {
      const response = await fetch("/api/admin-session", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(passphrase ? { passphrase: pin } : { pin }),
      });
      if (!response.ok) {
        const payload = (await response.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(payload?.error || "Unable to unlock Event Host.");
      }
      window.location.reload();
    } catch (submitError) {
      setState("error");
      setError(
        submitError instanceof Error
          ? submitError.message
          : "Unable to unlock Event Host.",
      );
    }
  }

  return (
    <main className="portal-auth-shell">
      <section
        aria-labelledby={`${inputId}-title`}
        className="portal-auth-card"
      >
        <div className="portal-auth-brand">
          <Image
            alt="On Par Entertainment"
            className="portal-auth-logo"
            height={154}
            priority
            src="/brand/on-par-logo-white-transparent.png"
            width={300}
          />
          <p>{productLabel}</p>
        </div>
        <div className="portal-auth-form-wrap">
          <span className="portal-eyebrow">Protected operations portal</span>
          <h1 id={`${inputId}-title`}>{title}</h1>
          <p>{description}</p>
          <form className="portal-auth-form" onSubmit={handleSubmit}>
            <label htmlFor={inputId}>{passphrase ? "Admin passphrase" : "Event Host PIN"}</label>
            <input
              aria-describedby={error ? `${inputId}-error` : undefined}
              autoComplete={passphrase ? "current-password" : "one-time-code"}
              autoFocus
              id={inputId}
              inputMode={passphrase ? "text" : "numeric"}
              maxLength={passphrase ? 256 : 4}
              onChange={(event) =>
                setPin(
                  passphrase ? event.target.value : event.target.value.replace(/\D/g, "").slice(0, 4),
                )
              }
              minLength={4}
              pattern={passphrase ? undefined : "[0-9]{4}"}
              type="password"
              value={pin}
            />
            <button
              disabled={(passphrase ? pin.length < 16 && !/^\d{4}$/.test(pin) : pin.length !== 4) || state === "submitting"}
              type="submit"
            >
              {state === "submitting" ? "Checking…" : submitLabel}
            </button>
            {error ? (
              <p
                className="portal-form-error"
                id={`${inputId}-error`}
                role="alert"
              >
                {error}
              </p>
            ) : null}
          </form>
          <Link className="portal-back-link" href="/">
            Back to Event Host
          </Link>
        </div>
      </section>
    </main>
  );
}
