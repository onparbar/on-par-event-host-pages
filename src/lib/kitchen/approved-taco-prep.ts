import { KITCHEN_RULE_CONFIG, type KitchenRuleConfig } from "./config";
import { normalizeKitchenSelections } from "./normalize";
import type { KitchenSourceEvent } from "./types";

/** User-approved 27 batches for this 650-serving contract; prep sheet only. */
export function approvedTacoPrepConfig(source: KitchenSourceEvent): KitchenRuleConfig | null {
  if (String(source.eventId) !== "61201200" || String(source.bookingId) !== "57706879" ||
      source.localDate !== "2026-12-16" || source.localDateVerified === false ||
      source.guestCount !== 650 || source.vipBooking) return null;
  const bars = normalizeKitchenSelections(source.selections).filter((selection) =>
    selection.kinds.some((kind) => kind.startsWith("bar:")),
  );
  if (bars.length !== 1 || bars[0].isFood === false || !bars[0].quantityProvided ||
      bars[0].quantity !== 650 || !bars[0].kinds.includes("bar:taco") ||
      bars[0].kinds.some((kind) => kind.startsWith("bar:") && kind !== "bar:taco") ||
      !bars[0].kinds.includes("package:the-front-nine")) return null;
  return {
    ...KITCHEN_RULE_CONFIG,
    ruleVersion: `${KITCHEN_RULE_CONFIG.ruleVersion}-lexis-650-27`,
    taco: {
      ...KITCHEN_RULE_CONFIG.taco,
      maxGuests: 650,
      bands: [...KITCHEN_RULE_CONFIG.taco.bands, { minGuests: 650, maxGuests: 650, batches: 27 }],
    },
  };
}
