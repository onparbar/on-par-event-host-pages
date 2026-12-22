import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const getEntertainmentDay = vi.fn();
const readPlan = vi.fn();

vi.mock("@/lib/floor-plans/storage", () => ({
  getFloorPlanStorage: () => ({ get: readPlan }),
}));

vi.mock("@/lib/entertainment/sync", () => ({
  getEntertainmentDay,
}));

function request(
  query = "from=2026-08-04&to=2026-08-11",
  token = "test-entertainment-service-token",
) {
  return new Request(`https://example.test/api/entertainment-schedule?${query}`, {
    headers: token ? { authorization: `Bearer ${token}` } : undefined,
  });
}

function reservation(date: string, resourceId: string) {
  return {
    id: `${date}:${resourceId}`,
    tripleseatEventId: "tripleseat-event-1",
    localEventId: "local-event-1",
    eventName: "Redacted Event",
    operatingDate: date,
    resourceId,
    resourceName: "Bowling Lane 1",
    resourceCategory: "bowling",
    startAt: `${date}T17:00:00.000Z`,
    endAt: `${date}T19:00:00.000Z`,
    eventColor: "#297025",
    source: "tripleseat",
    manualOverride: false,
    needsReview: false,
    updatedAt: `${date}T12:00:00.000Z`,
    notes: "Must not be exposed",
    tripleseatBookingId: "booking-must-not-be-exposed",
  };
}

const date = "2026-08-04";
function savedPlan() {
  return {
    eventDate: date, status: "Needs Review", updatedAt: "2026-08-01T13:00:00Z",
    events: [{ id: "party", tripleseatEventId: "42", name: "Summer event", status: "DEFINITE",
      color: "#297025", contractedAreaIds: ["main-dining"], source: { food: [], entertainment: [], operationalNotes: ["private note"] } }],
    reservations: [{ id: "vip", floorPlanEventId: "party", areaId: "vip-1", reservationType: "room",
      startAt: "2026-08-04T18:00:00-04:00", endAt: "2026-08-04T21:00:00-04:00", source: "manual", lockedByUser: true }],
  };
}

async function readDay() {
  const { GET } = await import("../route");
  const response = await GET(request(`from=${date}&to=${date}`));
  expect(response.status).toBe(200);
  return (await response.json()).reservations;
}

