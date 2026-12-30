import { afterEach, describe, expect, it, vi } from "vitest";
import Page from "../page";
import AddOnsPage from "@/app/event-host-addons/page";
import { loadStaffEventPlans } from "@/lib/operations/staff-events";
import { loadStaffContract } from "@/lib/operations/staff-contract";
import { loadStaffFloorReadiness } from "@/lib/operations/staff-floor-readiness";
import { loadStaffingCards } from "@/lib/staffing/service";
import { hasAdminSession, requiresStrongAdminSession } from "@/lib/admin-auth";
import { defaultChecklistState, type ChecklistRecord } from "@/lib/checklist-model";

vi.mock("@/lib/admin-state", () => ({ loadAdminState: async () => ({ archivedEventIds: [] }) }));
vi.mock("next/headers", () => ({ cookies: async () => new Map() }));
vi.mock("@/lib/admin-auth", () => ({ hasAdminSession: vi.fn(() => false), requiresStrongAdminSession: vi.fn(() => false) }));
vi.mock("@/lib/operations/staff-events", () => ({ loadStaffEventPlans: vi.fn() }));
vi.mock("@/lib/operations/staff-contract", () => ({ loadStaffContract: vi.fn(async () => null) }));
vi.mock("@/lib/operations/staff-floor-readiness", () => ({ loadStaffFloorReadiness: vi.fn(async () => ({})) }));
vi.mock("@/lib/staffing/service", () => ({ loadStaffingCards: vi.fn(async () => ({})) }));
vi.mock("../ChecklistsClient", () => ({ default: () => null }));

const plan = { id: 77, name: "Sanitized Saturday draft", date: "2026-10-24", day: "Saturday", time: "5:00 PM - 8:00 PM", guest_count: 20,
  rooms: ["VIP 1"], color: "#18332F", food: [], drink_options: [], entertainment: [], verification_status: "Verified" };
const record: ChecklistRecord = { ...defaultChecklistState(plan.date), eventId: plan.id, eventName: plan.name, eventDate: plan.date, poc: "",
  status: "draft", updatedAt: "2026-10-24T20:00:00Z", submittedAt: null };
afterEach(() => { vi.clearAllMocks(); vi.useRealTimers(); vi.unstubAllEnvs(); });

describe("event overview selection", () => {
  it("projects only the matching staff-safe details and no private fields from the contract", async () => {
    vi.mocked(loadStaffEventPlans).mockResolvedValue({ plans: [plan], sync: null, sourceWarning: "", unfinishedEventIds: [], savedChecklistRecords: [record] });
    const identity = { eventId: "77", date: plan.date, name: plan.name, time: plan.time };
    vi.mocked(loadStaffContract).mockResolvedValueOnce({
      event: { ...identity, rooms: plan.rooms, guestCount: 20 }, foodPackages: ["Taco Bar"], food: [], beverages: [],
      entertainment: [{ name: "Bowling", quantity: "2", time: null, duration: null }],
      sourceUpdatedAt: null, syncedAt: null, sourceLabel: "Saved Tripleseat details", detailsOmitted: false, needsReview: false,
      originalDocument: {
        event: { ...identity, areas: plan.rooms, guestCount: "20" }, version: "tripleseat-staff-contract-v1",
        poc: { name: "Pat Example", email: "private@example.invalid", phone: "555-0100" },
        sections: [], notes: ["Not for the summary"], detailsOmitted: false, needsReview: false,
      },
    });
    const floor = { status: "seating-review", coveredSeats: 0, message: "No assigned seats" } as const;
    vi.mocked(loadStaffFloorReadiness).mockResolvedValueOnce({ "77": floor });
    const tree = await Page({ searchParams: Promise.resolve({ date: plan.date, eventId: "77", view: "overview" }) });
    expect(loadStaffContract).toHaveBeenCalledExactlyOnceWith("77", plan.date);
    expect(loadStaffFloorReadiness).toHaveBeenCalledExactlyOnceWith(plan.date, [{ eventId: "77", guestCount: 20 }]);
    expect(tree.props.workspace).toBe("overview");
    expect(tree.props.selectedDetails).toEqual({
      eventId: "77", date: plan.date, partyContact: "Pat Example", food: ["Taco Bar"], entertainment: ["Bowling"], floor, needsReview: false,
    });
    expect(tree.props.initialRecords[0].poc).toBe("");
  });

  it.each([{ date: plan.date, eventId: "78" }, { date: "2026-10-25", eventId: "77" }, { eventId: "77" }])("never substitutes another party for %o", async (query) => {
    vi.mocked(loadStaffEventPlans).mockResolvedValue({ plans: [plan], sync: null, sourceWarning: "", unfinishedEventIds: [], savedChecklistRecords: [record] });
    const tree = await Page({ searchParams: Promise.resolve({ ...query, view: "overview" }) });
    expect(tree.props.selectedDetails).toBeUndefined();
    expect(loadStaffContract).not.toHaveBeenCalled();
    expect(loadStaffFloorReadiness).not.toHaveBeenCalled();
  });
});

