// Synthetic, redacted structure matching the verified newer Tripleseat EVENT ORDER layout.
const component = (type: string, content: string, header = "") => `<div class="doc_component" data-doc-component-type="${type}">${header ? `<div class="component component-header"><table><tr><td>${header}</td></tr></table></div>` : ""}${content}</div>`;
const group = (name: string) => `<tr><td></td><td><strong>${name}</strong></td><td></td><td></td></tr>`;
const row = (quantity: string, description: string, prices = false) => `<tr><td class="qty">${quantity}</td><td class="description">${description}</td>${prices ? '<td class="price">BILLING_PRICE_CANARY $25.00</td><td class="grand_total">BILLING_TOTAL_CANARY $400.00</td>' : ""}</tr>`;
export const EVENT_ORDER_MENU_EXPECTED = { eventId: "12345", date: "2026-12-10", eventName: "Example Party" };
export const EVENT_ORDER_MENU_ROWS = [
  group("Food packages"), row("150", "The Full Course | Taco Bar - Food + Beverage"),
  row("", "<i>Lunch package.</i>"), row("", "Includes a $15 preloaded drink card for each guest.", true), row("", "Soft drinks included.", true),
  group("Entertainment"), row("16", "Duckpin Bowling per hour, per lane"),
  row("", "<i>*6 people per lane</i>"), row("", "8 lanes for 2 hours", true),
  group("Additional items"), row("4", "Assorted Desserts", true), row("", "Eight assorted treats."),
].join("");
export const EVENT_ORDER_MENU_COMPONENT = component("menu_selections", `<div class="clearfix"><table class="line_item_table"><thead style="display:none"><tr><th class="qty">Qty</th><th class="description">Description</th><th class="price">Price</th></tr></thead><tbody>${EVENT_ORDER_MENU_ROWS}</tbody></table></div>`, "MENU SELECTIONS");
export const EVENT_ORDER_MENU_HTML = `<script>TS.document_public.request_payment_url = 'https://portal.tripleseat.com/public_profile/events/12345/mark_payment_request';</script><div class="document_wrap">` +
  component("rich_text_box_static", "<div class=\"rich_text_wrap\"><table><tr><td>Example Party</td><td>Thursday, December 10, 2026</td></tr></table></div>") +
  component("rich_text_box_static", "<table><tr><td>EVENT ORDER</td></tr></table>") +
  component("rich_text_box", "<div class=\"rich_text_wrap\"><table><tr><td>ACCOUNT: Example Party</td><td>SALES MANAGER: Manager</td></tr><tr><td>CONTACT: Pat Example</td><td>EMAIL: sales@example.test</td></tr><tr><td>PHONE: (937) 555-0100</td><td>PHONE: 937-555-0199</td></tr><tr><td>EMAIL: <a href=\"mailto:poc@example.test\">poc@example.test</a></td><td></td></tr></table></div>") +
  component("multiple_events_table", '<table class="multiple_events_table"><thead><tr><th>Areas</th><th>Time</th><th>Guests</th></tr></thead><tbody><tr data-cy="multi_events_row"><td data-cy="event_areas">VIP 1</td><td data-cy="event_time">2:00 pm – 5:00 pm</td><td data-cy="event_guests">150</td></tr></tbody></table>', "EVENT SUMMARY") +
  component("multiple_events_table", "") + component("multiple_events_table", "") + EVENT_ORDER_MENU_COMPONENT +
  component("billing_items", "BILLING_CANARY $4,000.00") + component("rich_text_box", "TERMS_CANARY", "TERMS AND CONDITIONS") + component("signature", "SIGNATURE_CANARY") + "</div>";
