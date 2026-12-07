import { describe, expect, it } from "vitest";
import EntertainmentSchedulesPage from "../page";

describe("entertainment source editor page", () => {
  it("loads the linked operating day and exact reservation, not today's default", async () => {
    const query = { date: "2026-12-10", eventId: "77", reservationId: "redacted-block-id" };
    const page = await EntertainmentSchedulesPage({ searchParams: Promise.resolve(query) });
    expect(page.props).toMatchObject({ initialDate: query.date, requestedEdit: query });
  });

  it("keeps normal date browsing locked without a reservation link", async () => {
    const page = await EntertainmentSchedulesPage({ searchParams: Promise.resolve({ date: "2026-12-10", eventId: "77" }) });
    expect(page.props).toMatchObject({ initialDate: "2026-12-10", requestedEdit: null });
  });

  it("does not enable the editor for malformed or duplicated query values", async () => {
    const page = await EntertainmentSchedulesPage({ searchParams: Promise.resolve({ date: "2026-02-30", reservationId: ["one", "two"] }) });
    expect(page.props.requestedEdit).toBeNull();
    expect(page.props.initialDate).not.toBe("2026-02-30");
  });
});
