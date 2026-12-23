"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import EditableAssetSection from "@/app/_components/EditableAssetSection";
import AdminFloorPlanAssets from "./AdminFloorPlanAssets";
import {
  PortalShell,
  PortalStatusBadge,
} from "@/app/_components/PortalShell";
import type { ChecklistRecord } from "@/lib/checklist-model";
import CompletedChecklists, { type ChecklistEventSummary } from "./CompletedChecklists";
import { AdminHistory, AdminSettings } from "./AdminRecords";
import { AdminOperationsReview } from "./AdminOverview";
import { AdminNavigation, AdminTools, type AdminTab } from "./AdminTools";
import { ChevronLeft, Plug } from "lucide-react";
import styles from "./AdminDashboard.module.css";
import type { AdminState } from "@/lib/admin-types";
import type {
  AdminContractEvidence,
  AdminOperationsPayload,
} from "@/lib/admin-operations";
import { formatEventDate } from "@/lib/event-format";
import type { ItineraryAsset } from "@/lib/event-plans/types";

export { AdminOperationsReview };
export { AutomaticChecklistSubmission, ChecklistCloseoutWarnings, completedChecklistEventName } from "./CompletedChecklists";

type AdminDateAsset = {
  date: string;
  label: string;
  image: string;
  events: string[];
  source?: string;
};

type AdminClientProps = {
  connections?: { name: string; detail: string; status: string }[];
  archivedItineraries: ItineraryAsset[];
  checklistEventSummaries: ChecklistEventSummary[];
  entertainmentSchedules: AdminDateAsset[];
  floorPlans: AdminDateAsset[];
  initialState: AdminState;
  initialUpdatedAt?: string | null;
  localPreview: boolean;
  operations: AdminOperationsPayload;
  records: ChecklistRecord[];
  today: string;
};

type EvidenceState = "idle" | "loading" | "ready" | "error";

function itineraryMonthKey(date: string) {
  return date.slice(0, 7);
}

function itineraryMonthLabel(monthKey: string) {
  const parsed = new Date(`${monthKey}-01T12:00:00`);
  return Number.isNaN(parsed.getTime())
    ? monthKey
    : new Intl.DateTimeFormat("en-US", {
        month: "long",
        year: "numeric",
        timeZone: "America/New_York",
      }).format(parsed);
}

