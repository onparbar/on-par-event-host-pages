import { KITCHEN_RULE_CONFIG, type KitchenRuleConfig } from "./config";
import { normalizeKitchenSelections } from "./normalize";
import type { KitchenSourceEvent } from "./types";

/** User-approved batch counts for these exact contracts; prep sheets only. */
export function approvedTacoPrepConfig(source: KitchenSourceEvent): KitchenRuleConfig | null {
  const lexis = String(source.eventId) === "61201200" && String(source.bookingId) === "57706879" &&
    source.localDate === "2026-12-16" && source.guestCount === 650;
  const gaylor = String(source.eventId) === "62756454" && String(source.bookingId) === "59101572" &&
    source.localDate === "2026-12-17" && source.localDateVerified === true && source.guestCount === 250;
  if ((!lexis && !gaylor) || source.localDateVerified === false || source.vipBooking) return null;
  const guests = lexis ? 650 : 250;
  const batches = lexis ? 27 : 11;
  const bars = normalizeKitchenSelections(source.selections).filter((selection) =>
    selection.kinds.some((kind) => kind.startsWith("bar:")),
  );
  if (bars.length !== 1 || bars[0].isFood === false || !bars[0].quantityProvided ||
      bars[0].quantity !== guests || !bars[0].kinds.includes("bar:taco") ||
      bars[0].kinds.some((kind) => kind.startsWith("bar:") && kind !== "bar:taco") ||
      !bars[0].kinds.includes(lexis ? "package:the-front-nine" : "package:the-full-course")) return null;
  return {
    ...KITCHEN_RULE_CONFIG,
    ruleVersion: `${KITCHEN_RULE_CONFIG.ruleVersion}-${lexis ? "lexis-650-27" : "gaylor-250-11"}`,
    taco: {
      ...KITCHEN_RULE_CONFIG.taco,
      maxGuests: guests,
      bands: [...KITCHEN_RULE_CONFIG.taco.bands, { minGuests: guests, maxGuests: guests, batches }],
    },
  };
}
