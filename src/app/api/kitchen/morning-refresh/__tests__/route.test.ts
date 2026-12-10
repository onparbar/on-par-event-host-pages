import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const refreshMorningKitchen = vi.hoisted(() => vi.fn());
vi.mock("@/lib/kitchen/morning-refresh", () => ({ refreshMorningKitchen }));

import { GET } from "../route";

const result = { date: "2026-12-10", refreshed: true, eventCount: 3, retainedUnverifiedCount: 0 };
const request = (authorization?: string) => new Request("https://example.test/api/kitchen/morning-refresh", {
  headers: authorization ? { authorization } : undefined,
});

describe("scheduled morning Kitchen refresh route", () => {
  beforeEach(() => {
    vi.stubEnv("CRON_SECRET", "test-cron-secret");
    refreshMorningKitchen.mockReset().mockResolvedValue(result);
  });
  afterEach(() => vi.unstubAllEnvs());

  it.each([undefined, "Bearer wrong", "Bearer test-cron-secrex", "Basic test-cron-secret"])(
    "rejects invalid authorization without running the worker: %s", async (authorization) => {
      const response = await GET(request(authorization));
      expect(response.status).toBe(401); expect(response.headers.get("cache-control")).toBe("private, no-store");
      await expect(response.json()).resolves.toEqual({ error: "Unauthorized." });
      expect(refreshMorningKitchen).not.toHaveBeenCalled();
    },
  );

  it.each([undefined, "", "  "])("fails closed without a configured secret: %s", async (secret) => {
    vi.stubEnv("CRON_SECRET", secret);
    expect((await GET(request("Bearer test-cron-secret"))).status).toBe(401);
    expect(refreshMorningKitchen).not.toHaveBeenCalled();
  });

  it("runs only with the configured cron bearer and returns a source-count summary", async () => {
    vi.stubEnv("CRON_SECRET", " test-cron-secret ");
    const response = await GET(request("Bearer test-cron-secret"));
    expect(response.status).toBe(200); expect(response.headers.get("cache-control")).toBe("private, no-store");
    await expect(response.json()).resolves.toEqual(result);
    expect(refreshMorningKitchen).toHaveBeenCalledExactlyOnceWith();
  });

  it("reports a skipped non-production or wrong-hour job without pretending it refreshed", async () => {
    const skipped = { date: null, refreshed: false, skipped: "non-production" };
    refreshMorningKitchen.mockResolvedValueOnce(skipped);
    const response = await GET(request("Bearer test-cron-secret"));
    expect(response.status).toBe(200); await expect(response.json()).resolves.toEqual(skipped);
  });

  it("returns 503 without leaking private provider errors or credentials", async () => {
    refreshMorningKitchen.mockRejectedValueOnce(new Error("private upstream failure test-cron-secret"));
    const response = await GET(request("Bearer test-cron-secret"));
    expect(response.status).toBe(503); expect(response.headers.get("cache-control")).toBe("private, no-store");
    const body = await response.json();
    expect(body).toEqual({ error: "The morning Kitchen refresh could not complete. Saved checklists remain available; check the Kitchen sync status." });
    expect(JSON.stringify(body)).not.toMatch(/private upstream|test-cron-secret/);
  });

  it("returns 503 with a count-only incomplete summary when saved events could not be reverified", async () => {
    const partial = { ...result, eventCount: 2, retainedUnverifiedCount: 1, incomplete: true };
    refreshMorningKitchen.mockResolvedValueOnce(partial);
    const response = await GET(request("Bearer test-cron-secret"));
    expect(response.status).toBe(503); expect(response.headers.get("cache-control")).toBe("private, no-store");
    await expect(response.json()).resolves.toEqual(partial);
  });
});
