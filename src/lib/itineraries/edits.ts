import type { EventPlan, EventPlanEntertainmentItem, ItineraryAsset } from "@/lib/event-plans/types";
import { itineraryDrinkLines } from "./presentation";
import { normalizeEntertainmentDurationHours } from "@/lib/entertainment/duration";

export type ItineraryEditFields = Partial<Pick<EventPlan, "name" | "time" | "guest_count" | "rooms" | "food" | "entertainment" | "special_instructions">> & { drinkLines?: string[] };
export type ItineraryEdit = { updatedAt: string; sourceUpdatedAt: string | null; fields: ItineraryEditFields; miniGolfQuantityOverrides?: Array<{ index: number; name: string; quantity: string }>; miniGolfSourceSignature?: string };

const editableKeys = ["name", "time", "guest_count", "rooms", "food", "entertainment", "special_instructions", "drinkLines"] as const;
const isMiniGolf = (name: string) => /mini\s*golf/i.test(name);

function miniGolfSourceSignature(items: readonly EventPlanEntertainmentItem[]) {
  return JSON.stringify(items.filter((item) => isMiniGolf(item.name)).map(({ name, quantity }) => ({ name, quantity })));
}

function savedMiniGolfRows(edit?: ItineraryEdit): EventPlanEntertainmentItem[] | null {
  if (!edit?.miniGolfQuantityOverrides?.length || !edit.miniGolfSourceSignature) return null;
  try {
    const rows: unknown = JSON.parse(edit.miniGolfSourceSignature);
    if (!Array.isArray(rows) || !rows.length || rows.length > 50) return null;
    const saved = rows.map((row) => {
      if (!row || typeof row !== "object") throw new Error("Invalid saved Mini Golf row.");
      const name = text(row.name, 120);
      if (!isMiniGolf(name)) throw new Error("Invalid saved Mini Golf row.");
      return { name, quantity: text(row.quantity, 120), time: "", duration: "" };
    });
    return edit.miniGolfQuantityOverrides.every((row) => saved[row.index]?.name === row.name) ? saved : null;
  } catch {
    return null;
  }
}

export function itineraryMiniGolfSourceChanged(plan: EventPlan, edit?: ItineraryEdit) {
  return Boolean(savedMiniGolfRows(edit) && edit?.miniGolfSourceSignature !== miniGolfSourceSignature(plan.entertainment));
}

function text(value: unknown, maximum = 500) {
  if (typeof value !== "string" || value.length > maximum) throw new Error("Itinerary text is invalid or too long.");
  return value.trim();
}

function lines(value: unknown) {
  if (!Array.isArray(value) || value.length > 100) throw new Error("Itinerary lists may contain up to 100 lines.");
  return value.map((item) => text(item, 1000)).filter(Boolean);
}

function entertainment(value: unknown): EventPlanEntertainmentItem[] {
  if (!Array.isArray(value) || value.length > 50) throw new Error("Itinerary entertainment may contain up to 50 items.");
  return value.map((item) => {
    if (!item || typeof item !== "object") throw new Error("Invalid itinerary entertainment item.");
    const row = item as Record<string, unknown>;
    const name = text(row.name, 120);
    if (!name) throw new Error("Entertainment items need a name.");
    return { name, quantity: text(row.quantity, 120), time: isMiniGolf(name) ? "" : text(row.time, 120), duration: isMiniGolf(name) ? "" : normalizeEntertainmentDurationHours(text(row.duration, 120)) };
  });
}

function miniGolfQuantities(value: unknown): NonNullable<ItineraryEdit["miniGolfQuantityOverrides"]> {
  if (!Array.isArray(value) || value.length > 50) throw new Error("Invalid Mini Golf quantity overrides.");
  const indexes = new Set<number>();
  return value.map((item) => {
    if (!item || typeof item !== "object") throw new Error("Invalid Mini Golf quantity override.");
    const row = item as Record<string, unknown>;
    const name = text(row.name, 120);
    const index = row.index as number;
    if (!isMiniGolf(name) || !Number.isSafeInteger(index) || index < 0 || index >= 50 || indexes.has(index)) throw new Error("Invalid Mini Golf quantity override.");
    indexes.add(index);
    return { index, name, quantity: text(row.quantity, 120) };
  });
}

