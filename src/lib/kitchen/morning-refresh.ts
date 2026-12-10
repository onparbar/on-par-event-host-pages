import "server-only";

import { todayInEntertainmentTimeZone, zonedDateTimeToIso } from "@/lib/entertainment/time";
import { isPreviewReviewOnly } from "@/lib/operations/preview-review";
import { getKitchenStorage, type KitchenStorage } from "./storage";
import { refreshTripleseatKitchenDay } from "./sync";

const RUNNING_WINDOW_MS = 5 * 60_000;

/** Both UTC cron hours are scheduled; only the Eastern 9:00–9:10 minutes run. */
export function morningKitchenRefreshWindow(now: Date) {
  if (!Number.isFinite(now.getTime())) return null;
  const date = todayInEntertainmentTimeZone(now);
  const dueAt = Date.parse(zonedDateTimeToIso(date, 9, 0));
  return now.getTime() >= dueAt && now.getTime() < dueAt + 11 * 60_000 ? { date, dueAt } : null;
}

type Options = {
  now?: Date;
  env?: Readonly<Record<string, string | undefined>>;
  storage?: KitchenStorage;
  refreshKitchen?: typeof refreshTripleseatKitchenDay;
};

export type MorningKitchenRefreshResult = {
  date: string | null;
  refreshed: boolean;
  incomplete?: boolean;
  skipped?: "non-production" | "outside-morning-window" | "already-running" | "already-refreshed";
  eventCount?: number;
  retainedUnverifiedCount?: number;
};

/** Source-only refresh: existing saves retain assignments, prep history and orders. */
export async function refreshMorningKitchen(options: Options = {}): Promise<MorningKitchenRefreshResult> {
  const env = options.env ?? process.env;
  if (isPreviewReviewOnly(env) || env.VERCEL_ENV !== "production") {
    return { date: null, refreshed: false, skipped: "non-production" };
  }
  const now = options.now ?? new Date();
  const window = morningKitchenRefreshWindow(now);
  if (!window) return { date: null, refreshed: false, skipped: "outside-morning-window" };

  const storage = options.storage ?? getKitchenStorage();
  const day = await storage.getDay(window.date);
  const sync = day.sync?.eventDate === window.date ? day.sync : null;
  const startedAt = Date.parse(sync?.startedAt ?? "");
  if (sync?.status === "running" && startedAt <= now.getTime() && startedAt > now.getTime() - RUNNING_WINDOW_MS) {
    return { date: window.date, refreshed: false, skipped: "already-running" };
  }
  const lastSuccess = Date.parse(sync?.lastSuccessfulSyncAt ?? "");
  if (sync?.status === "success" && !sync.unverifiedEventIds?.length && lastSuccess >= window.dueAt && lastSuccess <= now.getTime()) {
    return { date: window.date, refreshed: false, skipped: "already-refreshed" };
  }

  const result = await (options.refreshKitchen ?? refreshTripleseatKitchenDay)(window.date, { storage, now });
  return { date: window.date, refreshed: true, ...result,
    ...(result.retainedUnverifiedCount > 0 ? { incomplete: true } : {}) };
}