export default function AdminClient({
  connections = [],
  archivedItineraries,
  checklistEventSummaries,
  entertainmentSchedules,
  floorPlans,
  initialState,
  initialUpdatedAt = null,
  localPreview,
  operations,
  records,
  today,
}: AdminClientProps) {
  const [activeTab, setActiveTab] = useState<AdminTab>("readiness");
  useEffect(() => {
    const openLink = () => {
      if (window.location.hash === "#completed") setActiveTab("completed");
    };
    openLink();
    window.addEventListener("hashchange", openLink);
    return () => window.removeEventListener("hashchange", openLink);
  }, []);
  useEffect(() => { window.scrollTo?.(0, 0); }, [activeTab]);
  const [review, setReview] = useState(operations);
  const [sessionChanges, setSessionChanges] = useState<{ label: string; detail: string; at: string; href?: string }[]>([]);
  function logChange(label: string, detail: string, href?: string) {
    const at = new Date().toISOString();
    setSessionChanges(current => [{ label, detail, at, href }, ...current]);
  }
  const [assetEditorMode, setAssetEditorMode] = useState<
    "entertainment" | "floor-plans"
  >("floor-plans");
  const [adminState, setAdminState] = useState<AdminState>(initialState);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [saveError, setSaveError] = useState("");
  const savedRevisionRef = useRef(initialUpdatedAt);
  const saveQueueRef = useRef(Promise.resolve());
  const saveBlockedRef = useRef(false);
  const savedStateRef = useRef(JSON.stringify(initialState));
  const draftStateRef = useRef(JSON.stringify(adminState));
  const pendingSavesRef = useRef(0);
  const allowUnloadRef = useRef(false);
  draftStateRef.current = JSON.stringify(adminState);
  const [evidenceEventId, setEvidenceEventId] = useState<number | null>(null);
  const [evidence, setEvidence] = useState<AdminContractEvidence | null>(null);
  const [evidenceState, setEvidenceState] = useState<EvidenceState>("idle");
  const [checklistRecords, setChecklistRecords] = useState(records);
  const [unsubmitEventId, setUnsubmitEventId] = useState<number | null>(null);
  const [unsubmitError, setUnsubmitError] = useState<string | null>(null);
  const closeEvidenceDrawer = useCallback(() => setEvidenceEventId(null), []);

  const submittedRecords = checklistRecords
    .filter((record) => record.status === "submitted" && record.eventId !== 99990001)
    .sort((left, right) => (right.submittedAt || "").localeCompare(left.submittedAt || ""));

  const archivedItineraryMonths = Array.from(
    archivedItineraries.reduce((groups, item) => {
      const key = itineraryMonthKey(item.date);
      const current = groups.get(key) ?? [];
      current.push(item);
      groups.set(key, current);
      return groups;
    }, new Map<string, ItineraryAsset[]>()),
  ).sort(([left], [right]) => right.localeCompare(left));

  async function unsubmitChecklist(eventId: number) {
    setUnsubmitEventId(eventId);
    setUnsubmitError(null);
    try {
      const response = await fetch(`/api/admin/checklists/${eventId}/unsubmit`, {
        method: "POST",
        headers: { "content-type": "application/json" },
      });
      const payload = (await response.json().catch(() => null)) as
        | { record?: ChecklistRecord; error?: string }
        | null;
      if (!response.ok || !payload?.record) {
        throw new Error(payload?.error || "Unable to un-submit checklist.");
      }
      logChange(payload.record.eventName || "Event " + eventId, "Checklist reopened");
      setChecklistRecords((current) =>
        current.map((record) =>
          record.eventId === eventId ? payload.record! : record,
        ),
      );
    } catch (error) {
      setUnsubmitError(error instanceof Error ? error.message : "Unable to un-submit checklist.");
    } finally {
      setUnsubmitEventId(null);
    }
  }

  useEffect(() => {
    if (saveBlockedRef.current) {
      return;
    }
    if (draftStateRef.current === savedStateRef.current && pendingSavesRef.current === 0) {
      setSaveState((current) => current === "saving" ? "saved" : current);
      return;
    }

    setSaveState("saving");
    const signature = JSON.stringify(adminState);
    const timeoutId = window.setTimeout(() => {
      pendingSavesRef.current++;
      saveQueueRef.current = saveQueueRef.current.then(async () => {
        try {
          if (saveBlockedRef.current) return;
          const response = await fetch("/api/admin-state", {
            method: "PUT",
            headers: {
              "content-type": "application/json",
            },
            body: JSON.stringify({
              state: adminState,
              expectedUpdatedAt: savedRevisionRef.current,
            }),
          });

          const payload = await response.json() as { error?: string; record?: ChecklistRecord };
          if (!response.ok || !payload.record) {
            if (response.status === 409) saveBlockedRef.current = true;
            throw new Error(payload.error ?? "Unable to save admin changes. Local edits are retained.");
          }
          savedRevisionRef.current = payload.record.updatedAt;
          savedStateRef.current = signature;
          setSaveState(draftStateRef.current === signature && pendingSavesRef.current === 1 ? "saved" : "saving");
        } catch (error) {
          setSaveError(error instanceof Error ? error.message : "Save failed; local edits retained.");
          setSaveState("error");
        } finally {
          pendingSavesRef.current--;
        }
      });
    }, 500);

    return () => window.clearTimeout(timeoutId);
  }, [adminState, initialState]);

  function hasUnsavedAdminChanges() {
    return pendingSavesRef.current > 0 || draftStateRef.current !== savedStateRef.current;
  }

  function beforeNavigate() {
    return !hasUnsavedAdminChanges() || window.confirm("Admin changes have not finished saving. Leave this page and discard unsaved changes?");
  }

  useEffect(() => {
    function beforeUnload(event: BeforeUnloadEvent) {
      if (allowUnloadRef.current || !hasUnsavedAdminChanges()) return;
      event.preventDefault();
      event.returnValue = "";
    }
    window.addEventListener("beforeunload", beforeUnload);
    return () => window.removeEventListener("beforeunload", beforeUnload);
  }, []);

  useEffect(() => {
    if (evidenceEventId === null) {
      setEvidence(null);
      setEvidenceState("idle");
      return;
    }
    const controller = new AbortController();
    setEvidence(null);
    setEvidenceState("loading");
    void (async () => {
      try {
        const response = await fetch(
          `/api/admin/events/${encodeURIComponent(evidenceEventId)}/evidence`,
          { cache: "no-store", signal: controller.signal },
        );
        const payload = (await response.json().catch(() => null)) as
          | (AdminContractEvidence & { error?: string })
          | null;
        if (!response.ok || !payload) {
          throw new Error(payload?.error || "Unable to load source evidence.");
        }
        setEvidence(payload);
        setEvidenceState("ready");
      } catch (error) {
        if (!(error instanceof DOMException && error.name === "AbortError")) {
          setEvidenceState("error");
        }
      }
    })();
    return () => controller.abort();
  }, [evidenceEventId]);

  async function handleLogout() {
    if (!beforeNavigate()) return;
    await fetch("/api/admin-session", { method: "DELETE" });
    allowUnloadRef.current = true;
    window.location.reload();
  }

  function archiveDate(date: string, nextArchived: boolean) {
    const schedule = entertainmentSchedules.find((item) => item.date === date);
    const eventIds = checklistEventSummaries
      .filter((item) => item.date === date)
      .map((item) => item.id);

    setAdminState((current) => {
      const archivedAssetKeys = new Set(current.archivedAssetKeys);
      const archivedEventIds = new Set(current.archivedEventIds);

      for (const key of [schedule?.image].filter(Boolean) as string[]) {
        if (nextArchived) {
          archivedAssetKeys.add(key);
        } else {
          archivedAssetKeys.delete(key);
        }
      }

      for (const eventId of eventIds) {
        if (nextArchived) {
          archivedEventIds.add(eventId);
        } else {
          archivedEventIds.delete(eventId);
        }
      }

      return {
        ...current,
        archivedAssetKeys: Array.from(archivedAssetKeys),
        archivedEventIds: Array.from(archivedEventIds),
      };
    });
  }

  return (
    <PortalShell
      beforeNavigate={beforeNavigate}
      className={styles.shell}
      mainClassName={styles.page}
      navigation={<AdminNavigation active={activeTab} onSelect={setActiveTab} />}
      onLock={() => void handleLogout()}
      blocked={evidenceEventId !== null}
      sectionSubtitle="Event Host"
      sectionTitle="Admin"
    >
      <div
        aria-hidden={evidenceEventId !== null ? true : undefined}
        className="admin-dashboard-content"
        inert={evidenceEventId !== null ? true : undefined}
        onClickCapture={(event) => {
          if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
          const link = (event.target as HTMLElement).closest("a[href]");
          if (link && link.getAttribute("target") !== "_blank" && !link.hasAttribute("download") && !beforeNavigate()) event.preventDefault();
        }}
      >
        {saveState !== "idle" && <div role="status">
          <PortalStatusBadge tone={saveState === "error" ? "danger" : saveState === "saving" ? "warning" : "success"}>{saveState}</PortalStatusBadge>
        </div>}
        {saveState === "error" ? <section className="checklist-meta-card" role="alert"><strong>{saveError}</strong><p>Your local edits have been retained. Review them before reloading.</p><button type="button" onClick={() => {
        if (window.confirm("Discard unsaved Admin changes and reload the latest saved state?")) { allowUnloadRef.current = true; window.location.reload(); }
      }}>Reload latest and review</button></section> : null}

        {localPreview ? (
          <section className="admin-local-preview-notice" role="status">
            <strong>Local preview</strong>
            <span>
              Readiness cards use the existing redacted Event Host records. Live Supabase and Tripleseat data are not being shown.
            </span>
          </section>
        ) : null}

        {activeTab !== "readiness" && (
          <div className={styles.heading}>
            <h1>{{ tools: "Admin tools", completed: "Completed checklists", assets: "Asset editor",
              "archived-itineraries": "Past itineraries", history: "Edit history", settings: "Settings" }[activeTab]}</h1>
            {["completed", "assets", "archived-itineraries"].includes(activeTab) &&
              <button className={styles.outline} type="button" onClick={() => setActiveTab("tools")}><ChevronLeft />All tools</button>}
          </div>
        )}
        <div hidden={activeTab !== "readiness"}>
          <AdminOperationsReview
            today={today}
            onViewSource={setEvidenceEventId}
            operations={review}
            onLoaded={setReview}
            onStaffSaved={(event) => logChange(event.eventName + " · Staff", "Assignment updated", "/?date=" + event.date)}
          />
        </div>
        {activeTab === "tools" ? (
          <AdminTools onSelect={setActiveTab} events={review.completeness} />
        ) : activeTab === "settings" ? (
          <AdminSettings connections={connections} onSaved={(from, to, previous, revision) => {
            if (savedRevisionRef.current === previous) savedRevisionRef.current = revision;
            logChange("Entertainment reminder", from + " min → " + to + " min");
          }} />
        ) : activeTab === "history" ? (
          <AdminHistory today={today} edits={adminState.itineraryEditsByEvent ?? {}} events={[...operations.completeness.map(e => ({ id: e.eventId, name: e.eventName })), ...checklistEventSummaries]} sessionChanges={sessionChanges} />
        ) : activeTab === "assets" ? (
          <>
            <section className="sheet-tab-strip" aria-label="Asset editor type">
              <button
                aria-pressed={assetEditorMode === "floor-plans"}
                className={`sheet-tab${assetEditorMode === "floor-plans" ? " active" : ""}`}
                onClick={() => setAssetEditorMode("floor-plans")}
                type="button"
              >
                Floor Plans
              </button>
              <button
                aria-pressed={assetEditorMode === "entertainment"}
                className={`sheet-tab${assetEditorMode === "entertainment" ? " active" : ""}`}
                onClick={() => setAssetEditorMode("entertainment")}
                type="button"
              >
                Entertainment Schedules
              </button>
            </section>
            {assetEditorMode === "floor-plans" ? (
              <AdminFloorPlanAssets
                archivedAssetKeys={adminState.archivedAssetKeys}
                assets={floorPlans}
                onOverlaysChange={(assetKey, overlays) =>
                  setAdminState((current) => ({
                    ...current,
                    overlaysByAsset: {
                      ...current.overlaysByAsset,
                      [assetKey]: overlays,
                    },
                  }))
                }
                overlaysByAsset={adminState.overlaysByAsset}
                today={today}
              />
            ) : (
              <>
                <section className="asset-section admin-section-card">
                  <h3>Entertainment Schedule Editor</h3>
                  <p className="meta">Published overlays from here appear on the employee entertainment schedule page without exposing editing controls there.</p>
                </section>
                {entertainmentSchedules.map((schedule) => {
                  const isEnded = schedule.date < today;
                  const isArchived = adminState.archivedAssetKeys.includes(schedule.image);
                  return (
                    <EditableAssetSection
                      archiveAction={
                        isEnded
                          ? {
                              label: isArchived ? "Restore Date Assets" : "Delete Ended Event Assets",
                              onClick: () => archiveDate(schedule.date, !isArchived),
                            }
                          : undefined
                      }
                      archived={isArchived}
                      asset={schedule}
                      helperNote={
                        isEnded ? "This archive control removes the ended date from published schedules, itineraries, and checklists." : undefined
                      }
                      key={`admin-schedule-${schedule.date}`}
                      onOverlaysChange={(overlays) =>
                        setAdminState((current) => ({
                          ...current,
                          overlaysByAsset: {
                            ...current.overlaysByAsset,
                            [schedule.image]: overlays,
                          },
                        }))
                      }
                      overlays={adminState.overlaysByAsset[schedule.image] ?? []}
                      persistenceMode="remote"
                      subtitle={schedule.source ?? "Admin editor for entertainment schedule revisions."}
                      title={schedule.label}
                    />
                  );
                })}
              </>
            )}
          </>
        ) : activeTab === "archived-itineraries" ? (
          <section className="asset-section admin-archive-folder">
            <p className="meta">Archived itinerary files from parties before today.</p>
            {archivedItineraryMonths.length ? (
              <div className="admin-archive-list">
                {archivedItineraryMonths.map(([monthKey, items]) => (
                  <details className="admin-archive-month" key={monthKey}>
                    <summary>{itineraryMonthLabel(monthKey)} <span className="meta">({items.length} events)</span></summary>
                    <div className="admin-archive-month-events">
                      {items.map((item) => (
                        <div className="admin-archive-item" key={item.id}>
                          <div>
                            <strong>{item.name}</strong>
                            <span className="meta">{formatEventDate(item.date)} · {item.guest_count} guests</span>
                          </div>
                          {item.pdf ? (
                            <a href={item.pdf} target="_blank" rel="noreferrer">
                              Open itinerary
                            </a>
                          ) : (
                            <a
                              href={`/itineraries?eventId=${item.id}`}
                              target="_blank"
                              rel="noreferrer"
                            >
                              Open itinerary view
                            </a>
                          )}
                        </div>
                      ))}
                    </div>
                  </details>
                ))}
              </div>
            ) : <p className="meta">No past itineraries are available.</p>}
          </section>
        ) : activeTab === "completed" ? (
          <CompletedChecklists records={submittedRecords} events={[...checklistEventSummaries,
            ...archivedItineraries.map(({id, name, date, time, guest_count, rooms}) => ({ id, name, date, time, guest_count, rooms, poc: "" }))]}
            unsubmitEventId={unsubmitEventId} unsubmitError={unsubmitError} onUnsubmit={unsubmitChecklist} />
        ) : null}
        <footer className={styles.footer}>
          <span>All times Eastern</span>
          {activeTab !== "settings" && <button type="button" onClick={() => setActiveTab("settings")}><Plug />System connections</button>}
        </footer>
      </div>

      {evidenceEventId !== null ? (
        <ContractEvidenceDrawer
          evidence={evidence}
          onClose={closeEvidenceDrawer}
          state={evidenceState}
        />
      ) : null}
    </PortalShell>
  );
}

