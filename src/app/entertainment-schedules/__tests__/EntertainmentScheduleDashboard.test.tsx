import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type {
  EntertainmentDayPayload,
  EntertainmentReservation,
} from "@/lib/entertainment/types";

vi.mock("next/navigation", () => ({
  usePathname: () => "/entertainment-schedules",
}));

vi.mock("@/app/_components/EventWorkspace", () => ({
  EventWorkspaceActivities: () => createElement(
    "section",
    { "aria-label": "Selected event activities" },
    "This event’s entertainment",
  ),
  EventWorkspaceReminders: () => null,
}));

import EntertainmentScheduleDashboard, {
  calculateEntertainmentColumnSlotUnits,
  calculateEntertainmentFitRowHeight,
  calculateEntertainmentFitZoom,
  manualEntertainmentReservationDraft,
  ReservationModal,
} from "../EntertainmentScheduleDashboard";

const loadedPayload: EntertainmentDayPayload = {
  date: "2026-08-14",
  events: [],
  reservations: [],
  conflicts: [],
  sync: null,
  sourceMode: "mock",
  warnings: [],
  missingEnvironmentVariables: [],
  canEdit: true,
};

function reservation(
  overrides: Partial<EntertainmentReservation> = {},
): EntertainmentReservation {
  return {
    id: "reservation-1",
    syncKey: null,
    localEventId: "77",
    tripleseatEventId: "77",
    tripleseatBookingId: null,
    eventName: "Current Event",
    operatingDate: "2026-08-14",
    resourceId: "bowling-1",
    resourceCategory: "bowling",
    resourceName: "Bowling Lane 1",
    startAt: "2026-08-14T16:00:00.000Z",
    endAt: "2026-08-14T18:00:00.000Z",
    sourceStartAt: null,
    sourceEndAt: null,
    sourceResourceId: null,
    eventColor: "#0F766E",
    colorSource: "manual",
    source: "manual",
    sourceReference: null,
    manualOverride: true,
    hasSourceUpdate: false,
    needsReview: false,
    reviewIssues: [],
    autoAssigned: false,
    notes: "",
    sourceUpdatedAt: null,
    lastTripleseatSyncAt: null,
    active: true,
    createdAt: "2026-08-14T12:00:00.000Z",
    updatedAt: "2026-08-14T12:00:00.000Z",
    updatedBy: "test",
    ...overrides,
  };
}

describe("entertainment schedule kiosk fit", () => {
  it.each([
    [1912, 79],
    [1358, 50],
    [1341, 50],
    [1255, 45],
    [1180, 41],
    [1123, 38],
    [1024, 33],
    [960, 30],
    [900, 27],
    [892, 27],
    [4000, 120],
  ])("fits a %ipx schedule container at %i%%", (width, zoom) => {
    expect(calculateEntertainmentFitZoom(width)).toBe(zoom);
  });

  it.each([
    [580, 20, 10, 22],
    [448, 20, 10, 17],
    [448, 23, 10, 15],
    [300, 20, 10, 14],
    [4000, 20, 10, 22],
  ])(
    "fits resource rows inside %ipx with %i main and %i compact slots at %ipx",
    (height, mainSlots, compactSlots, rowHeight) => {
      expect(
        calculateEntertainmentFitRowHeight(
          height,
          mainSlots,
          compactSlots,
        ),
      ).toBe(rowHeight);
    },
  );

  it("counts overlapping reservations as extra vertical slots", () => {
    const reservations = [
      reservation(),
      reservation({
        id: "reservation-2",
        startAt: "2026-08-14T17:00:00.000Z",
        endAt: "2026-08-14T19:00:00.000Z",
      }),
    ];

    expect(
      calculateEntertainmentColumnSlotUnits(reservations, ["bowling"]),
    ).toBe(13);
    expect(
      calculateEntertainmentColumnSlotUnits(reservations, ["darts"]),
    ).toBe(5);
  });
});

