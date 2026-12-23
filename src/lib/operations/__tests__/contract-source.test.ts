import { afterEach, describe, expect, it, vi } from "vitest";
import { readOriginalContractSource, validateOriginalContractSnapshot, type OriginalContractSource } from "../contract-source";

const now = new Date("2026-12-10T16:00:00.000Z"), url = `https://portal.tripleseat.com/doc/${"a".repeat(40)}/987`;
const source = (): OriginalContractSource => ({ eventId: "12345", date: "2026-12-10", eventName: "Example Party", sourceUpdatedAt: "2026-12-09T15:00:00Z", documents: [
  { id: 654, title: "Event Contract", deleted_at: null, views: [{ name: "BEO", url }] },
] });
const component = (type: string, content: string, header = "") => `<div class="doc_component" data-doc-component-type="${type}">${header ? `<div class="component-header">${header}</div>` : ""}${content}</div>`;
const html = () => `<script>TS.document_public.request_payment_url = 'https://portal.tripleseat.com/public_profile/events/12345/mark_payment_request';</script><div class="document_wrap">` +
  component("rich_text_box_static", "<table><tr><td>Example Party</td></tr><tr><td>EVENT CONTRACT</td></tr></table>") +
  component("rich_text_box", "<table><tr><td>CONTACT: Pat Example</td><td>SALES MANAGER: Manager</td></tr><tr><td>EMAIL: poc@example.test</td><td>EMAIL: sales@example.test</td></tr><tr><td>PHONE: 937-555-0100</td><td></td></tr></table>") +
  component("multiple_events_table", `<table><tr data-cy="multi_events_row"><td data-cy="event_date">12/10/2026</td><td data-cy="event_time">2:00 pm – 5:00 pm</td><td data-cy="event_guests">150</td><td data-cy="event_areas">VIP 1</td></tr></table>`, "EVENT SUMMARY") +
  component("line_items", `<table><tr data-cy="line_item"><td class="qty" data-cy="line_item_qty">150</td><td class="description" data-cy="line_item_desc"><p>Taco Bar</p></td><td class="price">BILLING_CANARY $25.00</td></tr></table>`, "FOOD") +
  component("billing_items", "TERMS_BILLING_CANARY") + "</div>";
const response = (body = html(), headers: Record<string, string> = {}) => new Response(body, { headers: { "content-type": "text/html; charset=utf-8", ...headers } });
const expected = () => ({ eventId: "12345", date: "2026-12-10", now });
afterEach(() => vi.restoreAllMocks());

