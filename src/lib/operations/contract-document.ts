import { parse } from "parse5";
import { drinkCard, type DrinkCard } from "./drink-cards";
import { contractEventNameForScreening, isPrivateContractText } from "./staff-contract-text";

export const CONTRACT_DOCUMENT_VERSION = "tripleseat-staff-contract-v1" as const;
export type ContractDocumentIdentity = { eventId: string; date: string; eventName: string };
export type StaffContractDocument = {
  version: typeof CONTRACT_DOCUMENT_VERSION;
  event: { eventId: string; date: string; name: string; time: string | null; guestCount: string | null; areas: string[] };
  poc: { name: string | null; email: string | null; phone: string | null } | null;
  sections: Array<{ title: "Food" | "Beverages" | "Activities" | "Menu selections"; items: Array<{ quantity: string | null; description: string[] }> }>;
  notes: string[];
  drinkCards?: DrinkCard[];
  detailsOmitted: boolean;
  needsReview: boolean;
};

type Node = { nodeName: string; tagName?: string; value?: string; attrs?: Array<{ name: string; value: string }>; childNodes?: Node[]; parentNode?: Node };
const MAX_HTML_BYTES = 1_000_000, MAX_NODES = 20_000, MAX_DEPTH = 80, MAX_ITEMS = 200, MAX_LINES = 400;
const BLOCKED_TAGS = new Set(["script", "style", "template", "noscript", "form", "iframe", "object", "embed", "svg", "math", "canvas", "input", "button", "textarea", "select", "link", "meta", "img"]);
const BLOCK_TAGS = new Set(["p", "div", "tr", "td", "li", "h1", "h2", "h3", "h4", "section"]);
const PRIVATE_LINE = /[\p{Sc}\p{Cf}\u0000-\u001f\u007f<>@%]|(?:[a-z][a-z0-9+.-]*:\/\/|www\.|mailto:|tel:|javascript:|data:|vbscript:)|\b\d[\d,]*\.\d{2}\b|\b(?:card\s*(?:ending|ends|last|number|no\.?|#)|last\s*(?:four|4)|visa|mastercard|amex|american\s+express|discover|billing|invoice|deposits?|payments?|payable|paid|due|owed|subtotal|total|gratuity|refunds?|credit|debit|bank|routing|accounts?|balance|pricing|prices?|costs?|rates?|charges?|fees?|discounts?|tips?|tax(?:es)?|dollars?|usd|eur|gbp|cad|aud|terms|conditions|signatures?|liability|cancellations?|nonrefundable)\b|(?:\+?\d[\s().-]*){7,}/iu;
const QUANTITY = /^\d{1,6}(?:,\d{3})*(?:\.\d{1,3})?$/;
const EMAIL = /^[A-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Z0-9](?:[A-Z0-9.-]*[A-Z0-9])?\.[A-Z]{2,63}$/i;
const SECTION_TITLES: Record<string, "Food" | "Beverages" | "Activities"> = { FOOD: "Food", BEVERAGE: "Beverages", BEVERAGES: "Beverages", "ADDITIONAL CHARGES": "Activities" };
const EXCLUDED_TYPES = new Set(["billing_items", "credit_card_form", "signature", "signature_block", "esignature", "page_break"]);
const EXCLUDED_HEADER = /\b(?:billing|payment|terms|conditions|signature|credit card)\b/i;

function attr(node: Node, name: string) { return node.attrs?.find((item) => item.name === name)?.value ?? ""; }
function hasClass(node: Node, name: string) { return attr(node, "class").split(/\s+/).includes(name); }
function directlyHidden(node: Node) {
  return node.attrs?.some((item) => item.name === "hidden" || item.name === "aria-hidden" && item.value.toLowerCase() === "true") ||
    /(?:^|\s)(?:hidden|d-none|invisible|sr-only)(?:\s|$)/.test(attr(node, "class")) ||
    /(?:display\s*:\s*none|visibility\s*:\s*hidden|opacity\s*:\s*0(?:\D|$)|font-size\s*:\s*0(?:\D|$)|color\s*:\s*(?:transparent|#fff(?:fff)?\b|white\b))/i.test(attr(node, "style"));
}
function hidden(node: Node) {
  let current: Node | undefined = node;
  for (let depth = 0; current && depth <= MAX_DEPTH; depth++, current = current.parentNode) {
    if (directlyHidden(current) || BLOCKED_TAGS.has(current.tagName ?? "") || ["price", "grand_total", "total", "billing_items"].some((name) => hasClass(current!, name))) return true;
  }
  return Boolean(current);
}
function all(root: Node, predicate: (node: Node) => boolean): Node[] {
  const found: Node[] = [], pending = [root];
  while (pending.length) { const node = pending.pop()!; if (predicate(node)) found.push(node); pending.push(...[...(node.childNodes ?? [])].reverse()); }
  return found;
}
function visible(node: Node): string {
  if (hidden(node) || BLOCKED_TAGS.has(node.tagName ?? "")) return "";
  if (node.nodeName === "#text") return node.value ?? "";
  if (node.tagName === "br") return "\n";
  const text = (node.childNodes ?? []).map(visible).join("");
  return BLOCK_TAGS.has(node.tagName ?? "") ? `\n${text}\n` : text;
}
function compact(value: string) { return value.normalize("NFKC").replace(/\s+/g, " ").trim(); }
function validPhone(value: string) {
  const match = /^(\+?[\d ().-]+?)(?:\s*(?:x|ext\.?)\s*\d{1,6})?$/i.exec(value);
  if (!match) return false;
  const digits = match[1].replace(/\D/g, "");
  return digits.length >= 7 && digits.length <= 15 && (digits.length <= 11 || match[1].startsWith("+"));
}
function plain(value: unknown, limit = 1000): value is string {
  return typeof value === "string" && value.length <= limit && Boolean(value.trim()) && !/[\p{Cf}\u0000-\u001f\u007f<>]|(?:[a-z][a-z0-9+.-]*:\/\/|www\.|mailto:|tel:|javascript:|data:|vbscript:)/iu.test(value.normalize("NFKC"));
}
function safeEventName(value: unknown) {
  if (!plain(value, 250)) return false;
  const name = compact(value), screened = contractEventNameForScreening(name);
  return !PRIVATE_LINE.test(screened) && (screened === name || !isPrivateContractText(screened));
}
function validIdentity(value: { eventId: string; date: string }) {
  if (!/^[1-9]\d{0,15}$/.test(value.eventId) || !Number.isSafeInteger(Number(value.eventId)) || !/^\d{4}-\d{2}-\d{2}$/.test(value.date)) return false;
  const stamp = new Date(`${value.date}T00:00:00Z`);
  return Number.isFinite(stamp.getTime()) && stamp.toISOString().slice(0, 10) === value.date;
}
function sourceDate(value: string) {
  const text = compact(value), match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text);
  return match ? `${match[3]}-${match[1].padStart(2, "0")}-${match[2].padStart(2, "0")}` : text;
}
function isExpectedHeaderDate(value: string, expected: string) {
  if (sourceDate(value) === expected) return true;
  const date = new Date(expected + "T12:00:00Z"), day = Number(expected.slice(8)), year = expected.slice(0, 4);
  const suffix = day % 100 >= 11 && day % 100 <= 13 ? "th" : ({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[day % 10] ?? "th";
  const weekdays = ["", ...(["long", "short"] as const).map((weekday) => new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday }).format(date))];
  const actual = compact(value).toUpperCase();
  for (const monthLength of ["long", "short"] as const) {
    const month = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", month: monthLength }).format(date);
    for (const dateDay of [String(day), String(day).padStart(2, "0"), String(day) + suffix]) for (const comma of [",", ""]) for (const weekday of weekdays) {
      const text = `${month} ${dateDay}${comma} ${year}`;
      if (actual === text.toUpperCase() || weekday && (actual === `${weekday}, ${text}`.toUpperCase() || actual === `${weekday} ${text}`.toUpperCase())) return true;
    }
  }
  return false;
}
function childCells(row: Node) { return (row.childNodes ?? []).filter((node) => node.tagName === "td"); }
function field(row: Node, key: string) { return all(row, (node) => attr(node, "data-cy") === key); }

/** Read verified provider markup as data. No source HTML, attributes, links or pricing are returned. */
export function parseContractDocument(html: string, expected: ContractDocumentIdentity): StaffContractDocument | null {
  if (typeof html !== "string" || new TextEncoder().encode(html).length > MAX_HTML_BYTES || !validIdentity(expected) || !safeEventName(expected.eventName)) return null;
  const tree = parse(html) as unknown as Node;
  const pending = [{ node: tree, depth: 0 }]; let nodeCount = 0;
  while (pending.length) {
    const { node, depth } = pending.pop()!;
    if (++nodeCount > MAX_NODES || depth > MAX_DEPTH) return null;
    const children = node.childNodes ?? [];
    if (children.length + nodeCount > MAX_NODES) return null;
    for (const child of children) pending.push({ node: child, depth: depth + 1 });
  }
  const owners = new Set<string>();
  for (const node of all(tree, (node) => node.tagName === "script")) {
    const script = (node.childNodes ?? []).map((child) => child.value ?? "").join("");
    for (const match of script.matchAll(/\bTS\.document_public\.request_payment_url\s*=\s*['"]https:\/\/portal\.tripleseat\.com\/public_profile\/events\/([1-9]\d*)\/mark_payment_request['"]/g)) owners.add(match[1]);
  }
  for (const node of all(tree, (node) => node.tagName === "a")) {
    const match = /^(?:https:\/\/portal\.tripleseat\.com)?\/public_profile\/events\/([1-9]\d*)\/(?:mark_payment_request|payment_source_authorization)(?:\?[^#]*)?$/.exec(attr(node, "href"));
    if (match) owners.add(match[1]);
  }
  if (owners.size !== 1 || !owners.has(expected.eventId)) return null;
  const wraps = all(tree, (node) => hasClass(node, "document_wrap"));
  if (wraps.length !== 1 || hidden(wraps[0])) return null;
  const components = (wraps[0].childNodes ?? []).filter((node) => hasClass(node, "doc_component") && !hidden(node));
  const rows = components.filter((node) => attr(node, "data-doc-component-type") === "multiple_events_table")
    .flatMap((node) => all(node, (child) => attr(child, "data-cy") === "multi_events_row" && !hidden(child)));
  if (rows.length !== 1) return null;
  const staticComponents = components.filter((node) => attr(node, "data-doc-component-type") === "rich_text_box_static");
  const names = staticComponents
    .flatMap((node) => all(node, (child) => child.tagName === "td" || /^h[1-4]$/.test(child.tagName ?? ""))).map((node) => compact(visible(node)));
  const exactName = (name: string) => name.toLocaleLowerCase("en-US") === compact(expected.eventName).toLocaleLowerCase("en-US");
  if (!names.some(exactName)) return null;
  const oldContract = names.some((name) => name.toUpperCase() === "EVENT CONTRACT"), eventOrder = names.some((name) => name.toUpperCase() === "EVENT ORDER");
  if (oldContract === eventOrder) return null;
  const dateFields = field(rows[0], "event_date");
  if (oldContract && (dateFields.length !== 1 || sourceDate(visible(dateFields[0])) !== expected.date)) return null;
  if (eventOrder) {
    const boundHeaderRows = staticComponents.flatMap((node) => all(node, (child) => child.tagName === "tr")).filter((row) => {
      const cells = childCells(row);
      return cells.length === 2 && !hidden(cells[0]) && !hidden(cells[1]) && exactName(compact(visible(cells[0]))) && isExpectedHeaderDate(visible(cells[1]), expected.date);
    });
    // The verified newer BEO places its date beside the exact event name, not in the summary table.
    if (dateFields.length !== 0 || boundHeaderRows.length !== 1) return null;
  }
  if (eventOrder && components.filter((node) => attr(node, "data-doc-component-type") === "menu_selections").length > 1) return null;

  let detailsOmitted = false, needsReview = false, itemCount = 0, lineCount = 0;
  const omit = (review = false) => { detailsOmitted = true; needsReview ||= review; };
  if ((wraps[0].childNodes ?? []).some((node) => !hasClass(node, "doc_component") && compact(visible(node)))) omit(true);
  const safe = (node: Node) => visible(node).split(/\n+/).map(compact).filter(Boolean).filter((line) => {
    if (++lineCount > MAX_LINES || !plain(line) || PRIVATE_LINE.test(line)) { omit(true); return false; } return true;
  });
  const summary = (key: string) => {
    const cells = field(rows[0], key); if (cells.length !== 1) { omit(true); return null; }
    const values = safe(cells[0]); return values.length ? values.join(" ") : null;
  };
  const time = summary("event_time"), guestCount = summary("event_guests"), area = summary("event_areas");
  if (guestCount !== null && !QUANTITY.test(guestCount)) return null;
  const sections: StaffContractDocument["sections"] = [], notes: string[] = [];
  const drinkCards: DrinkCard[] = [];
  // Capture numeric card entitlements before safe() drops currency-bearing text.
  // Only verified, visible menu descriptions are eligible, never price cells or notes.
  function readCards(node: Node, quantity: string | null) {
    for (const line of visible(node).split(/\n+/)) {
      const card = drinkCard(line, quantity, guestCount);
      if (card) drinkCards.push(card);
    }
  }
  const contactTables = components.filter((node) => attr(node, "data-doc-component-type") === "rich_text_box")
    .flatMap((node) => all(node, (child) => child.tagName === "table"))
    .filter((table) => all(table, (node) => node.tagName === "tr").some((row) => /^CONTACT\s*:/i.test(compact(visible(childCells(row)[0] ?? { nodeName: "empty" })))));
  if (contactTables.length > 1) return null;
  const poc: NonNullable<StaffContractDocument["poc"]> = { name: null, email: null, phone: null };
  if (contactTables[0]) for (const row of all(contactTables[0], (node) => node.tagName === "tr")) {
    const cell = childCells(row)[0]; if (!cell) continue;
    const match = /^(CONTACT|EMAIL|PHONE)\s*:\s*(.*)$/i.exec(compact(visible(cell))); if (!match || !match[2]) continue;
    const key = ({ CONTACT: "name", EMAIL: "email", PHONE: "phone" } as const)[match[1].toUpperCase() as "CONTACT" | "EMAIL" | "PHONE"];
    const value = match[2];
    if (!plain(value, 250) || key === "name" && PRIVATE_LINE.test(value) || key === "email" && !EMAIL.test(value) || key === "phone" && !validPhone(value)) { omit(true); continue; }
    if (poc[key] !== null) return null;
    poc[key] = value;
  }
  const titles = new Set<string>();
  for (const component of components) {
    const type = attr(component, "data-doc-component-type");
    const headerNodes = all(component, (node) => hasClass(node, "component-header"));
    if (headerNodes.length > 1) return null;
    const header = headerNodes[0] ? compact(visible(headerNodes[0])).toUpperCase() : "";
    if (EXCLUDED_TYPES.has(type) || EXCLUDED_HEADER.test(header)) { if (compact(visible(component))) omit(); continue; }
    if (type === "rich_text_box_static" || type === "multiple_events_table" || contactTables.some((table) => all(component, (node) => node === table).length)) continue;
    if (type === "menu_selections" && eventOrder && header === "MENU SELECTIONS") {
      const tables = all(component, (node) => node.tagName === "table" && hasClass(node, "line_item_table") && !hidden(node));
      if (tables.length !== 1) return null;
      const bodies = (tables[0].childNodes ?? []).filter((node) => node.tagName === "tbody" && !hidden(node));
      if (bodies.length !== 1) return null;
      itemCount += headerNodes.flatMap((node) => all(node, (child) => child.tagName === "tr" && !hidden(child))).length;
      if (++lineCount > MAX_LINES || itemCount > MAX_ITEMS) return null;
      const items: StaffContractDocument["sections"][number]["items"] = [];
      let packageQuantity: string | null = null;
      for (const row of (bodies[0].childNodes ?? []).filter((node) => node.tagName === "tr" && !hidden(node))) {
        if (++itemCount > MAX_ITEMS) return null;
        const cells = childCells(row), quantities = cells.filter((node) => hasClass(node, "qty")), descriptions = cells.filter((node) => hasClass(node, "description"));
        if (quantities.length === 1 && descriptions.length === 1) {
          const quantity = compact(visible(quantities[0]));
          if (quantity && !QUANTITY.test(quantity)) { packageQuantity = null; omit(true); continue; }
          const text = compact(visible(descriptions[0]));
          if (quantity) packageQuantity = /\b(?:full course|back nine|food \+ beverage|beverage package)\b/i.test(text) ? quantity : null;
          readCards(descriptions[0], quantity || (/\b(?:for each guest|per guest|per person)\b/i.test(text) ? packageQuantity : null));
          const description = safe(descriptions[0]);
          if (description.length) items.push({ quantity: quantity || null, description }); else omit(true);
        } else if (quantities.length === 0 && descriptions.length === 0 && cells.length === 4 && !compact(visible(cells[0])) &&
          all(cells[1], (node) => node.tagName === "strong" && !hidden(node)).length === 1) {
          packageQuantity = null;
          const description = safe(cells[1]);
          if (description.length) items.push({ quantity: null, description }); else omit(true);
        } else { packageQuantity = null; omit(true); }
        // Price columns are never read, including on continuation/group rows.
        if (cells.some((node) => hasClass(node, "price") || hasClass(node, "grand_total") || hasClass(node, "total"))) omit();
      }
      if (items.length) sections.push({ title: "Menu selections", items });
    } else if (type === "line_items" && SECTION_TITLES[header]) {
      const title = SECTION_TITLES[header], itemRows = all(component, (node) => attr(node, "data-cy") === "line_item" && !hidden(node));
      if (!itemRows.length) continue;
      if (titles.has(title)) return null; titles.add(title);
      const items: StaffContractDocument["sections"][number]["items"] = [];
      for (const row of itemRows) {
        if (++itemCount > MAX_ITEMS) return null;
        const quantities = childCells(row).filter((node) => hasClass(node, "qty") && attr(node, "data-cy") === "line_item_qty");
        const descriptions = childCells(row).filter((node) => hasClass(node, "description") && attr(node, "data-cy") === "line_item_desc");
        if (quantities.length !== 1 || descriptions.length !== 1) { omit(true); continue; }
        const rawQuantity = compact(visible(quantities[0]));
        if (rawQuantity && !QUANTITY.test(rawQuantity)) { omit(true); continue; }
        if (title !== "Activities") readCards(descriptions[0], rawQuantity || null);
        const description = safe(descriptions[0]);
        if (description.length) items.push({ quantity: rawQuantity || null, description }); else omit(true);
        if (childCells(row).some((node) => hasClass(node, "price") || hasClass(node, "grand_total") || hasClass(node, "total"))) omit();
      }
      if (items.length) sections.push({ title, items });
    } else if (type === "rich_text_box" && header === "SPECIAL INSTRUCTIONS") {
      const bodies = all(component, (node) => hasClass(node, "rich_text_wrap"));
      for (const body of bodies) notes.push(...safe(body));
    } else if (compact(visible(component))) omit(true);
  }
  if (!sections.length && drinkCards.length) sections.push({ title: "Beverages", items: [{ quantity: null, description: ["Prepaid drink cards"] }] });
  if (!sections.length || lineCount > MAX_LINES) return null;
  return { version: CONTRACT_DOCUMENT_VERSION, event: { eventId: expected.eventId, date: expected.date, name: compact(expected.eventName), time, guestCount, areas: area ? [area] : [] },
    drinkCards,
    poc: Object.values(poc).some(Boolean) ? poc : null, sections, notes, detailsOmitted, needsReview };
}

/** Rebuild the exact allowlisted DTO; persisted provider HTML/extra fields never pass through. */
export function validateStoredContractDocument(value: unknown, expected?: { eventId: string; date: string }): StaffContractDocument | null {
  try {
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    const dto = value as StaffContractDocument, event = dto.event;
    if (dto.version !== CONTRACT_DOCUMENT_VERSION || !event || !validIdentity(event) || !safeEventName(event.name) ||
      expected && (event.eventId !== expected.eventId || event.date !== expected.date) || typeof dto.detailsOmitted !== "boolean" || typeof dto.needsReview !== "boolean") return null;
    const text = (value: unknown, limit = 1000) => plain(value, limit) && value === compact(value) && !PRIVATE_LINE.test(value);
    if (event.time !== null && !text(event.time, 100) || event.guestCount !== null && (typeof event.guestCount !== "string" || !QUANTITY.test(event.guestCount)) ||
      !Array.isArray(event.areas) || event.areas.length > 20 || !event.areas.every((area) => text(area, 250))) return null;
    let poc: StaffContractDocument["poc"] = null;
    if (dto.poc !== null) {
      const contact = dto.poc;
      if (!contact || contact.name !== null && !text(contact.name, 250) || contact.email !== null && (!plain(contact.email, 250) || !EMAIL.test(contact.email)) ||
        contact.phone !== null && (!plain(contact.phone, 250) || !validPhone(contact.phone))) return null;
      poc = { name: contact.name, email: contact.email, phone: contact.phone };
    }
    if (!Array.isArray(dto.sections) || !dto.sections.length || dto.sections.length > 4 || new Set(dto.sections.map((section) => section.title)).size !== dto.sections.length) return null;
    let itemCount = 0, lineCount = 0;
    const sections = dto.sections.map((section) => {
      if (!["Food", "Beverages", "Activities", "Menu selections"].includes(section.title) || !Array.isArray(section.items) || !section.items.length) throw new Error();
      return { title: section.title, items: section.items.map((item) => {
        if (++itemCount > MAX_ITEMS || item.quantity !== null && (typeof item.quantity !== "string" || !QUANTITY.test(item.quantity)) || !Array.isArray(item.description) || !item.description.length ||
          !item.description.every((line) => ++lineCount <= MAX_LINES && text(line))) throw new Error();
        return { quantity: item.quantity, description: [...item.description] };
      }) };
    });
    if (!Array.isArray(dto.notes) || !dto.notes.every((note) => ++lineCount <= MAX_LINES && text(note))) return null;
    if (dto.drinkCards !== undefined && (!Array.isArray(dto.drinkCards) || dto.drinkCards.length > MAX_LINES)) return null;
    const drinkCards = dto.drinkCards?.map(({ quantity, valueCents }) => {
      if (quantity !== null && (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 999999) ||
          valueCents !== null && (!Number.isSafeInteger(valueCents) || valueCents < 1 || valueCents > 999999)) throw new Error();
      return { quantity, valueCents };
    });
    return { version: CONTRACT_DOCUMENT_VERSION, event: { eventId: event.eventId, date: event.date, name: event.name, time: event.time, guestCount: event.guestCount, areas: [...event.areas] },
      ...(drinkCards ? { drinkCards } : {}),
      poc, sections, notes: [...dto.notes], detailsOmitted: dto.detailsOmitted, needsReview: dto.needsReview };
  } catch { return null; }
}
