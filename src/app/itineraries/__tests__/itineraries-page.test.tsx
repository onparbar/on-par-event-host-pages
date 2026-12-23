import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { EventPlan } from "@/lib/event-plans/types";
import { emptyAdminState } from "@/lib/admin-types";
import { loadAdminState } from "@/lib/admin-state";
import { loadStaffEventPlans } from "@/lib/operations/staff-events";
import { loadStaffContract, type StaffContract } from "@/lib/operations/staff-contract";
import { findEventPlanById } from "@/lib/event-plans/sync";
import { readSavedEntertainmentDay } from "@/lib/entertainment/saved-day";
import ItinerariesPage from "../page";

const floor = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/operations/staff-contract", () => ({ loadStaffContract: vi.fn() }));
vi.mock("@/lib/admin-state", () => ({ loadAdminState: vi.fn() }));
vi.mock("@/lib/operations/staff-events", () => ({ loadStaffEventPlans: vi.fn() }));
vi.mock("@/lib/event-plans/sync", () => ({ findEventPlanById: vi.fn() }));
vi.mock("@/lib/entertainment/saved-day", () => ({ readSavedEntertainmentDay: vi.fn() }));
vi.mock("@/lib/floor-plans/storage", () => ({ getFloorPlanStorage: () => ({ get: floor.get, persistence: "database" }) }));
vi.mock("@/lib/events", () => ({ itineraries: [{ id: 12, pdf: "/itinerary-pdfs/training.pdf" }] }));
vi.mock("../ItinerariesClient", () => ({ default: () => null }));

const first: EventPlan = { id: 11, name: "Redacted first event", date: "2026-11-06", day: "Friday", time: "6:00 PM - 8:00 PM", guest_count: 20, rooms: ["VIP 1"], color: "#297025", food: ["Dessert Platter: 1"], drink_options: [], entertainment: [], verification_status: "Verified" };
const later = { ...first, id: 12, name: "Redacted later event", date: "2026-11-09", day: "Monday" };
const vip = { ...later, id: 13, source_event_id: "vip-redacted-booking", name: "Redacted VIP" };

function contractForLater(name: string | null): StaffContract {
  const event = { eventId: String(later.id), date: later.date, name: later.name, time: later.time };
  return {
    event: { ...event, rooms: later.rooms, guestCount: later.guest_count },
    food: [], foodPackages: [], beverages: [], entertainment: [], sourceLabel: "Saved Tripleseat details",
    syncedAt: null, sourceUpdatedAt: null, detailsOmitted: false, needsReview: false,
    originalDocument: {
      version: "tripleseat-staff-contract-v1", event: { ...event, guestCount: "20", areas: later.rooms },
      poc: { name, email: "secret@example.invalid", phone: "937-555-0101" },
      sections: [{ title: "Beverages", items: [{ quantity: null, description: ["Iced tea"] }] }],
      notes: ["Private note"], detailsOmitted: false, needsReview: false,
    },
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers(); vi.setSystemTime("2026-11-06T16:00:00Z");
  vi.mocked(loadAdminState).mockResolvedValue(emptyAdminState());
  vi.mocked(loadStaffEventPlans).mockResolvedValue({ plans: [later, first, vip], sync: null, unfinishedEventIds: [], sourceWarning: "" });
  vi.mocked(findEventPlanById).mockResolvedValue(null);
  vi.mocked(loadStaffContract).mockResolvedValue(null);
  vi.mocked(readSavedEntertainmentDay).mockRejectedValue(new Error("Schedule unavailable"));
  floor.get.mockResolvedValue(null);
});
afterEach(() => { vi.useRealTimers(); });

