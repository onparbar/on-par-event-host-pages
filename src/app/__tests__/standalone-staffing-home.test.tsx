import { isValidElement, type ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadStaffingCards } from "@/lib/staffing/service";
import { hasAdminSession, requiresStrongAdminSession } from "@/lib/admin-auth";
import { loadStaffEventPlans } from "@/lib/operations/staff-events";
import { EventCommandCenter } from "../_components/EventCommandCenter";
import { PortalPageHeader } from "../_components/PortalShell";
import HomePage from "../page";

vi.mock("next/headers", () => ({ cookies: async () => new Map() }));
vi.mock("@/lib/admin-auth", () => ({ hasAdminSession: vi.fn(), requiresStrongAdminSession: vi.fn() }));
vi.mock("@/lib/admin-state", () => ({ loadAdminState: vi.fn(async () => ({ archivedEventIds: [] })) }));
vi.mock("@/lib/checklist-storage", () => ({ listChecklistRecords: vi.fn(async () => []) }));
vi.mock("@/lib/staffing/service", () => ({ loadStaffingCards: vi.fn() }));
vi.mock("@/lib/operations/staff-events", () => ({ loadStaffEventPlans: vi.fn() }));

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("EVENT_HOST_PUBLIC_STAFFING_ENABLED", "false");
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-11-13T18:00:00Z"));
  const event = {
    id: 41, name: "Reviewed team event", date: "2026-11-13", day: "Friday", time: "5:00 PM – 8:00 PM", guest_count: 10,
    rooms: ["Main room"], color: "#18332F", food: [], drink_options: [], entertainment: [], verification_status: "Verified",
  };
  vi.mocked(loadStaffEventPlans).mockResolvedValue({ plans: [event, { ...event, id: 42, source_event_id: "vip-42" }], sync: null,
    unfinishedEventIds: [], sourceWarning: "" });
  vi.mocked(loadStaffingCards).mockResolvedValue({ "2026-11-13:41": { names: ["Assigned Staff"], status: "review" } });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

async function homeStaffing(date?: string) {
  const page = await HomePage({ searchParams: Promise.resolve(date ? { date } : {}) });
  return (page.props.children.find((child: unknown) => isValidElement(child) && child.type === EventCommandCenter) as ReactElement<{ staffingByEvent: object }>).props.staffingByEvent;
}