describe("entertainment schedule dashboard controls", () => {
  it("places an accessible plus immediately between Edit and Save for a loaded day", () => {
    const html = renderToStaticMarkup(createElement(EntertainmentScheduleDashboard, {
      initialDate: loadedPayload.date, initialPayload: loadedPayload,
    }));
    expect(html).toMatch(/>Edit<\/button><button aria-label="Add reservation"/);
    const add = html.match(/<button[^>]*aria-label="Add reservation"[^>]*>/)?.[0];
    expect(add).toContain('title="Add reservation"');
    expect(add).not.toContain("disabled");
    expect(html.indexOf('aria-label="Add reservation"')).toBeLessThan(html.indexOf(">Save</button>"));
    expect(html).toContain("entertainment-schedule-card is-locked");
  });

  it.each([
    ["loading", undefined],
    ["read-only", { ...loadedPayload, canEdit: false }],
    ["another date", { ...loadedPayload, date: "2026-08-15" }],
  ] as const)("disables the plus when the schedule is %s", (_label, initialPayload) => {
    const html = renderToStaticMarkup(createElement(EntertainmentScheduleDashboard, {
      initialDate: loadedPayload.date, initialPayload,
    }));
    expect(html.match(/<button[^>]*aria-label="Add reservation"[^>]*>/)?.[0]).toContain("disabled");
  });

  it("opens a blank manual name and color form that requires an exact resource choice", () => {
    const draft = manualEntertainmentReservationDraft("2026-08-14", new Date("2026-08-14T16:00:00Z"));
    const html = renderToStaticMarkup(createElement(ReservationModal, {
      draft, events: [], conflicts: [], saving: false,
      onClose: vi.fn(), onRemove: vi.fn(), onRevert: vi.fn(), onSave: vi.fn(),
    }));
    expect(draft).toMatchObject({ reservation: null, eventId: "", eventName: "", resourceId: "", eventColor: "#297025", notes: "", reason: "", needsReview: false });
    expect(html).toContain("Manual / unlisted event");
    expect(html).toMatch(/<option value="" selected="">Choose a resource<\/option>/);
    expect(html).not.toMatch(/<option value="bowling-1" selected/);
    expect(html).toMatch(/<input(?=[^>]*autofocus)(?=[^>]*maxlength="200")/i);
    expect(html).toContain('value="#297025"');
    expect(html).toContain("Start date and time");
    expect(html).toContain("End date and time");
  });

  it("does not add a blank resource or autofocus to an existing reservation editor", () => {
    const saved = reservation();
    const html = renderToStaticMarkup(createElement(ReservationModal, {
      draft: { reservation: saved, operatingDate: saved.operatingDate, eventId: "77", eventName: saved.eventName, resourceId: saved.resourceId, startAt: "2026-08-14T12:00", endAt: "2026-08-14T14:00", eventColor: saved.eventColor, notes: "", reason: "", needsReview: false },
      events: [], conflicts: [], saving: false, onClose: vi.fn(), onRemove: vi.fn(), onRevert: vi.fn(), onSave: vi.fn(),
    }));
    expect(html).not.toContain("Choose a resource");
    expect(html).not.toContain("autofocus");
  });

  it("shows exact partial hours with clock times in schedule text and accessible details", () => {
    const html = renderToStaticMarkup(createElement(EntertainmentScheduleDashboard, {
      initialDate: "2026-08-14", initialPayload: { ...loadedPayload, reservations: [reservation({ startAt: "2026-08-14T21:30:00.000Z", endAt: "2026-08-14T23:00:00.000Z" })] },
    }));
    expect(html).toContain("1.5 hours");
    expect(html).toContain("5:30 PM");
    expect(html).toContain("7:00 PM");
    expect(html).not.toContain("90 minutes");
  });

  it.each([
    ["contract-explicit", "Explicit contract time"],
    ["event-start-default", "Event start default"],
    ["staff-override", "Staff override"],
    [null, "Source not recorded"],
  ] as const)("shows the %s start source and keeps contracted hours when the actual interval differs", (startTimeSource, label) => {
    const saved = reservation({ startTimeSource, contractedDurationMinutes: 120 });
    const html = renderToStaticMarkup(createElement(ReservationModal, {
      draft: { reservation: saved, operatingDate: "2026-08-14", eventId: "77", eventName: "Current Event", resourceId: "bowling-1", startAt: "2026-08-14T17:30", endAt: "2026-08-14T19:00", eventColor: "#0F766E", notes: "", reason: "", needsReview: false },
      events: [], conflicts: [], saving: false, onClose: vi.fn(), onRemove: vi.fn(), onRevert: vi.fn(), onSave: vi.fn(),
    }));
    expect(html).toContain("Start time source");
    expect(html).toContain(label);
    expect(html).toContain("1.5 hours");
    expect(html).toContain("Contracted duration");
    expect(html).toContain("2 hours");
    expect(html).toContain('value="2026-08-14T17:30"');
    expect(html).toContain('value="2026-08-14T19:00"');
  });

  it("keeps the activity-card panel out of the schedule editing area", () => {
    const html = renderToStaticMarkup(
      createElement(EntertainmentScheduleDashboard, {
        initialDate: "2026-08-14",
        initialPayload: loadedPayload,
      }),
    );

    expect(html).not.toContain('aria-label="Selected event activities"');
    expect(html).not.toContain("This event’s entertainment");
    expect(html).toContain(">Edit</button>");
    expect(html).toContain(">Save</button>");
    expect(html).toContain('data-layout-region="main"');
    expect(html).toContain('data-layout-region="compact"');
  });

  it("does not reserve a kiosk layout row for the removed activity cards", () => {
    const css = readFileSync(new URL("../../globals.css", import.meta.url), "utf8");

    expect(css).not.toContain(".staff-event-workspace > .entertainment-main > .event-workspace-panel");
    expect(css).not.toContain(".staff-event-workspace > .entertainment-main { grid-template-rows: auto auto minmax(0, 1fr) auto; }");
  });

  it("starts locked with explicit Edit and Save controls", () => {
    const html = renderToStaticMarkup(
      createElement(EntertainmentScheduleDashboard, {
        initialDate: "2026-08-14",
      }),
    );

    expect(html).toContain("entertainment-schedule-card is-locked");
    expect(html).toContain('aria-pressed="false"');
    expect(html).toContain(">Edit</button>");
    expect(html).toContain(">Save</button>");
    expect(html).toContain('aria-label="Entertainment schedule zoom"');
    expect(html).toContain("80%");
  });

  it("uses a collapsed Tripleseat event dropdown and removes the filter strip", () => {
    const html = renderToStaticMarkup(
      createElement(EntertainmentScheduleDashboard, {
        initialDate: "2026-08-14",
      }),
    );

    expect(html).toContain(
      '<details class="entertainment-event-panel">',
    );
    expect(html).toContain('class="entertainment-event-panel-body"');
    expect(html).toContain("Tripleseat events");
    expect(html).not.toContain("Search event name");
    expect(html).not.toContain("All Resources");
    expect(html).not.toContain("Review Conflicts");
  });

  it("uses the open right side for bordered, color-coded activity groups", () => {
    const html = renderToStaticMarkup(
      createElement(EntertainmentScheduleDashboard, {
        initialDate: "2026-08-14",
        initialPayload: loadedPayload,
      }),
    );

    const compactStart = html.indexOf('data-layout-region="compact"');
    expect(compactStart).toBeGreaterThan(0);

    const mainColumn = html.slice(0, compactStart);
    const compactColumn = html.slice(compactStart);
    expect(mainColumn).toContain('data-category="bowling"');
    expect(mainColumn).toContain('data-category="private-rooms"');
    expect(mainColumn).not.toContain('data-category="darts"');
    expect(compactColumn).toContain('data-category="darts"');
    expect(compactColumn).toContain('data-category="pool"');
    expect(compactColumn).toContain('data-category="shuffleboard"');
    expect(compactColumn).not.toContain('data-category="bowling"');
    expect(compactColumn).not.toContain('data-category="private-rooms"');

    expect(
      html.match(
        /class="entertainment-resource-row" data-resource-id="bowling-/g,
      ),
    ).toHaveLength(12);
    expect(
      html.match(
        /class="entertainment-resource-row" data-resource-id="darts-/g,
      ),
    ).toHaveLength(5);
    expect(
      html.match(
        /class="entertainment-resource-row" data-resource-id="pool-/g,
      ),
    ).toHaveLength(3);
    expect(
      html.match(
        /class="entertainment-resource-row" data-resource-id="shuffleboard-/g,
      ),
    ).toHaveLength(2);
    expect(
      html.match(
        /class="entertainment-resource-row" data-resource-id="private-room-/g,
      ),
    ).toHaveLength(8);

    for (const category of ["darts", "pool", "shuffleboard"]) {
      expect(html).toContain(
        `has-category-border category-${category}`,
      );
    }
  });

  it("uses compact time labels without reservation icons", () => {
    const html = renderToStaticMarkup(
      createElement(EntertainmentScheduleDashboard, {
        initialDate: "2026-08-14",
        initialPayload: {
          ...loadedPayload,
          reservations: [reservation()],
        },
      }),
    );

    expect(html).toContain("12–2p");
    expect(html).not.toContain("entertainment-source-icon");
    expect(html).not.toContain("entertainment-conflict-icon");
  });
});

