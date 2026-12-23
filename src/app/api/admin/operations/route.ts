import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { hasAdminSession } from "@/lib/admin-auth";
import { loadAdminOperations } from "@/lib/admin-operations-loader";
import { isValidEventPlanDate } from "@/lib/event-plans/horizon";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

const headers = { "cache-control": "private, no-store, max-age=0", vary: "Cookie" };

export async function GET(request: Request) {
  if (!hasAdminSession(await cookies())) {
    return NextResponse.json({ error: "Admin session required." }, { status: 401, headers });
  }
  const params = new URL(request.url).searchParams;
  const startDate = params.get("startDate");
  const endDate = params.get("endDate");
  // ISO dates represent venue calendar days; compare dates, not the length of DST days.
  if (!startDate || !endDate || !isValidEventPlanDate(startDate) || !isValidEventPlanDate(endDate) ||
      startDate > endDate || Date.parse(endDate) - Date.parse(startDate) > 30 * 86_400_000) {
    return NextResponse.json({ error: "Choose a date range of 1 to 31 days." }, { status: 400, headers });
  }
  try {
    const review = await loadAdminOperations(new Date(), { startDate, endDate });
    return NextResponse.json(review, { headers });
  } catch {
    return NextResponse.json({ error: "Event readiness is temporarily unavailable." }, { status: 502, headers });
  }
}
