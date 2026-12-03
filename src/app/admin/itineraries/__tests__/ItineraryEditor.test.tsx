import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { emptyAdminState } from "@/lib/admin-types";
import type { ItineraryAsset } from "@/lib/event-plans/types";
import ItineraryEditor from "../ItineraryEditor";

const renderState = vi.hoisted(() => ({ saving: false }));
vi.mock("react", async (original) => {
  const react = await original<typeof import("react")>();
  return { ...react, useState: (initial: unknown) => react.useState(renderState.saving && initial === "idle" ? "saving" : initial) };
});
vi.mock("@/app/_components/PortalShell", () => ({ PortalShell: ({ children }: { children: React.ReactNode }) => createElement("main", null, children), PortalPageHeader: () => createElement("h1", null, "Edit Itineraries") }));

const base: ItineraryAsset = { id: 123, name: "Training event", date: "2026-10-21", day: "Wednesday", time: "6:00 PM - 8:00 PM", guest_count: 20, rooms: ["VIP 1"], color: "#297025", food: ["Dessert Platter: 1"], drink_options: [], entertainment: [{ name: "Bowling", quantity: "2 lanes", time: "6 PM - 7 PM", duration: "1 hour" }], verification_status: "Needs review" };

function render(event = base, initialState = emptyAdminState()) { return renderToStaticMarkup(createElement(ItineraryEditor, { base: event, events: [{ id: event.id, name: event.name, date: event.date }], initialState, initialUpdatedAt: null })); }

describe("itinerary save-in-flight editing lock", () => {
  beforeEach(() => { renderState.saving = false; });

  it("locks all editable fields and the event selector while a save or reset is in flight", () => {
    renderState.saving = true;
    const html = render();
    expect(html).toMatch(/<fieldset[^>]*class="admin-itinerary-edit-controls"[^>]*disabled=""/);
    expect(html).toMatch(/<select[^>]*disabled=""[^>]*name="eventId"/);
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*type="submit">Open event<\/button>/);
    const controls = html.slice(html.indexOf('class="admin-itinerary-edit-controls"'));
    expect(controls).toContain("Event name");
    expect(controls).toContain("Event instructions");
    expect(controls).toContain("Displayed entertainment");
    expect(controls).toContain("Add activity");
    expect(controls).toContain("Saving…");
  });

  it("allows editing again when a save is not in flight", () => {
    const html = render();
    expect(html).not.toMatch(/<fieldset[^>]*class="admin-itinerary-edit-controls"[^>]*disabled/);
    expect(html).not.toMatch(/<select[^>]*disabled=""[^>]*name="eventId"/);
    expect(html).toMatch(/<button[^>]*type="submit">Open event<\/button>/);
  });

  it("allows Mini Golf quantity edits while keeping its source activity locked and untimed", () => {
    const golf = { ...base, entertainment: [{ name: "Mini Golf", quantity: "20", time: "", duration: "" }] };
    const html = render(golf);
    expect(html.match(/<input[^>]*aria-label="Quantity 1"[^>]*>/)?.[0]).not.toContain("readOnly");
    expect(html).toMatch(/<input[^>]*aria-label="Quantity 1"[^>]*value="20"/);
    expect(html).toMatch(/<input[^>]*aria-label="Activity 1"[^>]*readOnly=""/);
    expect(html).toContain("Itinerary quantity only · Contract: 20 · Untimed");
    expect(html).not.toContain('aria-label="Time 1"');
    expect(html).not.toContain('aria-label="Duration 1"');
    expect(html).not.toContain("Remove activity 1");
    expect(html).toContain("Display edits do not change Tripleseat");
  });

  it("reloads a saved golf override without replacing the source contract quantity", () => {
    const golf = { ...base, entertainment: [{ name: "Mini Golf", quantity: "20", time: "", duration: "" }] };
    const html = render(golf, { ...emptyAdminState(), itineraryEditsByEvent: { 123: { updatedAt: "2026-10-21T15:00:00Z", sourceUpdatedAt: null, fields: {}, miniGolfQuantityOverrides: [{ index: 0, name: "Mini Golf", quantity: "35" }], miniGolfSourceSignature: JSON.stringify([{ name: "Mini Golf", quantity: "20" }]) } } });
    expect(html).toMatch(/<input[^>]*aria-label="Quantity 1"[^>]*value="35"/);
    expect(html).toContain("Itinerary quantity only · Contract: 20 · Untimed");
    expect(html).toMatch(/<button(?![^>]*disabled)[^>]*>Reset to source<\/button>/);
  });

  it("retains a saved golf row after a source replacement and makes the difference explicit", () => {
    const golf = { ...base, entertainment: [{ name: "Mini Golf - new contract row", quantity: "50", time: "", duration: "" }] };
    const html = render(golf, { ...emptyAdminState(), itineraryEditsByEvent: { 123: { updatedAt: "2026-10-21T15:00:00Z", sourceUpdatedAt: null, fields: {}, miniGolfQuantityOverrides: [{ index: 0, name: "Mini Golf", quantity: "35" }], miniGolfSourceSignature: JSON.stringify([{ name: "Mini Golf", quantity: "20" }]) } } });
    expect(html).toMatch(/<input[^>]*aria-label="Activity 1"[^>]*value="Mini Golf"/);
    expect(html).toMatch(/<input[^>]*aria-label="Quantity 1"[^>]*value="35"/);
    expect(html).toContain('role="alert"');
    expect(html).toContain("Needs review: source Mini Golf rows or quantities changed");
    expect(html).toContain("retained, not reassigned to new source rows");
    expect(html).toContain("Saved Admin quantity · Source changed · Untimed");
    expect(html).not.toContain("Contract: 50");
    expect(html).toContain("Saved Admin edits stay in place until you edit them again or choose Reset to source");
  });
});
