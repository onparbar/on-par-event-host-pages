import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { operationalEventHref } from "@/lib/operations/event-context";
import { buildOperationalEventSummaries } from "@/lib/operations/command-center";
import type { EventPlan } from "@/lib/event-plans/types";

const mocks = vi.hoisted(() => ({
  pathname: "/checklists",
  view: "",
  staffName: "Carlos",
  requestedDate: "2026-10-23",
  requestedEventId: "123" as string | null,
  event: { eventId: "123", eventName: "Staff training", date: "2026-10-23", area: "VIP 1", time: "2:00 PM – 4:00 PM", guestCount: 20 },
}));
vi.mock("next/navigation", () => ({ usePathname: () => mocks.pathname, useSearchParams: () => new URLSearchParams({ view: mocks.view }), useRouter: () => ({ push: vi.fn() }) }));
vi.mock("../EventContext", () => ({
  useEventContext: () => ({ selectedEvent: mocks.event, requestedEventId: mocks.requestedEventId, preferredEventId: "123", requestedDate: mocks.requestedDate, ready: true, staffName: mocks.staffName, setStaffName: vi.fn(), openStaffEvent: vi.fn(), switchEvent: vi.fn(), clearEvent: vi.fn(), eventHref: (path: string) => operationalEventHref(path, mocks.event) }),
  EventSelectionBridge: () => null,
}));
vi.mock("../EventWorkspace", () => ({ useEventWorkspace: () => null, EventWorkspaceReminders: () => createElement("section", { "aria-label": "Event reminders" }, "Reminders") }));

import { PortalHeader, PortalNavigation, PortalShell } from "../PortalShell";
import { EventCommandCenter } from "../EventCommandCenter";
import Loading from "../../loading";

const plan: EventPlan = { id: 123, name: "Staff training", date: "2026-10-23", rooms: ["VIP 1"], time: "2:00 PM – 4:00 PM", day: "Friday", guest_count: 20, color: "#18332F", food: [], drink_options: [], entertainment: [], verification_status: "Verified" };

