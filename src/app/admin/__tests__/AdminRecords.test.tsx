import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { AdminHistory, AdminSettings } from "../AdminRecords";

describe("Admin settings and edit history", () => {
  it("shows supplied connection statuses and waits for saved settings before enabling edits", () => {
    const html = renderToStaticMarkup(<AdminSettings
      connections={[{ name: "Tripleseat", detail: "Events & contracts", status: "Sync failed" }]}
      onSaved={vi.fn()} />);
    expect(html).toContain("Sync failed");
    expect(html).not.toContain("Synced ");
    expect(html).toContain("Loading reminder settings");
    expect(html).toMatch(/<input [^>]*disabled/);
    expect(html).toMatch(/<button [^>]*disabled/);
  });

  it("separates session changes from durable edits, using Eastern dates and guarded editor links", () => {
    const older = "2026-12-31T23:00:00Z";
    const newer = "2027-01-01T01:00:00Z";
    const html = renderToStaticMarkup(<AdminHistory today="2027-01-09"
      sessionChanges={[
        { at: older, label: "Entertainment reminder", detail: "5 min → 10 min" },
        { at: newer, label: "Staff assignment", detail: "Updated", href: "/?date=2027-01-09" },
      ]}
      events={[{ id: 7, name: "First event" }]}
      edits={{
        "7": { fields: { guest_count: 40, special_instructions: ["Private note"] }, updatedAt: older, sourceUpdatedAt: null },
        "8": { fields: { name: "New title" }, miniGolfQuantityOverrides: [{ index: 0, name: "Mini Golf", quantity: "42" }], updatedAt: newer, sourceUpdatedAt: null },
      }}
    />);
    expect(html.indexOf("Staff assignment")).toBeLessThan(html.indexOf("Entertainment reminder"));
    expect(html).toContain("Dec 31, 2026, 8:00 PM ET");
    expect(html).toContain('href="/admin/floor-plans?date=2027-01-09"');
    expect(html).toContain('href="/admin/itineraries?eventId=8"');
    expect(html.indexOf("New title")).toBeLessThan(html.indexOf("First event"));
    expect(html).toContain("Guest count · Instructions");
    expect(html).toContain("Mini Golf quantity");
    expect(html).not.toContain("Private note");
  });

  it("does not create history entries or a floor plan link when no records or date are available", () => {
    const html = renderToStaticMarkup(<AdminHistory today="" events={[]} edits={{}} sessionChanges={[]} />);
    expect(html).toContain("No changes saved in this session.");
    expect(html).toContain("No saved itinerary edits.");
    expect(html).toContain("Choose a plan date.");
    expect(html).not.toContain("href=");
  });
});
