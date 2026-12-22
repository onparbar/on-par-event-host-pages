import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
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
  calculateEntertainmentColumnWidth,
  calculateEntertainmentFitRowHeight,
  manualEntertainmentReservationDraft,
  ReservationModal,
  ReservationDetails,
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
    [1912, 952],
    [1358, 675],
    [1341, 666],
    [1255, 623],
    [1180, 586],
    [1123, 557],
    [1024, 508],
    [960, 476],
    [900, 446],
    [892, 442],
    [700, 346],
    [4000, 1996],
  ])("fits two columns and the gap in %ipx at %ipx per column", (width, columnWidth) => {
    expect(calculateEntertainmentColumnWidth(width)).toBe(columnWidth);
  });

  it.each([
    [580, 15, 2, 33.8],
    [448, 15, 3, 23.4],
    [448, 16, 3, 21.9375],
    [270, 15, 3, 12],
    [4000, 15, 2, 60],
  ])(
    "fits %ipx with %i slots and %i category headers at %fpx per row",
    (height, slots, groups, rowHeight) => {
      expect(calculateEntertainmentFitRowHeight(height, slots, groups)).toBeCloseTo(rowHeight);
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

describe("locked schedule reservations", () => {
  const lanes = [
    reservation(),
    reservation({ id: "reservation-2", resourceId: "bowling-2", resourceName: "Bowling Lane 2" }),
  ];

  beforeEach(() => {
    vi.useFakeTimers({ now: new Date("2026-08-12T16:00:00Z") });
    return () => { vi.useRealTimers(); };
  });

  it("shows one translucent booking for adjacent lanes and counts both at the day's first start", () => {
    const html = renderToStaticMarkup(createElement(EntertainmentScheduleDashboard, {
      initialDate: loadedPayload.date, initialPayload: { ...loadedPayload, reservations: lanes },
    }));
    expect(html.match(/class="entertainment-reservation-block[\s"]/g)).toHaveLength(1);
    expect(html).toMatch(/aria-label="[^"]*Bowling 1–2[^"]*" aria-haspopup="dialog"/);
    expect(html).toContain("background-color:#0F766Ecc");
    expect(html.replace(/<[^>]+>/g, " ")).toMatch(/\b2\s*\/\s*30\s+booked/);
  });

  it("shows grouped resources, time, duration and notes without edit controls or private metadata", () => {
    const bookings = [lanes.map((row) => ({
      ...row, source: "vip-prep" as const, notes: "Set up early & check lanes",
      sourceReference: "internal-reference", updatedBy: "internal-user",
    }))];
    const html = renderToStaticMarkup(createElement(ReservationDetails, {
      bookings, conflicts: [], onClose: vi.fn(),
    }));
    expect(html).toContain("Current Event");
    expect(html).toContain("Bowling 1–2");
    expect(html).toContain("Friday, August 14, 2026");
    expect(html).toContain("12:00 PM – 2:00 PM ET · 2 hours");
    expect(html).toContain("On Par Bookings");
    expect(html).toContain("Set up early &amp; check lanes");
    expect(html).not.toMatch(/<input|<textarea|<select|Save|internal-reference|internal-user/);
  });

  it("shows both overlapping bookings on one tile, including the exact conflict time", () => {
    const other = reservation({ id: "alternate", eventName: "Walk-in", needsReview: true });
    const html = renderToStaticMarkup(createElement(ReservationDetails, {
      bookings: [[lanes[0]], [other]], onClose: vi.fn(),
      conflicts: [{
        id: "overlap", resourceId: other.resourceId, resourceName: other.resourceName,
        reservationIds: [lanes[0].id, other.id], eventNames: [lanes[0].eventName, other.eventName],
        startAt: other.startAt, endAt: other.endAt,
      }],
    }));
    expect(html.match(/<article>/g)).toHaveLength(2);
    expect(html).toContain("Overlaps Walk-in · 12:00 PM – 2:00 PM");
    expect(html).toContain("Overlaps Current Event");
    expect(html).toContain("Needs review");
    expect(html).not.toContain("booking-notes");
  });

  it("shows each conflicting reservation without counting its lane twice", () => {
    const overlap = reservation({
      id: "reservation-3", localEventId: "78", tripleseatEventId: "78", eventName: "Other Event",
    });
    const html = renderToStaticMarkup(createElement(EntertainmentScheduleDashboard, {
      initialDate: loadedPayload.date,
      initialPayload: {
        ...loadedPayload,
        reservations: [...lanes, overlap],
        conflicts: [{
          id: "conflict-1", resourceId: overlap.resourceId, resourceName: overlap.resourceName,
          startAt: overlap.startAt, endAt: overlap.endAt,
          reservationIds: [lanes[0].id, overlap.id], eventNames: [lanes[0].eventName, overlap.eventName],
        }],
      },
    }));
    expect(html.match(/class="entertainment-reservation-block[\s"]/g)).toHaveLength(3);
    expect(html.match(/class="entertainment-reservation-block[^"]*has-conflict/g)).toHaveLength(2);
    expect(html).not.toContain("Bowling 1–2");
    expect(html.replace(/<[^>]+>/g, " ")).toMatch(/\b2\s*\/\s*30\s+booked/);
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
    expect(html).toContain('aria-label="Reset entertainment schedule zoom from 100% to 100%"');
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

  it("balances 15 resources per column with private rooms below darts and shuffleboard", () => {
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
    expect(mainColumn.match(/data-category="[^"]+"/g)).toEqual([
      'data-category="bowling"', 'data-category="pool"',
    ]);
    expect(compactColumn.match(/data-category="[^"]+"/g)).toEqual([
      'data-category="darts"', 'data-category="shuffleboard"', 'data-category="private-rooms"',
    ]);
    for (const column of [mainColumn, compactColumn]) {
      expect(column.match(/class="entertainment-resource-row"/g)).toHaveLength(15);
    }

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

    expect(html).not.toContain("has-category-border");
    for (const category of ["bowling", "pool", "darts", "shuffleboard", "private-rooms"]) {
      expect(html).toContain(`category-${category}`);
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