describe("original contract source retrieval", () => {
  it("uses only the verified HTTPS portal view and returns safe content with trace hashes", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => response());
    const result = await readOriginalContractSource(source(), { now, fetchImpl });
    expect(fetchImpl).toHaveBeenCalledExactlyOnceWith(url, expect.objectContaining({ method: "GET", headers: { accept: "text/html" }, credentials: "omit", redirect: "error", cache: "no-store", referrerPolicy: "no-referrer", signal: expect.any(AbortSignal) }));
    expect(result).toMatchObject({ checkedAt: now.toISOString(), documentId: "654", viewId: "987", content: { event: { eventId: "12345", name: "Example Party" }, poc: { name: "Pat Example", email: "poc@example.test", phone: "937-555-0100" } } });
    expect(result.sourceRevision).toMatch(/^[a-f0-9]{64}$/);
    expect(result.sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(JSON.stringify(result)).not.toMatch(/portal\.tripleseat|<script|BILLING_CANARY|TERMS_BILLING_CANARY|sales@/);
    expect(validateOriginalContractSnapshot(result, expected())).toEqual(result);
  });

  it.each([
    "http://portal.tripleseat.com/doc/" + "a".repeat(40) + "/987",
    "https://portal.tripleseat.com.evil.test/doc/" + "a".repeat(40) + "/987",
    "https://user:password@portal.tripleseat.com/doc/" + "a".repeat(40) + "/987",
    "https://portal.tripleseat.com:443/doc/" + "a".repeat(40) + "/987",
    "https://127.0.0.1/doc/" + "a".repeat(40) + "/987",
    "https://portal.tripleseat.com/doc/" + "a".repeat(40) + "/987?secret=1",
    "https://portal.tripleseat.com/doc/" + "a".repeat(40) + "/987#fragment",
    "https://portal.tripleseat.com/doc/" + "a".repeat(40) + "/%39%38%37",
    "https://portal.tripleseat.com/doc/" + "A".repeat(40) + "/987",
    "https://portal.tripleseat.com/doc/" + "a".repeat(40) + "/987.pdf",
    "https://portal.tripleseat.com/doc/" + "a".repeat(40) + "/0987",
    " https://portal.tripleseat.com/doc/" + "a".repeat(40) + "/987",
  ])("rejects unverified URL shapes without fetching: %s", async (badUrl) => {
    const input = source(); (input.documents[0] as { views: unknown[] }).views = [{ name: "BEO", url: badUrl }];
    const fetchImpl = vi.fn<typeof fetch>();
    const result = await readOriginalContractSource(input, { now, fetchImpl });
    expect(result.content).toBeNull(); expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("deduplicates identical references but refuses multiple document/view choices", async () => {
    const input = source(); input.documents.push(structuredClone(input.documents[0]));
    const fetchImpl = vi.fn<typeof fetch>(async () => response());
    expect((await readOriginalContractSource(input, { now, fetchImpl })).content).not.toBeNull();
    const multiple = source(); (multiple.documents[0] as { views: unknown[] }).views.push({ name: "Other view", url: url.replace("/987", "/988") });
    fetchImpl.mockClear(); expect((await readOriginalContractSource(multiple, { now, fetchImpl })).content).toBeNull(); expect(fetchImpl).not.toHaveBeenCalled();
    const differentDocument = source(); differentDocument.documents.push({ ...(differentDocument.documents[0] as object), id: 655 });
    expect((await readOriginalContractSource(differentDocument, { now, fetchImpl })).content).toBeNull(); expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("ignores deleted documents and refuses malformed IDs without a request", async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    for (const change of [ { deleted_at: "2026-12-09T10:00:00Z" }, { id: {} }, { id: [654] }, { id: "0654" }, { views: null } ]) {
      const input = source(); input.documents[0] = { ...(input.documents[0] as object), ...change };
      expect((await readOriginalContractSource(input, { now, fetchImpl })).content).toBeNull();
    }
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it.each(["234052", "261219"])("selects a unique exact-name BEO view %s beside Invoice and unknown views of one physical document", async (viewId) => {
    const input = source(), selectedUrl = url.replace("/987", `/${viewId}`);
    input.documents[0] = { id: 654, deleted_at: null, views: [
      { name: "Invoice", url: url.replace("/987", "/261220") },
      { name: "Custom", url: url.replace("/987", "/261223") },
      { name: "Banquet Event Order", url: selectedUrl },
    ] };
    const fetchImpl = vi.fn<typeof fetch>(async () => response());
    const result = await readOriginalContractSource(input, { now, fetchImpl });
    expect(result).toMatchObject({ documentId: "654", viewId, content: { event: { eventId: "12345" } } });
    expect(fetchImpl).toHaveBeenCalledExactlyOnceWith(selectedUrl, expect.objectContaining({ credentials: "omit", redirect: "error", headers: { accept: "text/html" } }));
    expect(JSON.stringify(result)).not.toMatch(/portal\.tripleseat|Invoice|Custom|BILLING_CANARY/);
  });

  it("deduplicates identical exact-name BEO references within the same physical document", async () => {
    const input = source(), beo = { name: "Banquet Event Order", url };
    input.documents[0] = { id: 654, deleted_at: null, views: [beo, structuredClone(beo), { name: "Invoice", url: url.replace("/987", "/261220") }] };
    input.documents.push(structuredClone(input.documents[0]));
    const fetchImpl = vi.fn<typeof fetch>(async () => response());
    expect((await readOriginalContractSource(input, { now, fetchImpl })).content).not.toBeNull();
    expect(fetchImpl).toHaveBeenCalledOnce();
  });

  it.each([
    { documents: [{ id: 654, deleted_at: null, views: [{ name: "Banquet Event Order", url }, { name: "Banquet Event Order", url: url.replace("/987", "/988") }] }] },
    { documents: [{ id: 654, deleted_at: null, views: [{ name: "Banquet Event Order", url }] }, { id: 655, deleted_at: null, views: [{ name: "Banquet Event Order", url }] }] },
    { documents: [{ id: 654, deleted_at: null, views: [{ name: "Banquet Event Order", url }] }, { id: 655, deleted_at: null, views: [] }] },
    { documents: [{ id: 654, deleted_at: null, views: [{ name: "Banquet Event Order", url }, { name: "Invoice", url }] }] },
    { documents: [{ id: 654, deleted_at: null, views: [{ name: "Banquet Event Order", url }] }, { id: 654, deleted_at: null, views: [{ name: "Invoice", url }] }] },
  ])("does not choose among distinct BEOs, physical documents, or conflicting labels", async ({ documents }) => {
    const fetchImpl = vi.fn<typeof fetch>();
    expect((await readOriginalContractSource({ ...source(), documents }, { now, fetchImpl })).content).toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it.each(["banquet event order", "Banquet Event Order ", "BEO", "Ｂａｎｑｕｅｔ Ｅｖｅｎｔ Ｏｒｄｅｒ", null])(
    "does not use an approximate BEO name to choose among multiple views: %s", async (name) => {
      const input = source(); input.documents[0] = { id: 654, deleted_at: null, views: [
        { name, url }, { name: "Invoice", url: url.replace("/987", "/261220") },
      ] };
      const fetchImpl = vi.fn<typeof fetch>();
      expect((await readOriginalContractSource(input, { now, fetchImpl })).content).toBeNull(); expect(fetchImpl).not.toHaveBeenCalled();
    },
  );

  it.each([
    "https://evil.test/doc/" + "a".repeat(40) + "/261220",
    "https://portal.tripleseat.com/doc/" + "a".repeat(40) + "/261220?secret=1",
    "https://portal.tripleseat.com/doc/" + "a".repeat(40) + "/261220.pdf",
    null,
  ])("validates even unselected invoice/unknown URLs before choosing the BEO: %s", async (otherUrl) => {
    const input = source(); input.documents[0] = { id: 654, deleted_at: null, views: [
      { name: "Banquet Event Order", url }, { name: "Invoice", url: otherUrl },
    ] };
    const fetchImpl = vi.fn<typeof fetch>();
    expect((await readOriginalContractSource(input, { now, fetchImpl })).content).toBeNull(); expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("does not let an explicit BEO label bypass original-content ownership and document-kind verification", async () => {
    const input = source(); input.documents[0] = { id: 654, deleted_at: null, views: [
      { name: "Banquet Event Order", url }, { name: "Invoice", url: url.replace("/987", "/261220") },
    ] };
    expect((await readOriginalContractSource(input, { now, fetchImpl: async () => response(html().replace("EVENT CONTRACT", "EVENT INVOICE")) })).content).toBeNull();
    expect((await readOriginalContractSource(input, { now, fetchImpl: async () => response(html().replace("events/12345/", "events/99999/")) })).content).toBeNull();
  });

  it("does not count a clearly deleted second physical document as a current choice", async () => {
    const input = source(); input.documents[0] = { id: 654, deleted_at: null, views: [{ name: "Banquet Event Order", url }] };
    input.documents.push({ id: 655, deleted_at: "2026-12-09T10:00:00Z", views: [{ name: "Banquet Event Order", url: url.replace("/987", "/988") }] });
    const fetchImpl = vi.fn<typeof fetch>(async () => response());
    expect((await readOriginalContractSource(input, { now, fetchImpl })).content).not.toBeNull(); expect(fetchImpl).toHaveBeenCalledOnce();
  });

  it("allows a single unnamed verified view only when its content verifies EVENT CONTRACT", async () => {
    const input = source(); input.documents[0] = { id: 654, title: "Custom document", deleted_at: null, views: [{ name: "View", url }] };
    expect((await readOriginalContractSource(input, { now, fetchImpl: async () => response() })).content).not.toBeNull();
    expect((await readOriginalContractSource(input, { now, fetchImpl: async () => response(html().replace("EVENT CONTRACT", "EVENT INVOICE")) })).content).toBeNull();
  });

  it("reuses a fresh same-revision safe cache and never refreshes its checked timestamp", async () => {
    const cached = await readOriginalContractSource(source(), { now, fetchImpl: async () => response() });
    const fetchImpl = vi.fn<typeof fetch>();
    const result = await readOriginalContractSource(source(), { now: new Date(now.getTime() + 1000), cached, fetchImpl });
    expect(result).toEqual(cached); expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("re-reads pre-card snapshots on the next normal sync", async () => {
    const cached = await readOriginalContractSource(source(), { now, fetchImpl: async () => response() });
    delete cached.content!.drinkCards;
    const fetchImpl = vi.fn(async () => response());
    await readOriginalContractSource(source(), { now, cached, fetchImpl });
    expect(fetchImpl).toHaveBeenCalledOnce();
  });

  it("refetches at 12 hours, for changed revisions, and for unavailable or future caches", async () => {
    const cached = await readOriginalContractSource(source(), { now, fetchImpl: async () => response() });
    const fetchImpl = vi.fn<typeof fetch>(async () => response());
    await readOriginalContractSource(source(), { now: new Date(now.getTime() + 12 * 60 * 60_000), cached, fetchImpl });
    const changed = source(); changed.sourceUpdatedAt = "2026-12-10T15:00:00Z";
    await readOriginalContractSource(changed, { now, cached, fetchImpl });
    await readOriginalContractSource(source(), { now, cached: { ...cached, content: null, sha256: null }, fetchImpl });
    await readOriginalContractSource(source(), { now, cached: { ...cached, checkedAt: "2099-01-01T00:00:00.000Z" }, fetchImpl });
    expect(fetchImpl).toHaveBeenCalledTimes(4);
  });

  it("never returns previous content if a changed source fails or loses its document", async () => {
    const cached = await readOriginalContractSource(source(), { now, fetchImpl: async () => response() });
    const changed = source(); changed.sourceUpdatedAt = "2026-12-10T15:00:00Z";
    const failed = await readOriginalContractSource(changed, { now, cached, fetchImpl: async () => { throw new Error("PRIVATE_PROVIDER_ERROR"); } });
    expect(failed.content).toBeNull(); expect(failed.sourceRevision).not.toBe(cached.sourceRevision);
    const fetchImpl = vi.fn<typeof fetch>();
    expect((await readOriginalContractSource({ ...source(), documents: [] }, { now, cached, fetchImpl })).content).toBeNull(); expect(fetchImpl).not.toHaveBeenCalled();
    expect(JSON.stringify(failed)).not.toMatch(/PRIVATE|portal\.tripleseat/);
  });

  it.each([
    () => new Response("", { status: 302, headers: { location: "https://evil.test/" } }),
    () => new Response("", { status: 401 }),
    () => response(html(), { "content-type": "application/pdf" }),
    () => response(html(), { "content-type": "text/htmlx" }),
    () => response(html(), { "content-length": "1000001" }),
    () => response(html(), { "content-length": "not-a-number" }),
    () => response("x".repeat(1_000_001)),
    () => response(html().replace("events/12345/", "events/99999/")),
  ])("fails closed for rejected response types, size or source ownership", async (makeResponse) => {
    const result = await readOriginalContractSource(source(), { now, fetchImpl: async () => makeResponse() });
    expect(result.content).toBeNull(); expect(result.sha256).toBeNull();
  });

  it("rejects redirects reported by an injected fetch implementation", async () => {
    const redirected = response(); Object.defineProperty(redirected, "redirected", { value: true });
    expect((await readOriginalContractSource(source(), { now, fetchImpl: async () => redirected })).content).toBeNull();
    const wrongUrl = response(); Object.defineProperty(wrongUrl, "url", { value: "https://evil.test/" });
    expect((await readOriginalContractSource(source(), { now, fetchImpl: async () => wrongUrl })).content).toBeNull();
  });

  it("uses a 10-second abort deadline and fails closed on an aborted body", async () => {
    const controller = new AbortController(), timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(controller.signal);
    const stalled = new Response(new ReadableStream<Uint8Array>({ start() {} }), { headers: { "content-type": "text/html" } });
    const pending = readOriginalContractSource(source(), { now, fetchImpl: async () => stalled });
    await Promise.resolve(); await Promise.resolve(); controller.abort();
    expect((await pending).content).toBeNull(); expect(timeout).toHaveBeenCalledExactlyOnceWith(10_000);
  });

  it("validates stored metadata/content and strips unknown fields", async () => {
    const cached = await readOriginalContractSource(source(), { now, fetchImpl: async () => response() });
    expect(validateOriginalContractSnapshot({ ...cached, html: "PRIVATE_CANARY", url }, expected())).toEqual(cached);
    for (const invalid of [ { checkedAt: "2099-01-01T00:00:00.000Z" }, { checkedAt: "2026-02-30T00:00:00.000Z" }, { sourceRevision: "bad" }, { sha256: "bad" }, { documentId: {} }, { viewId: [987] }, { content: {} }, { content: null } ]) {
      expect(validateOriginalContractSnapshot({ ...cached, ...invalid }, expected())).toBeNull();
    }
    expect(validateOriginalContractSnapshot(cached, { ...expected(), eventId: "9" })).toBeNull();
    const unavailable = { ...cached, content: null, sha256: null };
    expect(validateOriginalContractSnapshot(unavailable, expected())).toEqual(unavailable);
  });
});