describe("staff event workspace shell", () => {
  it("keeps a red review alert beside Open Event when staffing is unverified, without treating it as a confirmed absence", () => {
    const events = buildOperationalEventSummaries([plan], [], null);
    const html = renderToStaticMarkup(createElement(EventCommandCenter, {
      events, initialNow: "2026-10-23T19:00:00Z",
      staffingByEvent: { "2026-10-23:123": { status: "unverified", names: [] } },
    }));
    expect(html).toContain("Open Event");
    expect(html).toContain('class="op-assign"');
    expect(html).toContain("Assign Staff: Staff training");
    expect(html).not.toContain("No Staff Assigned");
    expect(html).not.toContain('aria-label="Event staffing picker"');
  });

  it("shows assigned status without exposing names or a false absence alert on status-only cards", () => {
    const events = buildOperationalEventSummaries([plan], [], null);
    const html = renderToStaticMarkup(createElement(EventCommandCenter, {
      events, initialNow: "2026-10-23T19:00:00Z",
      staffingByEvent: { "2026-10-23:123": { status: "assigned", names: [] } },
    }));
    expect(html).toContain("Assigned staff</span>Assigned");
    expect(html).not.toContain("op-assign");
    expect(html).not.toContain("op-person");
  });

  it("does not add a staffing alert to VIP Shift Lead cards or disabled staffing cards", () => {
    const events = buildOperationalEventSummaries([plan, { ...plan, id: 124, source_event_id: "vip-124" }], [], null);
    const html = renderToStaticMarkup(createElement(EventCommandCenter, {
      events, initialNow: "2026-10-23T19:00:00Z",
      staffingByEvent: { "2026-10-23:vip-124": { status: "unverified", names: ["Private name"] } },
    }));
    expect(html).toContain("Shift Lead");
    expect(html).not.toContain("Private name");
    expect(html).not.toContain("op-assign");
  });

  it("shows staffing edit and review controls for the exact event, without replacing the VIP Shift Lead", () => {
    const events = buildOperationalEventSummaries([
      plan, { ...plan, id: 124, name: "Needs a team" }, { ...plan, id: 125, source_event_id: "vip-test", name: "VIP booking" },
    ], [], null);
    const html = renderToStaticMarkup(createElement(EventCommandCenter, {
      events, initialNow: "2026-10-23T19:00:00Z", staffingByEvent: {
        "2026-10-23:123": { status: "review", names: ["Assigned Staff"] }, "2026-10-23:124": { status: "unassigned", names: [] },
        "2026-10-23:vip-test": { status: "review", names: ["Do not disclose"] },
      },
    }));
    expect(html).toContain('class="op-assign" type="button" aria-expanded="false"');
    expect(html).toContain('class="op-person" type="button" aria-expanded="false"');
    expect(html).not.toContain('href="/admin/staffing?');
    expect(html).not.toContain('aria-label="Event staffing picker"');
    expect(html).not.toContain("Assign Staff: Staff training");
    expect(html).toContain("Edit assigned staff: Staff training — Assigned Staff");
    expect(html).toContain("Assign Staff: Needs a team");
    expect(html).not.toContain("Staffing Needs Review");
    expect(html).not.toContain("No Staff Assigned");
    expect(html).toContain("Shift Lead");
    expect(html).not.toContain("Do not disclose");
  });
  beforeEach(() => { mocks.pathname = "/checklists"; mocks.staffName = "Carlos"; mocks.requestedDate = "2026-10-23"; mocks.requestedEventId = "123"; });
  it("keeps Overview distinct from Checklist and preserves the party across all eight tools", () => {
    const html = renderToStaticMarkup(createElement(PortalShell, { sectionTitle: "Checklists", sectionSubtitle: "Event workspace", children: createElement("p", null, "Checklist tasks") }));
    expect(html).toContain("staff-event-workspace");
    const navigation = html.match(/<nav aria-label="My event workspace"[\s\S]*?<\/nav>/)?.[0] ?? "";
    expect([...navigation.matchAll(/>([^<>]+)<\/a>/g)].map((match) => match[1])).toEqual(["Overview", "Checklist", "Contract", "Floor plan", "Set up", "Itinerary", "Entertainment", "Add-ons &amp; refills"]);
    expect(navigation.match(/eventId=123/g)).toHaveLength(8);
    expect(navigation.match(/date=2026-10-23/g)).toHaveLength(8);
    expect(navigation).toContain("view=overview");
    expect(navigation).toMatch(/<a [^>]*aria-current="page"[^>]*>.*?Checklist<\/a>/);
    expect(navigation).toContain('aria-expanded="false"');
    expect(navigation).not.toContain("vip-check-in");
    expect(html).toContain('aria-label="Event reminders"');
    expect(html).toContain("All operations");
  });
  it("keeps event details and switching in the header without a personal-name selector", () => {
    const html = renderToStaticMarkup(createElement(PortalHeader, { sectionTitle: "Checklists", sectionSubtitle: "Event workspace" }));
    for (const text of ["Staff training", "2:00 PM – 4:00 PM", "20 guests", "VIP 1", "Switch Event"]) expect(html).toContain(text);
    for (const text of ["Employee: Carlos", "Change Staff", "workspace-employee", "Select your name"]) expect(html).not.toContain(text);
  });
  it("keeps navigation available while loading without showing the old event or its controls", () => {
    const html = renderToStaticMarkup(createElement(Loading));
    expect(html).toContain('aria-label="Portal navigation"');
    expect(html).toContain('role="status">Loading this section…');
    expect(html).not.toContain("Staff training");
    expect(html).not.toContain('aria-label="Event reminders"');
  });
  it("opens the main Floor Plans tab with only the date while keeping the selected-event sidebar link exact", () => {
    const html = renderToStaticMarkup(createElement(PortalShell, { sectionTitle: "Checklists", sectionSubtitle: "Event workspace", children: "Tasks" }));
    const global = html.match(/<nav aria-label="Portal navigation"[\s\S]*?<\/nav>/)?.[0] ?? "";
    const workspace = html.match(/<nav aria-label="My event workspace"[\s\S]*?<\/nav>/)?.[0] ?? "";
    expect(global).toContain('href="/floor-plans?date=2026-10-23"');
    expect(global).not.toContain('/floor-plans?date=2026-10-23&amp;eventId=123');
    expect(workspace).toContain('href="/floor-plans?date=2026-10-23&amp;eventId=123"');
  });
  it("opens the main Set Up tab without an old date or party while preserving the exact workspace link", () => {
    const html = renderToStaticMarkup(createElement(PortalShell, { sectionTitle: "Checklists", sectionSubtitle: "Event workspace", children: "Tasks" }));
    const global = html.match(/<nav aria-label="Portal navigation"[\s\S]*?<\/nav>/)?.[0] ?? "";
    const workspace = html.match(/<nav aria-label="My event workspace"[\s\S]*?<\/nav>/)?.[0] ?? "";
    expect(global).toContain('href="/set-up"');
    expect(global).not.toContain('/set-up?');
    expect(workspace).toContain('href="/set-up?date=2026-10-23&amp;eventId=123"');
  });
  it("does not wrap the all-party floor plan in a remembered event's workspace", () => {
    mocks.pathname = "/floor-plans";
    mocks.requestedEventId = null;
    const html = renderToStaticMarkup(createElement(PortalShell, { sectionTitle: "Floor Plans", sectionSubtitle: "Operations", children: "All parties" }));
    expect(html).not.toContain("staff-event-workspace");
    expect(html).not.toContain('aria-label="Selected event workspace"');
    expect(html).not.toContain('aria-label="My event workspace"');
    expect(html).not.toContain('aria-label="Event reminders"');
    expect(html).toContain("All parties");
  });
  it("retains the workspace when Floor Plans is opened from a selected event's checklist", () => {
    mocks.pathname = "/floor-plans";
    const html = renderToStaticMarkup(createElement(PortalShell, { sectionTitle: "Floor Plan", sectionSubtitle: "Event workspace", children: "Selected party only" }));
    expect(html).toContain("staff-event-workspace");
    expect(html).toContain('aria-label="Selected event workspace"');
    expect(html).toContain('aria-label="My event workspace"');
  });
  it("opens the workspace sidebar on a direct event link with no personal name or code", () => {
    mocks.staffName = "";
    const html = renderToStaticMarkup(createElement(PortalShell, { sectionTitle: "Checklists", sectionSubtitle: "Event workspace", children: "Tasks" }));
    expect(html).not.toContain('id="workspace-employee"');
    expect(html).not.toContain("Select your name");
    expect(html).not.toContain("Change Staff");
    expect(html).toContain('aria-label="My event workspace"');
    expect(html).toContain('aria-label="Event reminders"');
    expect(html).toContain("Switch Event");
    expect(html).not.toContain('type="password"');
  });
  it("navigates from the open kitchen sheet even after choosing a different party in the sidebar", () => {
    mocks.pathname = "/kitchen";
    const html = renderToStaticMarkup(createElement(PortalNavigation, {
      mobile: true, eventScope: { eventId: "vip-second", date: "2027-01-09" },
    }));
    expect(html).toContain('href="/checklists?date=2027-01-09&amp;eventId=vip-second"');
    expect(html).toContain('href="/floor-plans?date=2027-01-09"');
    expect(html).toContain('href="/set-up"');
    expect(html).toContain('href="/admin"');
    expect(html).not.toContain("eventId=123");
  });
  it("leaves management and the kitchen outside the focused staff sidebar", () => {
    mocks.pathname = "/kitchen";
    const html = renderToStaticMarkup(createElement(PortalShell, { sectionTitle: "Kitchen", sectionSubtitle: "Operations", children: "Prep sheets" }));
    expect(html).not.toContain('aria-label="My event workspace"');
    expect(html).toContain("VIP CHECK-IN");
    expect(html).toContain("Admin");
  });
  it("shows only the selected day's cards and keeps all seven Eastern dates accessible in order", () => {
    mocks.pathname = "/";
    const events = buildOperationalEventSummaries([
      { ...plan, needs_review: true },
      { ...plan, id: 124, date: "2026-10-24", name: "Tomorrow's party" },
      { ...plan, id: 125, source_event_id: "vip-125", date: "2026-10-27", name: "Future VIP booking" },
      { ...plan, id: 126, date: "2026-10-29", name: "Last day party" },
      { ...plan, id: 127, date: "2026-10-30", name: "Day outside week" },
    ], [], null);
    const html = renderToStaticMarkup(createElement(EventCommandCenter, { events, initialNow: "2026-10-24T02:00:00Z", staffingByEvent: { "2026-10-23:123": { status: "assigned", names: ["Tina"] } } }));
    expect(html).toContain('value="2026-10-23"');
    expect(html).toContain('aria-label="Previous day"');
    expect(html).toContain('aria-label="Next day"');
    expect(html).toContain('type="search"');
    expect(html.match(/aria-label="Open Event:/g)).toHaveLength(1);
    expect(html).toMatch(/<time[^>]+datetime="2026-10-23"[^>]*>Fri, Oct 23<\/time><span class="op-time">2:00 PM – 4:00 PM<\/span>/i);
    expect(html).toContain("Tina");
    expect(html).not.toContain("Tomorrow&#x27;s party");
    expect(html).not.toContain("Future VIP booking");
    expect(html).not.toContain("Last day party");
    expect(html).not.toContain("No events scheduled.");
    expect(html).not.toContain("Day outside week");
    expect(html).toContain("Needs attention");
    expect(html).not.toContain("Contract needs review");
    expect(html).not.toContain("Source refresh not verified");
    expect([...html.matchAll(/type="button" value="([\d-]+)"/g)].map((match) => match[1])).toEqual([
      "2026-10-23", "2026-10-24", "2026-10-25", "2026-10-26", "2026-10-27", "2026-10-28", "2026-10-29",
    ]);
    expect(html).not.toContain("/vip-check-in");
  });

  it("shows the requested outside-week date and a way back to this week", () => {
    mocks.pathname = "/";
    mocks.requestedDate = "2026-10-22";
    const events = buildOperationalEventSummaries([
      { ...plan, date: "2026-10-22", name: "Selected-date party" },
      { ...plan, id: 124, date: "2026-10-23", name: "Current-week party" },
    ], [], null);
    const html = renderToStaticMarkup(createElement(EventCommandCenter, { events, initialNow: "2026-10-24T02:00:00Z" }));
    expect(html).toContain("Thursday, October 22, 2026");
    expect(html).toMatch(/<time[^>]+datetime="2026-10-22"[^>]*>Thu, Oct 22<\/time>/i);
    expect(html).toContain("Selected-date party");
    expect(html).not.toContain("Current-week party");
    expect(html).toContain("Next seven days");
  });
});
