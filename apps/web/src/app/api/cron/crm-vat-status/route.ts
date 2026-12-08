import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { runVatStatusCheck } from "@/server/crm/vat-status-check";
import { createServiceClient } from "@/utils/supabase/service";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

function authorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET;
  // Without a configured secret the endpoint stays closed
  if (!secret || secret.length < 16) return false;
  const given = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/**
 * Checks the VAT status of suppliers on the VAT white list, a batch per call.
 * Called daily by the database scheduler (pg_cron + pg_net, see
 * docs/CRM_VAT_STATUS_CRON.md (repo root)) with `Authorization: Bearer $CRON_SECRET`.
 */
export async function POST(request: Request) {
  if (!authorized(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const result = await runVatStatusCheck(createServiceClient());
    return NextResponse.json(result);
  } catch (error) {
    console.error("[cron/crm-vat-status]", error);
    return NextResponse.json({ error: "Failed" }, { status: 500 });
  }
}