function formatOperationsTimestamp(value: string) {
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime())
    ? value
    : new Intl.DateTimeFormat("en-US", {
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
        timeZone: "America/New_York",
      }).format(parsed);
}

export function ContractEvidenceDrawer({
  evidence,
  onClose,
  state,
}: {
  evidence: AdminContractEvidence | null;
  onClose: () => void;
  state: EvidenceState;
}) {
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const drawerRef = useRef<HTMLElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    previousFocusRef.current = document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;
    closeButtonRef.current?.focus();
    const handleDialogKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
        return;
      }
      if (event.key !== "Tab") return;
      const focusable = Array.from(
        drawerRef.current?.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ) ?? [],
      );
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", handleDialogKeyDown);
    return () => {
      window.removeEventListener("keydown", handleDialogKeyDown);
      previousFocusRef.current?.focus();
    };
  }, [onClose]);

  return (
    <div className="admin-evidence-backdrop">
      <aside
        aria-labelledby="admin-evidence-title"
        aria-modal="true"
        className="admin-evidence-drawer"
        ref={drawerRef}
        role="dialog"
      >
        <header>
          <div>
            <span className="portal-eyebrow">Administrator source evidence</span>
            <h2 id="admin-evidence-title">{evidence?.eventName ?? "Contract evidence"}</h2>
            {evidence ? (
              <p>
                {formatEventDate(evidence.eventDate)} · Tripleseat event {evidence.sourceEventId ?? "not captured"}
                {evidence.sourceBookingId ? ` · Booking ${evidence.sourceBookingId}` : ""}
              </p>
            ) : null}
          </div>
          <button
            aria-label="Close contract evidence"
            className="admin-evidence-close"
            onClick={onClose}
            ref={closeButtonRef}
            type="button"
          >
            ×
          </button>
        </header>

        {state === "loading" ? (
          <div className="admin-evidence-state" role="status">Loading source evidence…</div>
        ) : state === "error" ? (
          <div className="admin-evidence-state is-error" role="alert">
            Source evidence is temporarily unavailable. The Event Host value has not been changed.
          </div>
        ) : evidence ? (
          <>
            <p className="admin-evidence-note">
              Source text is the sanitized wording retained by the read-only Tripleseat import. Derived defaults are labeled and never presented as contract wording.
            </p>
            <div
              aria-label="Contract evidence comparison table"
              className="admin-evidence-table-wrap"
              role="region"
              tabIndex={0}
            >
              <table className="admin-evidence-table">
                <thead>
                  <tr>
                    <th scope="col">Event Host field</th>
                    <th scope="col">Imported value</th>
                    <th scope="col">Contract source</th>
                  </tr>
                </thead>
                <tbody>
                  {evidence.rows.map((row) => (
                    <tr key={row.key}>
                      <th scope="row">{row.field}</th>
                      <td>{row.importedValue}</td>
                      <td>
                        <strong>{row.sourceKind}</strong>
                        <span>{row.sourceText}</span>
                        {row.sourceReference ? <small>Source: {row.sourceReference}</small> : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <footer>
              Source updated {evidence.sourceUpdatedAt ? formatOperationsTimestamp(evidence.sourceUpdatedAt) : "time not captured"}
            </footer>
          </>
        ) : null}
      </aside>
    </div>
  );
}