describe("new manual reservation time defaults", () => {
  it.each([
    ["2026-12-10", "2026-12-10T14:59:59Z", "2026-12-10T10:00", "2026-12-10T11:00"],
    ["2026-12-10", "2026-12-10T15:00:00Z", "2026-12-10T10:00", "2026-12-10T11:00"],
    ["2026-12-10", "2026-12-10T18:37:00Z", "2026-12-10T13:30", "2026-12-10T14:30"],
    ["2026-12-10", "2026-12-10T18:38:00Z", "2026-12-10T13:45", "2026-12-10T14:45"],
    ["2026-12-10", "2026-12-11T05:59:59Z", "2026-12-11T00:45", "2026-12-11T01:00"],
    ["2026-12-10", "2026-12-11T06:00:00Z", "2026-12-10T10:00", "2026-12-10T11:00"],
    ["2026-12-11", "2026-12-10T18:00:00Z", "2026-12-11T10:00", "2026-12-11T11:00"],
    ["2026-07-02", "2026-07-03T04:45:00Z", "2026-07-03T00:45", "2026-07-03T01:00"],
  ])("uses the selected Eastern operating day %s at %s", (date, now, startAt, endAt) => {
    expect(manualEntertainmentReservationDraft(date, new Date(now))).toMatchObject({ operatingDate: date, startAt, endAt, resourceId: "", eventId: "", eventName: "" });
  });
});