describe("standalone home staffing privacy", () => {
  it("excludes imported VIP cards from the dashboard and counts while retaining actual corporate VIP events", async () => {
    const corporate = { id: 41, name: "Corporate VIP event", date: "2026-11-13", day: "Friday", time: "5:00 PM – 8:00 PM", guest_count: 10,
      rooms: ["VIP 1", "VIP 2"], color: "#18332F", food: [], drink_options: [], entertainment: [], verification_status: "Verified" };
    vi.mocked(loadStaffEventPlans).mockResolvedValue({ plans: [corporate, { ...corporate, id: 42, source_event_id: "vip-42" }], sync: null,
      unfinishedEventIds: [], sourceWarning: "" });
    const page = await HomePage({ searchParams: Promise.resolve({}) });
    const command = page.props.children.find((child: unknown) => isValidElement(child) && child.type === EventCommandCenter) as ReactElement<{ events: { event: { eventId: string; eventName: string; area: string } }[] }>;
    expect(command.props.events).toHaveLength(1);
    expect(command.props.events[0].event).toMatchObject({ eventId: "41", eventName: corporate.name, area: "VIP 1 · VIP 2" });
    const header = page.props.children.find((child: unknown) => isValidElement(child) && child.type === PortalPageHeader) as ReactElement<{ aside: ReactElement<{ children: ReactElement<{ children: unknown[] }>[] }> }>;
    const counts = header.props.aside.props.children.map((badge) => badge.props.children.join(""));
    expect(counts).toEqual(["1 active events", "1 floor-plan dates", "1 active checklists"]);
  });

  it("allows the public team projection without an Admin session only when explicitly enabled", async () => {
    vi.stubEnv("EVENT_HOST_PUBLIC_STAFFING_ENABLED", "true");
    vi.mocked(hasAdminSession).mockReturnValue(false);
    expect(await homeStaffing()).toEqual({ "2026-11-13:41": { names: ["Assigned Staff"], status: "review" } });
    expect(loadStaffingCards).toHaveBeenCalledExactlyOnceWith([{
      eventId: "41", date: "2026-11-13", startAt: "2026-11-13T22:00:00.000Z", endAt: "2026-11-14T01:00:00.000Z",
    }], { now: new Date("2026-11-13T18:00:00Z"), allowPublicAssignments: true });
    expect(hasAdminSession).not.toHaveBeenCalled();
  });

  it("does not read or disclose staffing when the staffing feature is off, even with a legacy Admin cookie", async () => {
    vi.mocked(hasAdminSession).mockReturnValue(true);
    expect(await homeStaffing()).toEqual({});
    expect(loadStaffingCards).not.toHaveBeenCalled();
  });

  it("requests status-only alerts without an Admin session, never employee names", async () => {
    vi.mocked(requiresStrongAdminSession).mockReturnValue(true);
    vi.mocked(hasAdminSession).mockReturnValue(false);
    vi.mocked(loadStaffingCards).mockResolvedValue({ "2026-11-13:41": { names: [], status: "unassigned" } });
    expect(await homeStaffing()).toEqual({ "2026-11-13:41": { names: [], status: "unassigned" } });
    expect(loadStaffingCards).toHaveBeenCalledExactlyOnceWith([{
      eventId: "41", date: "2026-11-13", startAt: "2026-11-13T22:00:00.000Z", endAt: "2026-11-14T01:00:00.000Z",
    }], { now: new Date("2026-11-13T18:00:00Z"), allowPublicStatus: true });
  });

  it("keeps a review status when the saved staffing data is missing or unavailable", async () => {
    vi.mocked(requiresStrongAdminSession).mockReturnValue(true);
    vi.mocked(hasAdminSession).mockReturnValue(false);
    vi.mocked(loadStaffingCards).mockResolvedValueOnce({});
    expect(await homeStaffing()).toEqual({ "2026-11-13:41": { names: [], status: "unverified" } });
    vi.mocked(loadStaffingCards).mockRejectedValueOnce(new Error("Saved schedule unavailable"));
    expect(await homeStaffing()).toEqual({ "2026-11-13:41": { names: [], status: "unverified" } });
  });

  it("keeps an outside-week card in review without asking the staffing loader to verify a historical assignment", async () => {
    vi.mocked(requiresStrongAdminSession).mockReturnValue(true);
    vi.mocked(hasAdminSession).mockReturnValue(true);
    vi.mocked(loadStaffEventPlans).mockResolvedValue({ plans: [{
      id: 43, name: "Historical event", date: "2026-11-12", day: "Thursday", time: "5:00 PM – 8:00 PM", guest_count: 10,
      rooms: ["Main room"], color: "#18332F", food: [], drink_options: [], entertainment: [], verification_status: "Verified",
    }], sync: null, unfinishedEventIds: [], sourceWarning: "" });
    expect(await homeStaffing("2026-11-12")).toEqual({ "2026-11-12:43": { names: [], status: "unverified" } });
    expect(loadStaffingCards).not.toHaveBeenCalled();
  });

  it("projects exact non-VIP date and timing only for a verified staffing Admin", async () => {
    vi.mocked(requiresStrongAdminSession).mockReturnValue(true);
    vi.mocked(hasAdminSession).mockReturnValue(true);
    expect(await homeStaffing()).toEqual({ "2026-11-13:41": { names: ["Assigned Staff"], status: "review" } });
    expect(loadStaffingCards).toHaveBeenCalledExactlyOnceWith([{
      eventId: "41", date: "2026-11-13", startAt: "2026-11-13T22:00:00.000Z", endAt: "2026-11-14T01:00:00.000Z",
    }], { now: new Date("2026-11-13T18:00:00Z"), allowAdminPreview: true });
  });

  it("projects the selected future event's exact staffing identity beyond this week's overview", async () => {
    vi.mocked(requiresStrongAdminSession).mockReturnValue(true);
    vi.mocked(hasAdminSession).mockReturnValue(true);
    vi.mocked(loadStaffEventPlans).mockResolvedValue({ plans: [{
      id: 44, name: "Selected future event", date: "2026-11-20", day: "Friday", time: "5:00 PM – 8:00 PM", guest_count: 10,
      rooms: ["Main room"], color: "#18332F", food: [], drink_options: [], entertainment: [], verification_status: "Verified",
    }], sync: null, unfinishedEventIds: [], sourceWarning: "" });
    vi.mocked(loadStaffingCards).mockResolvedValue({ "2026-11-20:44": { names: ["Future assigned staff"], status: "assigned" } });
    expect(await homeStaffing("2026-11-20")).toEqual({ "2026-11-20:44": { names: ["Future assigned staff"], status: "assigned" } });
    expect(loadStaffingCards).toHaveBeenCalledExactlyOnceWith([{
      eventId: "44", date: "2026-11-20", startAt: "2026-11-20T22:00:00.000Z", endAt: "2026-11-21T01:00:00.000Z",
    }], { now: new Date("2026-11-13T18:00:00Z"), allowAdminPreview: true });
  });
});
