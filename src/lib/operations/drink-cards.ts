export type DrinkCard = { quantity: number | null; valueCents: number | null };

function count(value: unknown) {
  const n = typeof value === "string" && /^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.0+)?$/.test(value)
    ? Number(value.replaceAll(",", "")) : value;
  return typeof n === "number" && Number.isSafeInteger(n) && n > 0 && n <= 999999 ? n : null;
}

// Only the face value explicitly attached to a drink card is guest-facing.
// Never use the line price, package price or total.
export function drinkCard(text: string, quantity?: unknown, guests?: unknown): DrinkCard | null {
  const line = text.normalize("NFKC").replace(/\s+/g, " ").trim()
    .replace(/\b(?:prepaid|preloaded) (\$\d{1,4}(?:\.\d{2})?) (?:drink|RFID) cards?\b/gi, "$1 prepaid drink card");
  if (/\b(?:no|not|without|excluded|optional|instead|deposit|invoice|payment|balance)\b/i.test(line)) return null;
  // Tripleseat can join the Back Nine RFID sentence directly to the soft drink inclusion.
  const inclusion = /(?:\bincludes (?:a|one|1) |^|[.,] )(\$\d{1,4}(?:\.\d{2})? (?:prepaid |preloaded )?drink card)(?: for alcoholic beverages)?( for each guest| per (?:guest|person))(?=[.,]| soft drinks (?:included|free of charge)\b|$)/i.exec(line);
  const label = inclusion?.[1] ?? line.replace(/^The Full Course[^$]*?Food \+ (?=\$)|^Includes (?:a|one|1) /i, "");
  const match = /^(?:(\d{1,6})(?:\s*[×x]\s*|\s+))?(?:\$(\d{1,4}(?:\.\d{2})?) )?(?:prepaid |preloaded )?drink cards?(?:(?: [·–—-] |: | @ | )\$(\d{1,4}(?:\.\d{2})?)(?: each)?)?\.?$/i.exec(label);
  if (!match || (match[2] && match[3])) return null;
  const explicit = count(match[1]), row = count(quantity);
  const amount = match[2] ?? match[3];
  const valueCents = amount ? Math.round(Number(amount) * 100) : null;
  if (valueCents === 0 || (match[1] && !explicit) || (quantity != null && !row)) return null;
  return {
    quantity: explicit && row && explicit !== row ? null : explicit ?? row ?? (inclusion ? count(guests) : null),
    valueCents,
  };
}

export function drinkCardLabel({ quantity, valueCents }: DrinkCard) {
  const cards = quantity ? quantity + " prepaid drink card" + (quantity === 1 ? "" : "s") : "Prepaid drink cards";
  if (!valueCents) return cards;
  return cards + " · $" + (valueCents / 100).toFixed(valueCents % 100 ? 2 : 0) + " each";
}