export function normalizeItineraryEdits(value: unknown): Record<string, ItineraryEdit> {
  if (value === undefined) return {};
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).length > 1000) throw new Error("Invalid itinerary edits.");
  return Object.fromEntries(Object.entries(value).map(([key, raw]) => {
    if (!/^[1-9]\d*$/.test(key) || !Number.isSafeInteger(Number(key)) || !raw || typeof raw !== "object") throw new Error("Invalid itinerary event.");
    const edit = raw as ItineraryEdit;
    if (typeof edit.updatedAt !== "string" || !Number.isFinite(Date.parse(edit.updatedAt)) || (edit.sourceUpdatedAt !== null && (typeof edit.sourceUpdatedAt !== "string" || !Number.isFinite(Date.parse(edit.sourceUpdatedAt))))) throw new Error("Invalid itinerary edit revision.");
    if (!edit.fields || typeof edit.fields !== "object" || Array.isArray(edit.fields)) throw new Error("Invalid itinerary fields.");
    const fields: ItineraryEditFields = {};
    for (const field of editableKeys) {
      if (edit.fields[field] === undefined) continue;
      if (field === "name" || field === "time") {
        const value = text(edit.fields[field], 180);
        if (!value) throw new Error("Event name and time cannot be blank.");
        fields[field] = value;
      } else if (field === "guest_count") {
        const count = edit.fields[field];
        if (!Number.isSafeInteger(count) || count! < 0 || count! > 10000) throw new Error("Guest count must be a whole number from 0 to 10,000.");
        fields.guest_count = count;
      } else if (field === "entertainment") fields.entertainment = entertainment(edit.fields.entertainment);
      else fields[field] = lines(edit.fields[field]);
    }
    const overrides = edit.miniGolfQuantityOverrides === undefined ? [] : miniGolfQuantities(edit.miniGolfQuantityOverrides);
    const signature = overrides.length ? text(edit.miniGolfSourceSignature, 75000) : undefined;
    if (overrides.length && !signature) throw new Error("Mini Golf quantity overrides need their source signature.");
    return [key, { updatedAt: edit.updatedAt, sourceUpdatedAt: edit.sourceUpdatedAt, fields, ...(overrides.length ? { miniGolfQuantityOverrides: overrides, miniGolfSourceSignature: signature } : {}) }];
  }));
}

export function applyItineraryEdit<T extends EventPlan>(plan: T, edit?: ItineraryEdit): T & Pick<ItineraryAsset, "itinerary_edit"> {
  if (!edit) return plan;
  const { drinkLines: _drinkLines, ...fields } = edit.fields;
  const result = { ...plan, ...fields, itinerary_edit: edit };
  if (fields.entertainment || edit.miniGolfQuantityOverrides?.length) {
    // Same-name source rows have no stable IDs. Keep the saved row set rather than
    // silently reverting its quantity or attaching an override to a different row.
    const savedGolf = savedMiniGolfRows(edit);
    const overrides = savedGolf ? edit.miniGolfQuantityOverrides : undefined;
    const golf = (savedGolf ?? plan.entertainment.filter((item) => isMiniGolf(item.name))).map((item, index) => {
      const override = overrides?.find((row) => row.index === index && row.name === item.name);
      return { ...item, quantity: override?.quantity ?? item.quantity, time: "", duration: "" };
    });
    let golfIndex = 0;
    result.entertainment = fields.entertainment || itineraryMiniGolfSourceChanged(plan, edit) ? [
      ...(fields.entertainment ?? plan.entertainment).filter((item) => !isMiniGolf(item.name)).map((item) => ({ ...item, duration: normalizeEntertainmentDurationHours(item.duration) })),
      ...golf,
    ] : plan.entertainment.map((item) => isMiniGolf(item.name) ? golf[golfIndex++] : item);
  }
  return result;
}

export function buildItineraryEdit(base: ItineraryAsset, fields: Required<ItineraryEditFields>, now: string, previousEdit?: ItineraryEdit): ItineraryEdit | null {
  const normalized = normalizeItineraryEdits({ [base.id]: { fields, sourceUpdatedAt: base.source_updated_at ?? null, updatedAt: now } })[String(base.id)].fields;
  const sourceGolf = savedMiniGolfRows(previousEdit) ?? base.entertainment.filter((item) => isMiniGolf(item.name));
  const editedGolf = (normalized.entertainment ?? []).filter((item) => isMiniGolf(item.name));
  if (JSON.stringify(sourceGolf.map((item) => item.name)) !== JSON.stringify(editedGolf.map((item) => item.name))) throw new Error("Mini Golf activities cannot be added, removed, or renamed here. Only their displayed quantity can be edited.");
  const miniGolfQuantityOverrides = editedGolf.flatMap((item, index) => item.quantity === sourceGolf[index].quantity && !previousEdit?.miniGolfQuantityOverrides?.some((row) => row.index === index && row.name === item.name) ? [] : [{ index, name: item.name, quantity: item.quantity }]);
  const changes: ItineraryEditFields = {};
  for (const key of editableKeys) {
    const source = key === "drinkLines" ? itineraryDrinkLines({ ...base, ...normalized, itinerary_edit: undefined }) : base[key];
    const comparableSource = key === "entertainment" ? entertainment(base.entertainment).filter((item) => !isMiniGolf(item.name)) : source;
    const edited = key === "entertainment" ? normalized.entertainment?.filter((item) => !isMiniGolf(item.name)) : normalized[key];
    if (Object.hasOwn(previousEdit?.fields ?? {}, key) || JSON.stringify(comparableSource ?? []) !== JSON.stringify(edited)) Object.assign(changes, { [key]: edited });
  }
  if (!Object.keys(changes).length && !miniGolfQuantityOverrides.length) return null;
  return normalizeItineraryEdits({ [base.id]: { fields: changes, miniGolfQuantityOverrides, miniGolfSourceSignature: miniGolfSourceSignature(sourceGolf), sourceUpdatedAt: base.source_updated_at ?? null, updatedAt: now } })[String(base.id)];
}