describe("read-only entertainment schedule service API", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    readPlan.mockResolvedValue(null);
    vi.stubEnv(
      "ENTERTAINMENT_SCHEDULE_API_TOKEN",
      "test-entertainment-service-token",
    );
    getEntertainmentDay.mockImplementation(async (date: string) => ({
      reservations: [reservation(date, "bowling-1")],
    }));
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("rejects missing, incorrect, and unconfigured bearer tokens", async () => {
    const { GET } = await import("../route");

    for (const candidate of [request(undefined, ""), request(undefined, "wrong")]) {
      const response = await GET(candidate);
      expect(response.status).toBe(401);
      expect(response.headers.get("www-authenticate")).toBe("Bearer");
    }

    vi.stubEnv("ENTERTAINMENT_SCHEDULE_API_TOKEN", "");
    expect((await GET(request())).status).toBe(401);
    expect(getEntertainmentDay).not.toHaveBeenCalled();
    expect(readPlan).not.toHaveBeenCalled();
  });

  it("requires a valid inclusive range of no more than 31 days", async () => {
    const { GET } = await import("../route");
    for (const query of [
      "from=08/04/2026&to=2026-08-11",
      "from=2026-08-12&to=2026-08-11",
      "from=2026-08-01&to=2026-09-01",
      "from=2026-08-04",
    ]) {
      expect((await GET(request(query))).status).toBe(400);
    }
    expect(getEntertainmentDay).not.toHaveBeenCalled();
  });

  it("returns a sanitized, sorted reservation projection for every date", async () => {
    getEntertainmentDay.mockImplementation(async (date: string) => ({
      reservations:
        date === "2026-08-04"
          ? [
              reservation(date, "bowling-2"),
              {
                ...reservation(date, "bowling-1"),
                tripleseatEventId: null,
              },
            ]
          : [reservation(date, "bowling-1")],
    }));
    const { GET } = await import("../route");
    const response = await GET(
      request("from=2026-08-04&to=2026-08-05"),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(getEntertainmentDay).toHaveBeenCalledTimes(2);
    expect(getEntertainmentDay).toHaveBeenNthCalledWith(1, "2026-08-04", expect.objectContaining({ readOnly: true }));
    expect(getEntertainmentDay).toHaveBeenNthCalledWith(2, "2026-08-05", expect.objectContaining({ readOnly: true }));
    const payload = await response.json();
    expect(payload).toMatchObject({
      from: "2026-08-04",
      to: "2026-08-05",
      timeZone: "America/New_York",
      reservationCount: 3,
    });
    expect(payload.reservations.map((item: { id: string }) => item.id)).toEqual([
      "2026-08-04:bowling-1",
      "2026-08-04:bowling-2",
      "2026-08-05:bowling-1",
    ]);
    expect(payload.reservations[0]).toMatchObject({
      eventId: "local-event-1",
      eventName: "Redacted Event",
      resourceId: "bowling-1",
      resourceName: "Bowling Lane 1",
      startAt: "2026-08-04T17:00:00.000Z",
      endAt: "2026-08-04T19:00:00.000Z",
    });
    expect(payload.reservations[0]).not.toHaveProperty("notes");
    expect(payload.reservations[0]).not.toHaveProperty("tripleseatBookingId");
  });

  it("exports saved VIP overflow from the same snapshot used by the schedule, without leaking plan details", async () => {
    const plan = savedPlan();
    readPlan.mockResolvedValue(plan);
    getEntertainmentDay.mockImplementation(async (day, options) => {
      expect(await options.floorPlanStorage.get(day)).toBe(plan);
      return { reservations: [reservation(date, "bowling-1")] };
    });
    const { GET } = await import("../route");
    const response = await GET(request(`from=${date}&to=${date}`));
    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(readPlan).toHaveBeenCalledTimes(1);
    expect(payload.reservationCount).toBe(2);
    expect(payload.reservations[1]).toMatchObject({
      eventId: "42", resourceId: "private-room-vip-1", resourceName: "VIP 1", source: "floor-plan",
      operatingDate: date, startAt: "2026-08-04T22:00:00.000Z", endAt: "2026-08-05T01:00:00.000Z",
    });
    expect(JSON.stringify(payload)).not.toContain("private note");
  });

  it("adds only the uncovered parts of the room interval and retains manual schedule IDs", async () => {
    const plan = savedPlan();
    const room = plan.reservations[0];
    plan.reservations.push({ ...room, id: "duplicate", reservationType: "seating" },
      { ...room, id: "second", areaId: "vip-2", source: "generated", lockedByUser: false });
    readPlan.mockResolvedValue(plan);
    const manual = { ...reservation(date, "private-room-vip-1"), source: "manual", manualOverride: true,
      localEventId: "42", tripleseatEventId: null, startAt: "2026-08-04T23:00:00Z", endAt: "2026-08-05T00:00:00Z" };
    getEntertainmentDay.mockResolvedValue({ reservations: [manual] });
    const rows = await readDay();
    expect(rows).toMatchObject([
      { resourceId: "private-room-vip-1", startAt: "2026-08-04T22:00:00.000Z", endAt: "2026-08-04T23:00:00.000Z" },
      { resourceId: "private-room-vip-2", startAt: "2026-08-04T22:00:00.000Z", endAt: "2026-08-05T01:00:00.000Z" },
      { id: manual.id, source: "manual" },
      { resourceId: "private-room-vip-1", startAt: "2026-08-05T00:00:00.000Z", endAt: "2026-08-05T01:00:00.000Z" },
    ]);
    expect(await readDay()).toEqual(rows);
    getEntertainmentDay.mockResolvedValue({ reservations: [{ ...manual, startAt: room.startAt, endAt: room.endAt }] });
    expect(await readDay()).toMatchObject([{ id: manual.id }, { resourceId: "private-room-vip-2" }]);
  });

  it("ignores food tables, decor, adjacent seats, missing times, inactive events and archived plans", async () => {
    const plan = savedPlan();
    const row = plan.reservations[0];
    getEntertainmentDay.mockResolvedValue({ reservations: [] });
    readPlan.mockResolvedValue({ ...plan, reservations: [
      { ...row, reservationType: "food-table" }, { ...row, reservationType: "custom" },
      { ...row, areaId: "vip2-food-table" }, { ...row, areaId: "vip1-extra-front-1" },
      { ...row, areaId: "vip1-conversation-wall" }, { ...row, startAt: null },
    ] });
    expect(await readDay()).toEqual([]);
    for (const status of ["CANCELLED", "Lost", "Unconfirmed", "PROSPECT"]) {
      readPlan.mockResolvedValue({ ...plan, events: [{ ...plan.events[0], status }] });
      expect(await readDay()).toEqual([]);
    }
    readPlan.mockResolvedValue({ ...plan, status: "Archived" });
    expect(await readDay()).toEqual([]);
  });

  it("does not re-create moved or cancelled native guest bookings, but covers a second staff-assigned room", async () => {
    const plan = savedPlan();
    plan.events[0].tripleseatEventId = "vip-native";
    plan.events[0].contractedAreaIds = ["vip-1"];
    plan.reservations.push({ ...plan.reservations[0], id: "extra", areaId: "vip-2" });
    plan.reservations[0].source = "generated";
    readPlan.mockResolvedValue(plan);
    const native = { ...reservation(date, "private-room-vip-1"), source: "vip-prep", tripleseatEventId: "vip-native" };
    getEntertainmentDay.mockResolvedValue({ reservations: [native] });
    expect(await readDay()).toMatchObject([{ id: native.id }, { resourceId: "private-room-vip-2" }]);
    getEntertainmentDay.mockResolvedValue({ reservations: [] });
    expect(await readDay()).toEqual([]);
  });

  it("does not advertise a partial schedule when a saved floor plan cannot be read", async () => {
    readPlan.mockRejectedValue(new Error("private error"));
    const { GET } = await import("../route");
    const response = await GET(request("from=2026-08-04&to=2026-08-04"));
    expect(response.status).toBe(502);
    expect(await response.text()).not.toContain("private error");
  });

  it("returns a safe upstream error", async () => {
    getEntertainmentDay.mockRejectedValue(new Error("database detail"));
    const { GET } = await import("../route");
    const response = await GET(request());

    expect(response.status).toBe(502);
    await expect(response.json()).resolves.toEqual({
      error: "Unable to load the saved entertainment schedule.",
    });
  });
});
