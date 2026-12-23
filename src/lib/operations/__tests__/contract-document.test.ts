import { describe, expect, it } from "vitest";
import { parseContractDocument, validateStoredContractDocument } from "../contract-document";

const expected = { eventId: "12345", date: "2026-12-10", eventName: "Example Party" };
const component = (type: string, content: string, header = "") => `<div class="doc_component" data-doc-component-type="${type}">${header ? `<div class="component-header">${header}</div>` : ""}${content}</div>`;
const line = (description = "<p>Taco Bar &amp; sides</p><p>Keep warm.</p>", quantity = "16") => `<tr data-cy="line_item"><td class="qty" data-cy="line_item_qty">${quantity}</td><td class="description" data-cy="line_item_desc">${description}</td><td class="price">BILLING_PRICE_CANARY $25.00</td><td class="grand_total">BILLING_TOTAL_CANARY $400.00</td></tr>`;
const summary = (date = "12/10/2026") => `<table><tbody><tr data-cy="multi_events_row"><td data-cy="event_date">${date}</td><td data-cy="event_time">2:00 pm &ndash; 5:00 pm</td><td data-cy="event_guests">150</td><td data-cy="event_areas">VIP 1 and VIP 2</td><td data-cy="event_rental">BILLING_RENTAL_CANARY</td></tr></tbody></table>`;
const contacts = `<table><tbody><tr><td>ACCOUNT: Business</td><td>SALES MANAGER: Manager</td></tr><tr><td><strong>CONTACT:</strong> Pat Example</td><td>EMAIL: sales@example.test</td></tr><tr><td>EMAIL: <a href="mailto:poc@example.test">poc@example.test</a></td><td></td></tr><tr><td>PHONE: (937) 555-0100</td><td></td></tr><tr><td>ADDRESS: ADDRESS_CANARY</td><td></td></tr></tbody></table>`;
const wrap = (content: string) => `<div class="document_wrap">${content}</div>`;
const owner = `<script>TS.document_public.request_payment_url = 'https://portal.tripleseat.com/public_profile/events/12345/mark_payment_request';</script>`;
const body = () => component("rich_text_box_static", "<table><tr><td>Example Party</td></tr><tr><td>EVENT CONTRACT</td></tr></table>") + component("rich_text_box", contacts) + component("multiple_events_table", summary(), "EVENT SUMMARY") + component("line_items", `<table><tbody>${line()}</tbody></table>`, "FOOD");
const html = () => owner + wrap(body());
const orderHtml = (date = "Thursday, December 10, 2026") => owner + wrap(
  component("rich_text_box_static", `<table><tr><td>Example Party</td><td>${date}</td></tr></table>`) +
  component("rich_text_box_static", "<table><tr><td>EVENT ORDER</td></tr></table>") + component("rich_text_box", contacts) +
  component("multiple_events_table", summary().replace('<td data-cy="event_date">12/10/2026</td>', ""), "EVENT SUMMARY") +
  component("multiple_events_table", "") + component("multiple_events_table", "") +
  component("line_items", `<table><tbody>${line()}</tbody></table>`, "FOOD"));

