import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ cookies: vi.fn(), hasAdminSession: vi.fn(), syncOriginalContracts: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ cookies: mocks.cookies }));
vi.mock("@/lib/admin-auth", () => ({ hasAdminSession: mocks.hasAdminSession }));
vi.mock("@/lib/operations/contract-sync", async (original) => ({ ...await original<typeof import("@/lib/operations/contract-sync")>(), syncOriginalContracts: mocks.syncOriginalContracts }));

import { POST, maxDuration } from "../route";

const input = { date: "2026-12-10", eventIds: ["77"] };
function request(body: unknown = input, origin: string | null = "https://eventhost.invalid") {
  return new Request("https://eventhost.invalid/api/admin/contracts/sync", {
    method: "POST", headers: { "content-type": "application/json", ...(origin ? { origin } : {}) }, body: JSON.stringify(body),
  });
}
describe("Admin exact contract backfill route", () => {
  beforeEach(() => {
    vi.stubEnv("NODE_ENV", "production"); vi.stubEnv("VERCEL_ENV", "production");
    mocks.cookies.mockReset().mockResolvedValue({ get: vi.fn() }); mocks.hasAdminSession.mockReset().mockReturnValue(true);
    mocks.syncOriginalContracts.mockReset().mockResolvedValue({ date: input.date, updated: 1, written: 1, incomplete: false, results: [{ eventId: "77", status: "updated" }] });
  });
  afterEach(() => vi.unstubAllEnvs());

  it("requires an existing Admin session", async () => {
    mocks.hasAdminSession.mockReturnValueOnce(false);
    expect((await POST(request())).status).toBe(401); expect(mocks.syncOriginalContracts).not.toHaveBeenCalled();
  });
  it.each(["https://external.invalid", null])("requires the same-origin operational request: %s", async (origin) => {
    expect((await POST(request(input, origin))).status).toBe(403);
    expect(mocks.cookies).not.toHaveBeenCalled(); expect(mocks.syncOriginalContracts).not.toHaveBeenCalled();
  });
  it.each(["preview", "development", ""])("cannot backfill from a non-production deployment: %s", async (deployment) => {
    vi.stubEnv("VERCEL_ENV", deployment); vi.stubEnv("EVENT_HOST_REVIEW_ONLY", "true");
    expect((await POST(request())).status).toBe(403);
    expect(mocks.cookies).not.toHaveBeenCalled(); expect(mocks.syncOriginalContracts).not.toHaveBeenCalled();
  });
  it.each([null, { ...input, eventIds: [] }, { ...input, eventIds: ["77", "77"] }, { ...input, eventIds: ["077"] },
    { ...input, eventIds: Array.from({ length: 16 }, (_, i) => String(i + 1)) }, { ...input, date: "2026-02-30" }, { ...input, url: "https://private.invalid/" }])(
    "rejects invalid input before work", async (body) => {
      expect((await POST(request(body))).status).toBe(400); expect(mocks.syncOriginalContracts).not.toHaveBeenCalled();
    },
  );
  it("rejects invalid JSON without starting work", async () => {
    const bad = new Request("https://eventhost.invalid/api/admin/contracts/sync", { method: "POST", headers: { origin: "https://eventhost.invalid" }, body: "{" });
    expect((await POST(bad)).status).toBe(400); expect(mocks.syncOriginalContracts).not.toHaveBeenCalled();
  });
  it("returns only the service's safe summary with private cache headers", async () => {
    const response = await POST(request());
    expect(response.status).toBe(200); expect(response.headers.get("cache-control")).toBe("private, no-store, max-age=0");
    expect(response.headers.get("referrer-policy")).toBe("no-referrer"); expect(response.headers.get("vary")).toBe("Cookie");
    expect(await response.json()).toMatchObject({ updated: 1, incomplete: false });
    expect(mocks.syncOriginalContracts).toHaveBeenCalledExactlyOnceWith(input); expect(maxDuration).toBe(240);
  });
  it("does not present a partial update as complete", async () => {
    mocks.syncOriginalContracts.mockResolvedValueOnce({ updated: 0, conflicts: 1, incomplete: true, results: [{ eventId: "77", status: "conflict" }] });
    const response = await POST(request());
    expect(response.status).toBe(200); expect(await response.json()).toMatchObject({ conflicts: 1, incomplete: true });
  });
  it("returns a generic failure without provider, customer or credential details", async () => {
    mocks.syncOriginalContracts.mockRejectedValueOnce(new Error("PRIVATE source URL and POC and OAuth secret"));
    const response = await POST(request()); expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ error: "Contracts could not be checked. Existing event edits were retained; reload before trying again." });
  });
});
