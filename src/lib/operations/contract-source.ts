import { createHash } from "node:crypto";
import { parseContractDocument, validateStoredContractDocument, type StaffContractDocument } from "./contract-document";

export type OriginalContractSource = { eventId: string; date: string; eventName: string; sourceUpdatedAt: string | null; documents: unknown[] };
export type OriginalContractSnapshot = {
  checkedAt: string;
  documentId: string | null;
  viewId: string | null;
  sourceRevision: string;
  sha256: string | null;
  content: StaffContractDocument | null;
};
type ExpectedContract = { eventId: string; date: string; now?: Date };
type DocumentView = { documentId: string; viewId: string; url: string };
const LIMIT = 1_000_000, CACHE_MS = 12 * 60 * 60_000;
const HASH = /^[a-f0-9]{64}$/;

function hash(value: string | Uint8Array) { return createHash("sha256").update(value).digest("hex"); }
function record(value: unknown): Record<string, unknown> | null { return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null; }
function id(value: unknown): string | null {
  const text = typeof value === "number" && Number.isSafeInteger(value) ? String(value) : value;
  return typeof text === "string" && /^[1-9]\d{0,15}$/.test(text) && Number.isSafeInteger(Number(text)) ? text : null;
}
function timestamp(value: unknown): string | null {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value)) return null;
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return null;
  const canonical = date.toISOString();
  return value === canonical || value === canonical.replace(".000Z", "Z") ? canonical : null;
}
function validIdentity(value: { eventId: string; date: string }) {
  if (typeof value.eventId !== "string" || id(value.eventId) !== value.eventId || typeof value.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value.date)) return false;
  const date = new Date(`${value.date}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value.date;
}

function selectView(documents: unknown[]): DocumentView | null {
  if (!Array.isArray(documents) || documents.length > 100) return null;
  const choices = new Map<string, { view: DocumentView; name: string | null }>();
  const physicalDocuments = new Set<string>();
  for (const value of documents) {
    const document = record(value);
    if (!document || document.deleted_at !== null) continue;
    const documentId = id(document.id);
    if (!documentId || !Array.isArray(document.views) || document.views.length > 100) return null;
    physicalDocuments.add(documentId);
    if (physicalDocuments.size > 1) return null;
    for (const value of document.views) {
      const view = record(value), url = view?.url;
      // This exact shape was observed in the verified event response. Never transform PDF or guest links.
      if (typeof url !== "string") return null;
      const match = /^https:\/\/portal\.tripleseat\.com\/doc\/[a-f0-9]{40}\/([1-9]\d{0,15})$/.exec(url);
      if (!match || !id(match[1])) return null;
      const candidate = { documentId, viewId: match[1], url };
      const key = `${documentId}:${url}`, name = typeof view?.name === "string" ? view.name : null;
      if (choices.has(key) && choices.get(key)!.name !== name) return null;
      choices.set(key, { view: candidate, name });
    }
  }
  const views = [...choices.values()];
  const eventOrders = views.filter(({ name }) => name === "Banquet Event Order");
  // Only a unique explicitly named BEO may disambiguate views of one physical document.
  if (eventOrders.length) return eventOrders.length === 1 ? eventOrders[0].view : null;
  // Preserve the sole-view fallback: the parser still verifies the document, owner, date and name.
  return views.length === 1 ? views[0].view : null;
}

async function readHtml(response: Response, signal: AbortSignal) {
  if (!response.ok || response.redirected || !/^text\/html(?:\s*;|$)/i.test(response.headers.get("content-type") ?? "") || !response.body) throw new Error("Contract unavailable.");
  const length = response.headers.get("content-length");
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > LIMIT)) throw new Error("Contract unavailable.");
  const reader = response.body.getReader(), chunks: Uint8Array[] = [];
  let size = 0, abort: () => void = () => {};
  const aborted = new Promise<never>((_resolve, reject) => { abort = () => reject(new Error("Contract unavailable.")); signal.addEventListener("abort", abort, { once: true }); });
  try {
    if (signal.aborted) throw new Error("Contract unavailable.");
    while (true) {
      const { done, value } = await Promise.race([reader.read(), aborted]);
      if (done) break;
      size += value.byteLength;
      if (size > LIMIT) throw new Error("Contract unavailable.");
      chunks.push(value);
    }
    const bytes = new Uint8Array(size); let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    return { html: new TextDecoder("utf-8", { fatal: true }).decode(bytes), sha256: hash(bytes) };
  } finally {
    signal.removeEventListener("abort", abort);
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

/** Fetch only the event-bound provider URL; credentials, URLs and raw markup never enter the saved snapshot. */
export async function readOriginalContractSource(source: OriginalContractSource, options: { fetchImpl?: typeof fetch; now?: Date; cached?: unknown } = {}): Promise<OriginalContractSnapshot> {
  const now = options.now && Number.isFinite(options.now.getTime()) ? options.now : new Date();
  const view = selectView(source.documents);
  const sourceRevision = hash(JSON.stringify(["drink-cards-v2", source.eventId, source.date, source.eventName, source.sourceUpdatedAt, view?.documentId ?? null, view ? hash(view.url) : null]));
  const unavailable: OriginalContractSnapshot = { checkedAt: now.toISOString(), documentId: view?.documentId ?? null, viewId: view?.viewId ?? null, sourceRevision, sha256: null, content: null };
  if (!validIdentity(source) || typeof source.eventName !== "string" || !source.eventName.trim() || source.eventName.length > 250 || !view) return unavailable;
  const cached = validateOriginalContractSnapshot(options.cached, { eventId: source.eventId, date: source.date, now });
  if (cached?.content?.drinkCards && cached.sourceRevision === sourceRevision && cached.documentId === view.documentId && cached.viewId === view.viewId &&
    now.getTime() - Date.parse(cached.checkedAt) < CACHE_MS && cached.content.event.name === source.eventName.normalize("NFKC").replace(/\s+/g, " ").trim()) return cached;
  try {
    const signal = AbortSignal.timeout(10_000);
    const response = await (options.fetchImpl ?? fetch)(view.url, {
      method: "GET", headers: { accept: "text/html" }, credentials: "omit", redirect: "error", cache: "no-store", referrerPolicy: "no-referrer", signal,
    });
    if (response.url && response.url !== view.url) return unavailable;
    const { html, sha256 } = await readHtml(response, signal);
    const content = parseContractDocument(html, source);
    return content ? { ...unavailable, sha256, content } : unavailable;
  } catch { return unavailable; }
}

/** Validate persisted metadata and rebuild only the safe DTO, including when a source is unavailable. */
export function validateOriginalContractSnapshot(value: unknown, expected: ExpectedContract): OriginalContractSnapshot | null {
  const snapshot = record(value), now = expected.now ?? new Date();
  if (!snapshot || !validIdentity(expected) || !Number.isFinite(now.getTime())) return null;
  const checkedAt = timestamp(snapshot.checkedAt);
  if (!checkedAt || Date.parse(checkedAt) > now.getTime() || typeof snapshot.sourceRevision !== "string" || !HASH.test(snapshot.sourceRevision)) return null;
  if (snapshot.documentId !== null && id(snapshot.documentId) !== snapshot.documentId || snapshot.viewId !== null && id(snapshot.viewId) !== snapshot.viewId) return null;
  const content = snapshot.content === null ? null : validateStoredContractDocument(snapshot.content, expected);
  if (snapshot.content !== null && !content || content && (snapshot.documentId === null || snapshot.viewId === null || typeof snapshot.sha256 !== "string" || !HASH.test(snapshot.sha256)) || !content && snapshot.sha256 !== null) return null;
  return { checkedAt, documentId: snapshot.documentId as string | null, viewId: snapshot.viewId as string | null,
    sourceRevision: snapshot.sourceRevision, sha256: snapshot.sha256 as string | null, content };
}
