import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { hasAdminSession } from "@/lib/admin-auth";
import { isSameOriginOperationalRequest } from "@/lib/operational-access";
import { parseContractSyncInput, syncOriginalContracts } from "@/lib/operations/contract-sync";
import { isPreviewReviewOnly } from "@/lib/operations/preview-review";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 240;

const headers = { "cache-control": "private, no-store, max-age=0", "referrer-policy": "no-referrer", vary: "Cookie" };
const error = (message: string, status: number) => NextResponse.json({ error: message }, { status, headers });

export async function POST(request: Request) {
  if (isPreviewReviewOnly() || process.env.VERCEL_ENV !== "production") return error("Contract updates are disabled outside Production.", 403);
  if (!isSameOriginOperationalRequest(request)) return error("This action must come from Event Host.", 403);
  if (!hasAdminSession(await cookies())) return error("Admin sign-in required.", 401);
  const input = parseContractSyncInput(await request.json().catch(() => null));
  if (!input) return error("Choose one date and 1–15 distinct event IDs.", 400);
  try {
    return NextResponse.json(await syncOriginalContracts(input), { headers });
  } catch {
    return error("Contracts could not be checked. Existing event edits were retained; reload before trying again.", 502);
  }
}