describe("staff-safe original contract document", () => {
  it.each(["Example Credit Union 01/16/2027", "Example CREDIT UNION"])("keeps the verified organization name on import and reopen: %s", (eventName) => {
    const source = html().replaceAll("Example Party", eventName).replace("12/10/2026", "01/16/2027")
      .replace(line(), line("<p>The Full Course | TACO BAR</p><p>Includes a $15 preloaded drink card for alcoholic beverages for each guest.</p>", "65"));
    const identity = { ...expected, eventName, date: "2027-01-16" };
    const result = parseContractDocument(source, identity)!;
    expect(result?.event.name).toBe(eventName);
    expect(result.poc?.name).toBe("Pat Example");
    expect(result.drinkCards).toEqual([{ quantity: 65, valueCents: 1500 }]);
    expect(JSON.stringify(result)).not.toMatch(/CANARY|\$|portal\.tripleseat/);
    expect(validateStoredContractDocument(result, identity)).toEqual(result);
    expect(validateStoredContractDocument({ ...result, notes: ["Example Credit Union"] }, identity)).toBeNull();
    expect(parseContractDocument(source, { ...identity, eventName: "Other Credit Union" })).toBeNull();
  });

  it.each(["Example Party - deposit $500", "Example Party - payment due 500", "Example Party - ｄｅｐｏｓｉｔ ＄500",
    "Example Credit Union - credit card ending 1234", "Example Credit Union invoice $500", "Credit 25",
    "Payment due Example Credit Union", "Credit card ending 1234 Credit Union 01/16/2027",
    "Bill 500 Example Credit Union", "Amount 100 Example Credit Union", "Example Credit Union 100",
  ])("does not publish financial details in the event name: %s", (eventName) => {
    const source = html().replaceAll("Example Party", eventName);
    expect(parseContractDocument(source, { ...expected, eventName })).toBeNull();
    const result = parseContractDocument(html(), expected)!;
    expect(validateStoredContractDocument({ ...result, event: { ...result.event, name: eventName } }, expected)).toBeNull();
  });

  it.each(["937-555-0100", "1 (937) 555-0100", "(937) 555-0100 ext. 123456", "+441234567890", "+123456789012345 x123"])("keeps a normal or explicit international POC phone: %s", (phone) => {
    const source = html().replace("(937) 555-0100", phone);
    const result = parseContractDocument(source, expected)!;
    expect(result.poc?.phone).toBe(phone);
    expect(validateStoredContractDocument(result, expected)?.poc?.phone).toBe(phone);
  });

  it.each(["4111111111111111", "+4111111111111111", "123456789012345", "9375550100 ext. 1234567", "--- () ---"])("does not publish a malformed or PAN-like POC phone: %s", (phone) => {
    const source = html().replace("(937) 555-0100", phone);
    expect(parseContractDocument(source, expected)!.poc?.phone).toBeNull();
    const result = parseContractDocument(html(), expected)!;
    expect(validateStoredContractDocument({ ...result, poc: { ...result.poc, phone } }, expected)).toBeNull();
  });

  it("returns original operational wording and quantities with the customer POC only", () => {
    const result = parseContractDocument(html(), expected)!;
    expect(result.event).toEqual({ eventId: "12345", date: "2026-12-10", name: "Example Party", time: "2:00 pm – 5:00 pm", guestCount: "150", areas: ["VIP 1 and VIP 2"] });
    expect(result.poc).toEqual({ name: "Pat Example", email: "poc@example.test", phone: "(937) 555-0100" });
    expect(result.sections).toEqual([{ title: "Food", items: [{ quantity: "16", description: ["Taco Bar & sides", "Keep warm."] }] }]);
    expect(JSON.stringify(result)).not.toMatch(/CANARY|sales@|href|mailto|<table|https:/);
    expect(result.detailsOmitted).toBe(true);
    expect(validateStoredContractDocument(result, expected)).toEqual(result);
  });

  it("omits billing, signature, terms and unknown sections without forwarding markup", () => {
    const extra = component("billing_items", "BILLING_CANARY") + component("rich_text_box", "TERMS_CANARY", "TERMS AND CONDITIONS") +
      component("signature", "SIGNATURE_CANARY") + component("custom_unknown", "UNKNOWN_CANARY") +
      component("rich_text_box", `<div class="rich_text_wrap"><p>Put signs by entry.</p><p>Apply a credit of $100.00 BILLING_NOTE_CANARY.</p></div>`, "SPECIAL INSTRUCTIONS");
    const result = parseContractDocument(owner + wrap(body() + extra), expected)!;
    expect(result.notes).toEqual(["Put signs by entry."]);
    expect(result.needsReview).toBe(true);
    expect(JSON.stringify(result)).not.toContain("CANARY");
  });

  it("reads additional charges as activities, preserving source units without calculations", () => {
    const extra = component("line_items", `<table><tbody>${line("<p>Bowling per hour, per lane</p><p>8 lanes for 2 hours</p>", "16")}</tbody></table>`, "ADDITIONAL CHARGES");
    const result = parseContractDocument(owner + wrap(body() + extra), expected)!;
    expect(result.sections[1]).toEqual({ title: "Activities", items: [{ quantity: "16", description: ["Bowling per hour, per lane", "8 lanes for 2 hours"] }] });
  });

  it.each(["Thursday, December 10, 2026", "Thursday December 10th 2026", "December 10, 2026", "Dec 10 2026", "12/10/2026", "2026-12-10"])("verifies the newer EVENT ORDER's name/date sibling header: %s", (date) => {
    const result = parseContractDocument(orderHtml(date), expected)!;
    expect(result.event.eventId).toBe(expected.eventId);
    expect(result.event.date).toBe(expected.date);
    expect(result.poc?.name).toBe("Pat Example");
    expect(result.sections[0].items[0].quantity).toBe("16");
  });

  it.each(["Friday, December 10, 2026", "Thursday, December 11, 2026", "December 10st, 2026"])("rejects inconsistent newer header dates: %s", (date) => {
    expect(parseContractDocument(orderHtml(date), expected)).toBeNull();
  });

  it("does not reuse the new header-date fallback for old contracts, disconnected dates or conflicting summary dates", () => {
    expect(parseContractDocument(orderHtml().replace("EVENT ORDER", "EVENT CONTRACT"), expected)).toBeNull();
    const disconnected = orderHtml().replace("<td>Thursday, December 10, 2026</td>", "<td>Other text</td>").replace("<td>EVENT ORDER</td>", "<td>EVENT ORDER</td><td>Thursday, December 10, 2026</td>");
    expect(parseContractDocument(disconnected, expected)).toBeNull();
    const contradictory = orderHtml().replace('<td data-cy="event_time">', '<td data-cy="event_date">12/11/2026</td><td data-cy="event_time">');
    expect(parseContractDocument(contradictory, expected)).toBeNull();
    expect(parseContractDocument(orderHtml().replace("EVENT ORDER", "EVENT ORDER EVENT CONTRACT"), expected)).toBeNull();
  });

  it("omits a mixed financial description line instead of reconstructing it", () => {
    const source = html().replace("Keep warm.", "Includes a $15 preloaded drink card.");
    const result = parseContractDocument(source, expected)!;
    expect(result.sections[0].items[0].description).toEqual(["Taco Bar & sides"]);
    expect(result.needsReview).toBe(true);
    expect(JSON.stringify(result)).not.toContain("$15");
  });

  it("omits unstructured content and payment/card instructions even without currency symbols", () => {
    const source = html().replace("Keep warm.", "VISA card ending 1234.");
    const result = parseContractDocument(source, expected)!;
    expect(result.sections[0].items[0].description).toEqual(["Taco Bar & sides"]);
    expect(result.needsReview).toBe(true);
    const unstructured = parseContractDocument(owner + wrap(body() + "<p>UNSTRUCTURED_CANARY</p>"), expected)!;
    expect(unstructured.needsReview).toBe(true);
    expect(JSON.stringify(unstructured)).not.toContain("UNSTRUCTURED_CANARY");
  });

  it("does not include script, CSS, hidden text, URL attributes, embedded forms or images", () => {
    const hostile = `<p onclick="ATTR_CANARY()">Taco Bar &amp; sides<script>SCRIPT_CANARY</script><style>CSS_CANARY</style><span hidden>HIDDEN_CANARY</span><span aria-hidden="true">ARIA_CANARY</span><span style="display:none">DISPLAY_CANARY</span><span class="price">PRICE_CANARY</span><img alt="IMAGE_CANARY" src="https://private.test/"></p><div style="visibility:hidden"><p>ANCESTOR_CANARY</p></div><form><p>FORM_CANARY</p></form><p><a href="https://private.test/">Keep warm.</a></p>`;
    const result = parseContractDocument(html().replace("<p>Taco Bar &amp; sides</p><p>Keep warm.</p>", hostile), expected)!;
    expect(result.sections[0].items[0].description).toEqual(["Taco Bar & sides", "Keep warm."]);
    expect(JSON.stringify(result)).not.toMatch(/CANARY|private\.test|onclick/);
  });

  it.each([
    (source: string) => source.replace("events/12345/", "events/99999/"),
    (source: string) => source.replace(summary(), summary("12/11/2026")),
    (source: string) => source.replace("Example Party</td>", "Other Party</td>"),
    (source: string) => source.replace("EVENT CONTRACT", "EVENT INVOICE"),
    (source: string) => source.replace(summary(), summary() + summary()),
    (source: string) => source + wrap(body()),
    (source: string) => source + `<a href="/public_profile/events/99999/payment_source_authorization">Different event</a>`,
    (source: string) => source.replace(owner, ""),
  ])("rejects mismatched, ambiguous or unowned documents", (alter) => {
    expect(parseContractDocument(alter(html()), expected)).toBeNull();
  });

  it("rejects duplicate sections and POC tables rather than picking one", () => {
    const extra = component("line_items", `<table><tbody>${line()}</tbody></table>`, "FOOD");
    expect(parseContractDocument(owner + wrap(body() + extra), expected)).toBeNull();
    expect(parseContractDocument(owner + wrap(body() + component("rich_text_box", contacts)), expected)).toBeNull();
  });

  it("enforces input size, node depth, item count and valid expected identity", () => {
    expect(parseContractDocument("x".repeat(1_000_001), expected)).toBeNull();
    expect(parseContractDocument("<i></i>".repeat(20_001), expected)).toBeNull();
    expect(parseContractDocument(html().replace("Keep warm.", "<div>".repeat(90) + "Deep" + "</div>".repeat(90)), expected)).toBeNull();
    expect(parseContractDocument(html().replace(line(), line().repeat(201)), expected)).toBeNull();
    expect(parseContractDocument(html(), { ...expected, date: "2026-02-30" })).toBeNull();
    expect(parseContractDocument(html(), { ...expected, eventId: "012345" })).toBeNull();
  });

  it("revalidates persisted strings and rebuilds only the allowlisted DTO", () => {
    const result = parseContractDocument(html(), expected)!;
    const withExtra = { ...result, rawHtml: "PRIVATE_CANARY", url: "https://private.test", event: { ...result.event, billing: 500 } };
    expect(validateStoredContractDocument(withExtra, expected)).toEqual(result);
    expect(validateStoredContractDocument(result, { ...expected, eventId: "9" })).toBeNull();
    expect(validateStoredContractDocument({ ...result, sections: [{ title: "Food", items: [{ quantity: "16", description: ["Payment due $500.00"] }] }] })).toBeNull();
    expect(validateStoredContractDocument({ ...result, sections: [{ title: "Food", items: [{ quantity: "16", description: ["ｐａｙｍｅｎｔ ｄｕｅ 500"] }] }] })).toBeNull();
    expect(validateStoredContractDocument({ ...result, poc: { ...result.poc, email: "https://private.test" } })).toBeNull();
    expect(validateStoredContractDocument({ ...result, sections: [...result.sections, ...result.sections] })).toBeNull();
  });
});
