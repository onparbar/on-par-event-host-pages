import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ADMIN_COOKIE_NAME, createAdminSessionValue, hasAdminSession } from "@/lib/admin-auth";
import { staffingPrivateRequest } from "@/lib/staffing/security";
import { DELETE, POST } from "../route";

vi.mock("server-only", () => ({}));

const origin = "https://event-host.test";
const passphrase = "synthetic-local-admin-password";
const syntheticDatabase = "https://isolated.test";
const serviceKey = "sb_secret_synthetic_test_value";
const fetchMock = vi.fn<typeof fetch>();

function request(body: Record<string, string>, from = origin) {
  return new Request(`${origin}/api/admin-session`, {
    method: "POST", headers: { origin: from, "content-type": "application/json" }, body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("EVENT_HOST_STAFFING_ADMIN_ENABLED", "true");
  vi.stubEnv("EVENT_HOST_STAFF_LOGIN_REQUIRED", "false");
  vi.stubEnv("EVENT_HOST_STAFFING_ORIGIN", origin);
  vi.stubEnv("EVENT_HOST_STAFFING_ADMIN_PASSPHRASE", passphrase);
  vi.stubEnv("EVENT_HOST_ADMIN_PIN", "1234");
  vi.stubEnv("EVENT_HOST_SESSION_SECRET", "test-only-long-standalone-session-secret");
  vi.stubEnv("SUPABASE_URL", syntheticDatabase);
  vi.stubEnv("SUPABASE_SECRET_KEY", serviceKey);
  vi.stubEnv("VERCEL", "");
  vi.stubGlobal("fetch", fetchMock);
  vi.spyOn(console, "error").mockImplementation(() => {});
  fetchMock.mockReset();
  fetchMock.mockImplementation(async () => Response.json(true));
});

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("Admin sign-in protection deadline", () => {
  beforeEach(() => {
    vi.stubEnv("EVENT_HOST_STAFFING_ADMIN_PASSPHRASE", "4464");
  });

  function simulatedDeadlines() {
    vi.useFakeTimers();
    return vi.spyOn(AbortSignal, "timeout").mockImplementation((milliseconds) => {
      const controller = new AbortController();
      setTimeout(() => controller.abort(new DOMException("synthetic deadline", "TimeoutError")), milliseconds);
      return controller.signal;
    });
  }

  it("allows a six-second counter response without retrying or changing the password", async () => {
    const timeout = simulatedDeadlines();
    fetchMock.mockImplementationOnce(async (_input, init) => new Promise<Response>((resolve, reject) => {
      setTimeout(() => resolve(Response.json(true)), 6000);
      init!.signal!.addEventListener("abort", () => reject(init!.signal!.reason), { once: true });
    }));

    const pending = POST(request({ passphrase: "4464" }));
    await vi.advanceTimersByTimeAsync(6000);
    const response = await pending;

    expect(timeout).toHaveBeenCalledExactlyOnceWith(15000);
    expect(response.status).toBe(200);
    expect(response.cookies.get(ADMIN_COOKIE_NAME)).toBeDefined();
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(console.error).not.toHaveBeenCalled();
  });

  it("still fails closed after fifteen seconds and logs no request or secret", async () => {
    simulatedDeadlines();
    fetchMock.mockImplementationOnce(async (_input, init) => new Promise<Response>((_resolve, reject) => {
      init!.signal!.addEventListener("abort", () => reject(init!.signal!.reason), { once: true });
    }));
    let settled = false;
    const pending = POST(request({ passphrase: "4464" })).then((response) => {
      settled = true;
      return response;
    });
    await vi.advanceTimersByTimeAsync(14999);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    const response = await pending;

    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "Admin sign-in is temporarily unavailable." });
    expect(response.cookies.get(ADMIN_COOKIE_NAME)).toBeUndefined();
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(console.error).toHaveBeenCalledExactlyOnceWith("Admin sign-in protection failed.", { reason: "timeout" });
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain(serviceKey);
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("4464");
  });

  it("keeps ordinary staffing storage requests on their existing five-second deadline", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    await staffingPrivateRequest("event_host_standalone_staffing_state?select=version&limit=0");
    expect(timeout).toHaveBeenCalledExactlyOnceWith(5000);
  });

  it.each([401, 403, 404, 429, 500, 503])("does not retry or bypass a counter HTTP %i failure", async (status) => {
    fetchMock.mockResolvedValueOnce(new Response("synthetic private response", { status }));
    const response = await POST(request({ passphrase: "4464" }));
    expect(response.status).toBe(503);
    expect(response.cookies.get(ADMIN_COOKIE_NAME)).toBeUndefined();
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(console.error).toHaveBeenCalledExactlyOnceWith("Admin sign-in protection failed.", { reason: "unavailable" });
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("synthetic private response");
  });

  it("does not retry a network failure or log its raw error", async () => {
    fetchMock.mockRejectedValueOnce(new Error(`synthetic private transport error ${serviceKey}`));
    const response = await POST(request({ passphrase: "4464" }));
    expect(response.status).toBe(503);
    expect(response.cookies.get(ADMIN_COOKIE_NAME)).toBeUndefined();
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(console.error).toHaveBeenCalledExactlyOnceWith("Admin sign-in protection failed.", { reason: "unavailable" });
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain(serviceKey);
  });

  it.each(["not json", "null", "{}", "\"true\""])("fails closed for an invalid counter response %s", async (body) => {
    fetchMock.mockResolvedValueOnce(new Response(body));
    const response = await POST(request({ passphrase: "4464" }));
    expect(response.status).toBe(503);
    expect(response.cookies.get(ADMIN_COOKIE_NAME)).toBeUndefined();
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("keeps the fifteen-minute throttle when the counter denies access", async () => {
    fetchMock.mockResolvedValueOnce(Response.json(false));
    const response = await POST(request({ passphrase: "4464" }));
    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("900");
    expect(response.cookies.get(ADMIN_COOKIE_NAME)).toBeUndefined();
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(console.error).not.toHaveBeenCalled();
  });
});

