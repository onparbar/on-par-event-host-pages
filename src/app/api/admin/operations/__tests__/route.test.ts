import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hasAdminSession } from "@/lib/admin-auth";
import { loadAdminOperations } from "@/lib/admin-operations-loader";
import { PUT, GET } from "../route";

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ cookies: async () => ({}) }));
vi.mock("@/lib/admin-auth", () => ({ hasAdminSession: vi.fn() }));
vi.mock("@/lib/admin-operations-loader", () => ({ loadAdminOperations: vi.fn() }));

const request = (range: string) => new Request(`http://localhost/api/admin/operations?${range}`);

describe("Admin readiness sign-off", () => {
  const change = { date: "2027-01-05", eventId: 23, area: "Kitchen", fingerprint: "a".repeat(64), approvedAt: null };
  const put = (body: unknown, origin = "http://localhost") => PUT(new Request("http://localhost/api/admin/operations",
    { method: "PUT", headers: { origin }, body: JSON.stringify(body) }));

  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(hasAdminSession).mockReturnValue(true);
  });
  afterEach(() => { vi.unstubAllEnvs(); });

  it("requires an Admin session, same origin and a writable deployment", async () => {
    expect((await put(change, "https://other.example")).status).toBe(403);
    vi.mocked(hasAdminSession).mockReturnValue(false);
    expect((await put(change)).status).toBe(401);
    vi.mocked(hasAdminSession).mockReturnValue(true);
    vi.stubEnv("VERCEL_ENV", "preview");
    vi.stubEnv("EVENT_HOST_REVIEW_ONLY", "true");
    expect((await put(change)).status).toBe(403);
    expect(loadAdminOperations).not.toHaveBeenCalled();
  });

  it("rejects invalid or unflagged cells and outdated requests", async () => {
    for (const invalid of [{ date: "2027-02-29" }, { eventId: 0 }, { area: "all" }, { fingerprint: "" }]) {
      expect((await put({ ...change, ...invalid })).status).toBe(400);
    }
    expect(loadAdminOperations).not.toHaveBeenCalled();
    vi.mocked(loadAdminOperations).mockResolvedValue({
      generatedAt: "", windowStart: change.date, windowEnd: change.date, warnings: [], conflicts: [],
      completeness: [{ eventId: change.eventId, date: change.date, eventName: "Test", time: "", color: "", checks: [],
        issueCount: 1, readiness: { Kitchen: { fingerprint: change.fingerprint, approvedAt: "2026-12-27T12:00:00Z" } } }],
    });
    expect((await put({ ...change, area: "Staff" })).status).toBe(409);
    expect((await put(change)).status).toBe(409);
    expect((await put({ ...change, fingerprint: "b".repeat(64) })).status).toBe(409);
  });
});

describe("admin operations calendar", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(hasAdminSession).mockReturnValue(true);
  });

  it("checks Admin access before reading records", async () => {
    vi.mocked(hasAdminSession).mockReturnValue(false);
    const response = await GET(request("startDate=2026-12-07&endDate=2026-12-07"));
    expect(response.status).toBe(401);
    expect(loadAdminOperations).not.toHaveBeenCalled();
  });

  it.each([
    "",
    "startDate=2027-01-05",
    "startDate=2027-02-29&endDate=2027-03-02",
    "startDate=2027-01-10&endDate=2027-01-09",
    "startDate=2027-03-01&endDate=2027-04-01",
    "startDate=2027-01-08T00:00:00Z&endDate=2027-01-09",
  ])("rejects invalid or overlong range %s before reading records", async (range) => {
    expect((await GET(request(range))).status).toBe(400);
    expect(loadAdminOperations).not.toHaveBeenCalled();
  });

  it.each([
    ["2026-12-07", "2026-12-07"],
    ["2026-12-27", "2027-01-02"],
    ["2027-03-01", "2027-03-31"],
  ])("loads an inclusive private range %s to %s", async (startDate, endDate) => {
    const review = { windowStart: startDate, windowEnd: endDate, generatedAt: "2026-12-23T16:00:00Z",
      warnings: [], completeness: [], conflicts: [] };
    vi.mocked(loadAdminOperations).mockResolvedValue(review);
    const response = await GET(request(`startDate=${startDate}&endDate=${endDate}`));
    expect(loadAdminOperations).toHaveBeenCalledWith(expect.any(Date), { startDate, endDate });
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(response.headers.get("vary")).toBe("Cookie");
    expect(await response.json()).toEqual(review);
  });

  it("does not expose internal failure details or return an empty success", async () => {
    vi.mocked(loadAdminOperations).mockRejectedValue(new Error("Storage details"));
    const response = await GET(request("startDate=2026-12-07&endDate=2026-12-07"));
    expect(response.status).toBe(502);
    expect(await response.text()).not.toContain("Storage details");
  });
});