describe("Itineraries selected-date detail loading", () => {
  it("reads the selected contract once and sends only the first name and drinks, not the document", async () => {
    vi.mocked(loadStaffContract).mockResolvedValue(contractForLater("Dr. Zoë-Anne Surname"));
    const page = await ItinerariesPage({ searchParams: Promise.resolve({ eventId: String(later.id), date: later.date }) });
    expect(loadStaffContract).toHaveBeenCalledExactlyOnceWith(String(later.id), later.date, { itinerary: true });
    expect(page.props.contactFirstName).toBe("Zoë-Anne");
    expect(page.props.selectedItinerary.drink_options).toContain("Iced tea");
    expect(JSON.stringify(page.props.items)).not.toContain("Zoë-Anne");
    expect(JSON.stringify(page.props)).not.toMatch(/Surname|secret@|937-555|Private note|originalDocument/);
  });

  it.each([null, "TBD", "Unknown", "other@example.invalid", "Surname, Pat"])("leaves the greeting generic when the first name is unclear: %s", async (name) => {
    vi.mocked(loadStaffContract).mockResolvedValue(contractForLater(name));
    const page = await ItinerariesPage({ searchParams: Promise.resolve({ date: later.date }) });
    expect(page.props.contactFirstName).toBeNull();
  });

  it("does not use a contact from a different event or date", async () => {
    vi.mocked(loadStaffContract).mockResolvedValue(contractForLater("Taylor Example"));
    const page = await ItinerariesPage({ searchParams: Promise.resolve({ date: first.date }) });
    expect(page.props.contactFirstName).toBeNull();
    expect(page.props.selectedItinerary.drink_options).toEqual([]);
  });

  it("keeps the selected plan for review if the saved contract cannot be read", async () => {
    vi.mocked(loadStaffContract).mockRejectedValue(new Error("Private storage details"));
    const page = await ItinerariesPage({ searchParams: Promise.resolve({}) });
    expect(page.props.contactFirstName).toBeNull();
    expect(page.props.selectedItinerary).toMatchObject({ id: first.id, needs_review: true, revision: { ready: false } });
    expect(JSON.stringify(page.props)).not.toContain("Private storage details");
  });

  it("loads only the default candidate's operational date and retains all event choices", async () => {
    const page = await ItinerariesPage({ searchParams: Promise.resolve({}) });
    expect(loadStaffEventPlans).toHaveBeenCalledExactlyOnceWith(first.date, { includeUpcomingVip: true });
    expect(floor.get).toHaveBeenCalledExactlyOnceWith(first.date);
    expect(readSavedEntertainmentDay).toHaveBeenCalledExactlyOnceWith(first.date);
    expect(page.props.items.map((item: EventPlan) => item.id)).toEqual([first.id, later.id, vip.id]);
    expect(page.props.items[0]).not.toHaveProperty("food");
    expect(page.props.selectedItinerary).toMatchObject({ id: first.id, food: first.food, revision: { ready: false } });
  });

  it("keeps earlier upcoming events selectable while hydrating only the selected date", async () => {
    vi.mocked(loadStaffEventPlans).mockImplementation(async (anchor) => ({
      plans: anchor === first.date ? [later, first, vip] : [later, vip],
      sync: null, unfinishedEventIds: [], sourceWarning: "",
    }));
    const page = await ItinerariesPage({ searchParams: Promise.resolve({ eventId: String(later.id), date: later.date }) });
    expect(loadStaffEventPlans).toHaveBeenCalledExactlyOnceWith(first.date, { includeUpcomingVip: true });
    expect(page.props.items.map((item: EventPlan) => item.id)).toEqual([first.id, later.id, vip.id]);
    expect(floor.get).toHaveBeenCalledExactlyOnceWith(later.date);
    expect(readSavedEntertainmentDay).toHaveBeenCalledExactlyOnceWith(later.date);
    expect(page.props.selectedItinerary).toMatchObject({ id: later.id, date: later.date, pdf: "/itinerary-pdfs/training.pdf", revision: { ready: false, savedPdfStatus: "unverified" } });
    expect(page.props.selectedItinerary.revision.reasons).toEqual([]);
  });

  it("chooses an event from the date-only view instead of the earliest different day", async () => {
    const page = await ItinerariesPage({ searchParams: Promise.resolve({ date: later.date }) });
    expect(floor.get).toHaveBeenCalledExactlyOnceWith(later.date);
    expect(readSavedEntertainmentDay).toHaveBeenCalledExactlyOnceWith(later.date);
    expect(page.props.selectedItinerary.id).toBe(later.id);
  });

  it("keeps nearby events selectable when the explicitly requested day is empty", async () => {
    const page = await ItinerariesPage({ searchParams: Promise.resolve({ date: "2026-11-07" }) });
    expect(page.props.items.map((item: EventPlan) => item.id)).toEqual([first.id, later.id, vip.id]);
    expect(page.props.selectedItinerary).toBeNull();
    expect(floor.get).not.toHaveBeenCalled();
    expect(readSavedEntertainmentDay).not.toHaveBeenCalled();
  });

  it("passes through a warning when upcoming VIP bookings are unavailable", async () => {
    const sourceWarning = "Upcoming VIP bookings could not be loaded.";
    vi.mocked(loadStaffEventPlans).mockResolvedValue({ plans: [first], sync: null, unfinishedEventIds: [], sourceWarning });
    const page = await ItinerariesPage({ searchParams: Promise.resolve({}) });
    expect(page.props.sourceWarning).toBe(sourceWarning);
    expect(page.props.items.map((item: EventPlan) => item.id)).toEqual([first.id]);
    expect(page.props.selectedItinerary).toMatchObject({ id: first.id, date: first.date });
  });

  it.each(["", "2026-02-30", [first.date, later.date]])("keeps event choices without building details for malformed dates: %j", async (date) => {
    const page = await ItinerariesPage({ searchParams: Promise.resolve({ eventId: String(later.id), date }) });
    expect(page.props.items.map((item: EventPlan) => item.id)).toContain(later.id);
    expect(page.props.selectedItinerary).toBeNull();
    expect(findEventPlanById).not.toHaveBeenCalled();
    expect(floor.get).not.toHaveBeenCalled();
    expect(readSavedEntertainmentDay).not.toHaveBeenCalled();
  });

  it("resolves a qualified VIP event ID and loads only its date", async () => {
    const page = await ItinerariesPage({ searchParams: Promise.resolve({ eventId: vip.source_event_id, date: vip.date }) });
    expect(loadStaffContract).not.toHaveBeenCalled();
    expect(page.props.contactFirstName).toBeNull();
    expect(findEventPlanById).not.toHaveBeenCalled();
    expect(floor.get).toHaveBeenCalledExactlyOnceWith(vip.date);
    expect(readSavedEntertainmentDay).toHaveBeenCalledExactlyOnceWith(vip.date);
    expect(page.props.selectedItinerary).toMatchObject({ id: vip.id, source_event_id: vip.source_event_id });
  });

  it("honors an explicit non-archived past event requested by its legacy numeric URL", async () => {
    const past = { ...first, id: 14, date: "2026-10-21" };
    vi.mocked(findEventPlanById).mockResolvedValue(past);
    const page = await ItinerariesPage({ searchParams: Promise.resolve({ eventId: String(past.id) }) });
    expect(floor.get).toHaveBeenCalledExactlyOnceWith(past.date);
    expect(readSavedEntertainmentDay).toHaveBeenCalledExactlyOnceWith(past.date);
    expect(page.props.items[0]).toMatchObject({ id: past.id, date: past.date });
    expect(page.props.selectedItinerary).toMatchObject({ id: past.id, date: past.date });
  });

  it("does not build an itinerary for the wrong date or an archived event", async () => {
    vi.mocked(findEventPlanById).mockResolvedValue(later);
    const mismatched = await ItinerariesPage({ searchParams: Promise.resolve({ eventId: String(later.id), date: first.date }) });
    expect(mismatched.props.selectedItinerary).toBeNull();
    vi.mocked(loadAdminState).mockResolvedValue({ ...emptyAdminState(), archivedEventIds: [later.id] });
    const archived = await ItinerariesPage({ searchParams: Promise.resolve({ eventId: String(later.id), date: later.date }) });
    expect(archived.props.selectedItinerary).toBeNull();
    expect(loadStaffContract).not.toHaveBeenCalled();
    expect(archived.props.items.map((item: EventPlan) => item.id)).not.toContain(later.id);
    expect(floor.get).not.toHaveBeenCalled();
    expect(readSavedEntertainmentDay).not.toHaveBeenCalled();
  });
});
