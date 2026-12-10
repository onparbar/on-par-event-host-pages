import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { refreshMorningKitchen } from "@/lib/kitchen/morning-refresh";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 240;

const headers = { "cache-control": "private, no-store" };

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET?.trim();
  const expected = Buffer.from(`Bearer ${secret ?? ""}`);
  const supplied = Buffer.from(request.headers.get("authorization") ?? "");
  if (!secret || expected.length !== supplied.length || !timingSafeEqual(expected, supplied)) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401, headers });
  }
  try {
    const result = await refreshMorningKitchen();
    return NextResponse.json(result, { status: result.incomplete ? 503 : 200, headers });
  } catch {
    return NextResponse.json({ error: "The morning Kitchen refresh could not complete. Saved checklists remain available; check the Kitchen sync status." },
      { status: 503, headers });
  }
}
