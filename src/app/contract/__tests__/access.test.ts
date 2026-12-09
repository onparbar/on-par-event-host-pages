import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { proxy } from "@/proxy";
afterEach(() => vi.unstubAllEnvs());

describe("Contract response privacy", () => {
  it("keeps the approved staff-safe view directly accessible but not browser/proxy cached", () => {
    const response = proxy(new NextRequest("https://event-host.invalid/contract?date=2026-12-10&eventId=501"));
    expect(response.headers.get("x-middleware-next")).toBe("1");
    expect(response.headers.get("cache-control")).toBe("private, no-store, max-age=0");
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
  });
  it("does not change private-source or protected-Preview write restrictions", () => {
    expect(proxy(new NextRequest("https://event-host.invalid/data/event-plan-data.json")).status).toBe(404);
    vi.stubEnv("VERCEL_ENV", "preview"); vi.stubEnv("EVENT_HOST_REVIEW_ONLY", "true");
    expect(proxy(new NextRequest("https://event-host.invalid/api/floor-plans", { method: "POST" })).status).toBe(403);
  });
});
