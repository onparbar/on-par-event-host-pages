import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { hasAdminSession } from "@/lib/admin-auth";
import { loadAdminOperations } from "@/lib/admin-operations-loader";
import { isValidEventPlanDate } from "@/lib/event-plans/horizon";
import { isSameOriginOperationalRequest } from "@/lib/operational-access";
import { columns } from "@/lib/operations/admin-readiness";
import { saveReadinessApproval } from "@/lib/operations/admin-readiness-storage";
import { isPreviewReviewOnly } from "@/lib/operations/preview-review";
import { StaleSaveError } from "@/lib/stale-save";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

const headers = { "cache-control": "private, no-store, max-age=0", vary: "Cookie" };
const error = (message: string, status: number) => NextResponse.json({ error: message }, { status, headers });

export async function PUT(request: Request) {
  if (isPreviewReviewOnly()) return error("This preview is read-only.", 403);
  if (!isSameOriginOperationalRequest(request)) return error("This action must come from Event Host.", 403);
  if (!hasAdminSession(await cookies())) return error("Admin session expired. Reload and sign in again.", 401);
  const body = await request.json().catch(() => null);
  const area = columns.find(name => name === body?.area);
  if (!area || typeof body.date !== "string" || !isValidEventPlanDate(body.date) ||
      !Number.isSafeInteger(body.eventId) || body.eventId <= 0 ||
      typeof body.fingerprint !== "string" || !/^[a-f0-9]{64}$/.test(body.fingerprint) ||
      !(body.approvedAt === null || typeof body.approvedAt === "string")) {
    return error("Choose one flagged readiness item.", 400);
  }
  try {
    const day = await loadAdminOperations(new Date(), { startDate: body.date, endDate: body.date });
    const event = day.completeness.find(e => e.eventId === body.eventId && e.date === body.date);
    const approval = event?.readiness?.[area];
    if (!event || !approval || approval.fingerprint !== body.fingerprint || approval.approvedAt !== body.approvedAt) {
      throw new StaleSaveError();
    }
    return NextResponse.json(await saveReadinessApproval(event, area, approval), { headers });
  } catch (cause) {
    if (cause instanceof StaleSaveError) return error("Readiness changed. Refresh and review before trying again.", 409);
    return error("Could not save this approval. Please try again.", 503);
  }
}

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