describe("past unfinished checklist access", () => {
  it("passes the exact displayed assigned team to Add-Ons, including retained manual names under review, not another date's team", async () => {
    vi.stubEnv("EVENT_HOST_PUBLIC_STAFFING_ENABLED", "true");
    vi.mocked(loadStaffEventPlans).mockResolvedValue({ plans: [plan], sync: null, sourceWarning: "", unfinishedEventIds: [], savedChecklistRecords: [record] });
    vi.mocked(loadStaffingCards).mockResolvedValueOnce({ [`${plan.date}:77`]: { status: "unverified", names: ["Assigned Alex", "Assigned Jordan"] },
      "2026-10-25:77": { status: "assigned", names: ["Another date employee"] } });
    const tree = await AddOnsPage({ searchParams: Promise.resolve({ date: plan.date }) });
    expect(tree.props.staffingPrefills).toEqual({ 77: ["Assigned Alex", "Assigned Jordan"] });
    expect(tree.props.initialRecords).toEqual([record]);
    expect(tree.props.initialRecords[0].bwa).toBe("");
  });

  it("does not load replacement team attribution for submitted checklist history", async () => {
    vi.stubEnv("EVENT_HOST_PUBLIC_STAFFING_ENABLED", "true");
    const submitted = { ...record, status: "submitted" as const };
    vi.mocked(loadStaffEventPlans).mockResolvedValue({ plans: [plan], sync: null, sourceWarning: "", unfinishedEventIds: [], savedChecklistRecords: [submitted] });
    const tree = await Page({ searchParams: Promise.resolve({ date: plan.date }) });
    expect(loadStaffingCards).not.toHaveBeenCalled();
    expect(tree.props.staffingPrefills).toEqual({});
    expect(tree.props.initialRecords).toEqual([submitted]);
  });

  it("requests explicitly enabled public prefills without an Admin login and never replaces a saved checklist", async () => {
    vi.stubEnv("EVENT_HOST_PUBLIC_STAFFING_ENABLED", "true");
    const second = { ...plan, id: 78, source_event_id: "10078" };
    vi.mocked(loadStaffEventPlans).mockResolvedValue({
      plans: [plan, second], sync: null, sourceWarning: "", unfinishedEventIds: [], savedChecklistRecords: [record],
    });
    vi.mocked(loadStaffingCards).mockResolvedValueOnce({ [`${plan.date}:77`]: { status: "unverified", names: ["Assigned Alex", "Assigned Jordan"] },
      [`${plan.date}:10078`]: { status: "assigned", names: ["Assigned Employee"] } });
    const tree = await Page({ searchParams: Promise.resolve({ date: plan.date }) });
    expect(loadStaffingCards).toHaveBeenCalledExactlyOnceWith([
      { eventId: "77", date: plan.date, startAt: "2026-10-24T21:00:00.000Z", endAt: "2026-10-25T00:00:00.000Z" },
      { eventId: "10078", date: plan.date, startAt: "2026-10-24T21:00:00.000Z", endAt: "2026-10-25T00:00:00.000Z" },
    ], { allowPublicAssignments: true });
    expect(tree.props.staffingPrefills).toEqual({ "77": ["Assigned Alex", "Assigned Jordan"], "10078": ["Assigned Employee"] });
    expect(tree.props.initialRecords).toEqual([record]);
    expect(hasAdminSession).not.toHaveBeenCalled();
  });

  it("keeps an unfinished Saturday record available Monday without fabricating task completion", async () => {
    vi.useFakeTimers(); vi.setSystemTime("2026-10-26T16:00:00Z");
    vi.mocked(loadStaffEventPlans).mockResolvedValue({ plans: [plan], sync: null, sourceWarning: "", unfinishedEventIds: [77], savedChecklistRecords: [record] });
    const tree = await Page({ searchParams: Promise.resolve({}) });
    expect(tree.props.activeEventIds).toEqual([77]);
    expect(tree.props.initialRecords).toEqual([record]);
    expect(loadStaffEventPlans).toHaveBeenCalledWith("2026-10-26", { exactDate: false, includeUnsubmitted: true });
  });
  it("honors an explicit past date instead of removing it with today's availability filter", async () => {
    vi.useFakeTimers(); vi.setSystemTime("2026-10-26T16:00:00Z");
    vi.mocked(loadStaffEventPlans).mockResolvedValue({ plans: [plan], sync: null, sourceWarning: "", unfinishedEventIds: [], savedChecklistRecords: [] });
    const tree = await Page({ searchParams: Promise.resolve({ date: plan.date }) });
    expect(tree.props.activeEventIds).toEqual([77]);
    expect(tree.props.initialRecords).toEqual([]);
    expect(loadStaffEventPlans).toHaveBeenCalledWith(plan.date, { exactDate: true, includeUnsubmitted: true });
  });
  it("requests the exact event team even for an existing blank draft without modifying the saved record", async () => {
    vi.mocked(requiresStrongAdminSession).mockReturnValueOnce(true);
    vi.mocked(hasAdminSession).mockReturnValueOnce(true);
    vi.useFakeTimers(); vi.setSystemTime("2026-10-24T16:00:00Z");
    const second = { ...plan, id: 78, source_event_id: "10078" };
    vi.mocked(loadStaffEventPlans).mockResolvedValue({
      plans: [plan, second], sync: null, sourceWarning: "", unfinishedEventIds: [], savedChecklistRecords: [{ ...record, bwa: "" }],
    });
    vi.mocked(loadStaffingCards).mockResolvedValueOnce({ [`${plan.date}:77`]: { status: "review", names: ["Assigned Alex", "Assigned Jordan"] },
      [`${plan.date}:10078`]: { status: "assigned", names: ["Assigned Employee"] } });
    const tree = await Page({ searchParams: Promise.resolve({ date: plan.date }) });
    expect(loadStaffingCards).toHaveBeenCalledExactlyOnceWith([
      { eventId: "77", date: plan.date, startAt: "2026-10-24T21:00:00.000Z", endAt: "2026-10-25T00:00:00.000Z" },
      { eventId: "10078", date: plan.date, startAt: "2026-10-24T21:00:00.000Z", endAt: "2026-10-25T00:00:00.000Z" },
    ], { allowAdminPreview: true });
    expect(tree.props.staffingPrefills).toEqual({ "77": ["Assigned Alex", "Assigned Jordan"], "10078": ["Assigned Employee"] });
    expect(tree.props.initialRecords[0].bwa).toBe("");
  });
  it("leaves a checklist available without suggestions when staffing reads fail", async () => {
    vi.mocked(requiresStrongAdminSession).mockReturnValueOnce(true);
    vi.mocked(hasAdminSession).mockReturnValueOnce(true);
    vi.mocked(loadStaffEventPlans).mockResolvedValue({ plans: [plan], sync: null, sourceWarning: "", unfinishedEventIds: [], savedChecklistRecords: [] });
    vi.mocked(loadStaffingCards).mockRejectedValueOnce(new Error("Unavailable"));
    const tree = await Page({ searchParams: Promise.resolve({ date: plan.date }) });
    expect(tree.props.staffingPrefills).toEqual({});
    expect(tree.props.activeEventIds).toEqual([77]);
  });
  it("only requests standalone Admin staffing access once the strong session is verified", async () => {
    vi.mocked(requiresStrongAdminSession).mockReturnValueOnce(true).mockReturnValueOnce(true);
    vi.mocked(hasAdminSession).mockReturnValueOnce(false).mockReturnValueOnce(true);
    vi.mocked(loadStaffEventPlans).mockResolvedValue({ plans: [plan], sync: null, sourceWarning: "", unfinishedEventIds: [], savedChecklistRecords: [] });
    await Page({ searchParams: Promise.resolve({ date: plan.date }) });
    expect(loadStaffingCards).not.toHaveBeenCalled();
    await Page({ searchParams: Promise.resolve({ date: plan.date }) });
    expect(loadStaffingCards).toHaveBeenLastCalledWith(expect.any(Array), { allowAdminPreview: true });
  });
  it("preserves current-first recovery ordering on Add-Ons instead of defaulting to the oldest saved draft", async () => {
    vi.useFakeTimers(); vi.setSystemTime("2026-10-26T16:00:00Z");
    const current = { ...plan, id: 78, date: "2026-10-26" };
    const july = { ...plan, id: 79, date: "2026-07-30" };
    vi.mocked(loadStaffEventPlans).mockResolvedValue({ plans: [current, plan, july], sync: null, sourceWarning: "", unfinishedEventIds: [plan.id, july.id], savedChecklistRecords: [record] });
    const tree = await AddOnsPage({ searchParams: Promise.resolve({}) });
    expect(tree.props.activeEventIds).toEqual([current.id, plan.id, july.id]);
    expect(tree.props.initialRecords).toEqual([record]);
    expect(tree.props.events.map((event: typeof plan) => event.id)).toEqual([current.id, plan.id, july.id]);
  });
});
