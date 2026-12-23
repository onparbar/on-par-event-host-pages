// The anonymous staff view omits whole contaminated fields rather than guessing
// which part of a price, contact detail, link, or HTML fragment is operational.
const PRIVATE_TEXT = /[\p{Sc}\p{Cf}<>@%\u0000-\u001f\u007f]|(?:[a-z][a-z0-9+.-]*:\/\/|www\.|mailto:|tel:|javascript:|data:)|&(?:#\w+|[a-z][a-z0-9]+);|\b\d[\d,]*\.\d{2}\b|\b(?:card\s*(?:ending|ends|last|number|no\.?|#)|last\s*(?:four|4)|visa|mastercard|amex|american\s+express|discover)\b|\b(?:billing|bill|invoice|deposits?|payments?|payable|paid|due|subtotal|total|gratuity|refunds?|credit|debit|bank|routing|account|contact|phone|mobile|e-?mail|balance|pricing|prices?|costs?|rates?|charges?|amount|owed|fees?|discounts?|tips?|tax(?:es)?|dollars?|usd|eur|gbp|cad|aud)\b|(?:\+?\d[\s().-]*){7,}/iu;

export function isPrivateContractText(normalized: string) {
  return PRIVATE_TEXT.test(normalized);
}

// Screen the entire title except the word "Credit" in an organization suffix.
// Tripleseat titles sometimes end with the event date. Never change the displayed name.
export function contractEventNameForScreening(normalized: string) {
  return normalized.replace(/\bcredit +(?=union(?: +\d{1,2}\/\d{1,2}\/\d{4})?$)/iu, "");
}
