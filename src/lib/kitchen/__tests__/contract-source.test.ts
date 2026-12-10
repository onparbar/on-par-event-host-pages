import { describe, expect, it, vi } from "vitest";
import { createMemoryKitchenStorage } from "../storage";
import { encryptTripleseatTokenState, LiveTripleseatAdapter } from "../tripleseat";

const NOW = Date.parse("2026-12-10T15:00:00Z");
const DATE = "2026-12-10";
const KEY = "12345678901234567890123456789012";

function event() {
  return { id: 77, name: "<p>Synthetic Party</p>", location_id: 26059, status: "DEFINITE", event_date_iso8601: DATE,
    updated_at: "2026-12-09T15:00:00Z", billing: { private: "not an allowed output" },
    documents: [{ id: 123, title: "Contract", views: [{ name: "Banquet Event Order", url: "https://portal.tripleseat.com/doc/synthetic/234052" }] }] };
}

async function setup(detail: unknown = event(), status = 200) {
  const storage = createMemoryKitchenStorage();
  await storage.saveEncryptedTokenState({
    encryptedTokens: encryptTripleseatTokenState({ accessToken: "synthetic-contract-access", refreshToken: "synthetic-contract-refresh", expiresAt: NOW + 300_000 }, KEY),
    expiresAt: new Date(NOW + 300_000).toISOString(),
  });
  const savedToken = await storage.getEncryptedTokenState();
  const saveToken = vi.spyOn(storage, "saveEncryptedTokenState");
  const fetchImpl = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ event: detail }), {
    status, headers: { "content-type": "application/json" },
  }));
  const adapter = new LiveTripleseatAdapter({
    env: { NODE_ENV: "test", TRIPLESEAT_CLIENT_ID: "synthetic-client", TRIPLESEAT_CLIENT_SECRET: "synthetic-secret",
      TRIPLESEAT_TOKEN_ENCRYPTION_KEY: KEY, TRIPLESEAT_LOCATION_ID: "26059" },
    now: () => NOW, storage, fetchImpl,
  });
  return { adapter, storage, fetchImpl, savedToken, saveToken };
}

describe("server-side exact Tripleseat contract source", () => {
  it("reads only the verified event with existing stored authorization, without fetching document links or saving tokens", async () => {
    const detail = event(); const job = await setup(detail);
    await expect(job.adapter.fetchContractSource("77", DATE)).resolves.toEqual({
      eventId: "77", date: DATE, eventName: "Synthetic Party", sourceUpdatedAt: "2026-12-09T15:00:00Z", documents: detail.documents,
    });
    expect(job.fetchImpl).toHaveBeenCalledExactlyOnceWith("https://api.tripleseat.com/v1/events/77?show_financial=true", expect.objectContaining({
      cache: "no-store", headers: expect.objectContaining({ authorization: "Bearer synthetic-contract-access", accept: "application/json" }),
    }));
    expect(job.fetchImpl.mock.calls[0][1]?.method ?? "GET").toBe("GET");
    expect(job.saveToken).not.toHaveBeenCalled();
    expect(await job.storage.getEncryptedTokenState()).toEqual(job.savedToken);
  });

  it.each(["", "0", "077", "-1", "vip-77", "77/other", "77?x=1", "9007199254740992"])(
    "rejects invalid or non-canonical event ID before any provider or token write: %s", async (eventId) => {
      const job = await setup();
      await expect(job.adapter.fetchContractSource(eventId, DATE)).resolves.toBeNull();
      expect(job.fetchImpl).not.toHaveBeenCalled(); expect(job.saveToken).not.toHaveBeenCalled();
    },
  );

  it.each(["", "2026-02-30", "2026-12-1", "2026-12-10?x=1"])("rejects invalid date before a provider request: %s", async (date) => {
    const job = await setup();
    await expect(job.adapter.fetchContractSource("77", date)).resolves.toBeNull();
    expect(job.fetchImpl).not.toHaveBeenCalled(); expect(job.saveToken).not.toHaveBeenCalled();
  });

  it.each([
    { id: 78 }, { id: null }, { location_id: 26060 }, { location_id: null },
    { event_date_iso8601: "2026-12-11" }, { event_date_iso8601: null },
    { status: "CANCELLED" }, { status: "CANCELED" }, { status: "LOST" }, { status: "PROSPECT" },
    { status: null },
  ])("rejects wrong identity, location, date, or unsupported status without another source fallback: %s", async (change) => {
    const job = await setup({ ...event(), ...change });
    await expect(job.adapter.fetchContractSource("77", DATE)).resolves.toBeNull();
    expect(job.fetchImpl).toHaveBeenCalledOnce(); expect(job.saveToken).not.toHaveBeenCalled();
  });

  it("accepts explicit canonical string IDs and a trimmed definite status", async () => {
    const job = await setup({ ...event(), id: "77", location_id: "26059", status: " definite " });
    await expect(job.adapter.fetchContractSource("77", DATE)).resolves.toMatchObject({ eventId: "77", date: DATE });
  });

  it.each(["TENTATIVE", "CLOSED"])("supports an exact active event's %s contract without substituting a definite party", async (status) => {
    const job = await setup({ ...event(), status });
    await expect(job.adapter.fetchContractSource("77", DATE)).resolves.toMatchObject({ eventId: "77", date: DATE });
  });

  it("does not import booking documents or substitute a different event when direct documents are missing", async () => {
    const job = await setup({ ...event(), documents: undefined, booking_id: 999, booking: { documents: [{ id: 456 }] } });
    await expect(job.adapter.fetchContractSource("77", DATE)).resolves.toMatchObject({ documents: [] });
    expect(job.fetchImpl).toHaveBeenCalledOnce();
  });

  it("records a new unavailable marker when a current Kitchen event no longer has a document", async () => {
    const job = await setup({ ...event(), documents: [] });
    job.fetchImpl.mockImplementation(async (url) => {
      const path = String(url);
      const payload = path.includes("events/search?") ? { results: [{ id: 77 }], total_pages: 1 }
        : path.includes("menu_item_selections") ? [] : { event: { ...event(), documents: [] } };
      return new Response(JSON.stringify(payload), { headers: { "content-type": "application/json" } });
    });
    const events = await job.adapter.fetchEventsForDate(DATE);
    expect(events[0]?.staffContractDocument).toMatchObject({ checkedAt: new Date(NOW).toISOString(), content: null, sha256: null });
    expect(job.fetchImpl.mock.calls.every(([url]) => !String(url).includes("portal.tripleseat.com"))).toBe(true);
  });

  it("leaves raw documents transient and does not add provider billing/contact fields to the source envelope", async () => {
    const job = await setup({ ...event(), contact: { email: "synthetic-private@example.invalid" } });
    const result = await job.adapter.fetchContractSource("77", DATE);
    expect(Object.keys(result!)).toEqual(["eventId", "date", "eventName", "sourceUpdatedAt", "documents"]);
    expect(JSON.stringify(result)).not.toMatch(/synthetic-private|not an allowed output|synthetic-contract-access|synthetic-contract-refresh/);
    expect(job.saveToken).not.toHaveBeenCalled();
  });

  it("propagates source failure rather than returning another party's contract", async () => {
    const job = await setup(event(), 503);
    await expect(job.adapter.fetchContractSource("77", DATE)).rejects.toThrow("Tripleseat API request failed (503)");
    expect(job.fetchImpl).toHaveBeenCalledOnce(); expect(job.saveToken).not.toHaveBeenCalled();
  });
});