describe.each([
  { label: "long passphrase", passphrase },
  { label: "four-digit password", passphrase: "4464" },
])("standalone staffing Admin session with $label", ({ passphrase }) => {
  beforeEach(() => {
    vi.stubEnv("EVENT_HOST_STAFFING_ADMIN_PASSPHRASE", passphrase);
  });

  it("keeps legacy Admin independent and unchanged while staffing is off", async () => {
    vi.stubEnv("EVENT_HOST_STAFFING_ADMIN_ENABLED", "false");
    vi.stubEnv("EVENT_HOST_STAFF_LOGIN_REQUIRED", "true");
    vi.stubEnv("EVENT_HOST_STAFFING_ORIGIN", "");
    const response = await POST(request({ pin: "1234" }));
    expect(response.status).toBe(200);
    expect(response.headers.get("set-cookie")).toContain("Max-Age=43200");
    expect(fetchMock).not.toHaveBeenCalled();

    vi.stubEnv("EVENT_HOST_STAFFING_ADMIN_ENABLED", "true");
    expect(hasAdminSession({ get: () => response.cookies.get(ADMIN_COOKIE_NAME) })).toBe(false);
  });

  it("rejects a cross-origin sign-in before using the private database", async () => {
    expect((await POST(request({ passphrase }, "https://other.test"))).status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("counts a PIN attempt but never accepts legacy access when staffing is on", async () => {
    expect((await POST(request({ pin: "1234" }))).status).toBe(401);
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("rejects an incorrect password without issuing an Admin cookie", async () => {
    const response = await POST(request({ passphrase: "incorrect-synthetic-password" }));
    expect(response.status).toBe(401);
    expect(response.cookies.get(ADMIN_COOKIE_NAME)).toBeUndefined();
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("issues a short, server-only Admin cookie only after the private counter permits it", async () => {
    const response = await POST(request({ passphrase }));
    expect(response.status).toBe(200);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(`${syntheticDatabase}/rest/v1/rpc/record_event_host_staffing_admin_attempt`);
    expect(init).toMatchObject({ method: "POST", cache: "no-store", redirect: "error" });
    expect(new Headers(init?.headers).get("apikey")).toBe(serviceKey);
    expect(new Headers(init?.headers).has("authorization")).toBe(false);
    expect(JSON.parse(String(init?.body)).p_attempt_key).toMatch(/^[a-f0-9]{64}$/);
    const cookie = response.headers.get("set-cookie");
    expect(cookie).toContain("Max-Age=7200");
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("Secure");
    expect(hasAdminSession({ get: () => response.cookies.get(ADMIN_COOKIE_NAME) })).toBe(true);
  });

  it("rejects expired cookies and invalidates existing cookies when the passphrase changes", () => {
    const started = 1_800_000_000_000;
    const value = createAdminSessionValue(started)!;
    const cookies = { get: () => ({ name: ADMIN_COOKIE_NAME, value }) };
    expect(hasAdminSession(cookies, started + 7199_000)).toBe(true);
    expect(hasAdminSession(cookies, started + 7200_000)).toBe(false);
    vi.stubEnv("EVENT_HOST_STAFFING_ADMIN_PASSPHRASE", "different-synthetic-admin-passphrase");
    expect(hasAdminSession(cookies, started)).toBe(false);
  });

  it("rejects a tampered timed Admin cookie", () => {
    const value = createAdminSessionValue()!;
    const tampered = `${value.slice(0, -1)}${value.endsWith("0") ? "1" : "0"}`;
    expect(hasAdminSession({ get: () => ({ name: ADMIN_COOKIE_NAME, value: tampered }) })).toBe(false);
  });

  it("fails closed on throttling, an unavailable database, or missing dedicated session secret", async () => {
    fetchMock.mockResolvedValueOnce(Response.json(false));
    const throttled = await POST(request({ passphrase }));
    expect(throttled.status).toBe(429);
    expect(throttled.headers.get("retry-after")).toBe("900");
    expect(throttled.cookies.get(ADMIN_COOKIE_NAME)).toBeUndefined();

    fetchMock.mockResolvedValueOnce(Response.json({ invalid: true }));
    expect((await POST(request({ passphrase }))).status).toBe(503);

    vi.stubEnv("EVENT_HOST_SESSION_SECRET", "");
    expect((await POST(request({ passphrase }))).status).toBe(503);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("allows same-origin sign-out but rejects cross-origin sign-out", async () => {
    expect((await DELETE(new Request(`${origin}/api/admin-session`, { method: "DELETE" }))).status).toBe(403);
    const response = await DELETE(new Request(`${origin}/api/admin-session`, { method: "DELETE", headers: { origin } }));
    expect(response.status).toBe(200);
    expect(response.headers.get("set-cookie")).toContain("Max-Age=0");
  });
});

describe("standalone staffing Admin password configuration", () => {
  it.each([16, 256])("continues accepting a %i-character passphrase", async (length) => {
    const passphrase = "a".repeat(length);
    vi.stubEnv("EVENT_HOST_STAFFING_ADMIN_PASSPHRASE", passphrase);
    expect((await POST(request({ passphrase }))).status).toBe(200);
  });

  it.each(["", "123", "12345", "abcd", "12a4", "4464 ", " 4464", "４４６４", "a".repeat(15), "a".repeat(257)])(
    "fails closed for invalid configured password %j",
    async (passphrase) => {
      vi.stubEnv("EVENT_HOST_STAFFING_ADMIN_PASSPHRASE", passphrase);
      const response = await POST(request({ passphrase }));
      expect(response.status).toBe(503);
      expect(response.cookies.get(ADMIN_COOKIE_NAME)).toBeUndefined();
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );
});
