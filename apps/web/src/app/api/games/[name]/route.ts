import { NextRequest, NextResponse } from "next/server";
import { gameMoveRoutes } from "@/server/games/move-routes";
import { serveRead } from "@/server/reads/serve-read";

// Game moves over POST: see src/server/games/move-routes.ts.

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ name: string }> };

/** Writes only from this site's own pages, sent as JSON */
function sameSiteJson(request: NextRequest): boolean {
  if (!request.headers.get("content-type")?.startsWith("application/json")) return false;
  // Like the Server Actions check: the Origin's host must be the host asked
  const origin = request.headers.get("origin");
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  if (!origin || !host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

export async function POST(request: NextRequest, { params }: Context) {
  if (!sameSiteJson(request)) {
    return NextResponse.json(
      { success: false, error: "forbidden" },
      { status: 403, headers: { "Cache-Control": "private, no-store" } }
    );
  }
  return serveRead(gameMoveRoutes, (await params).name, request);
}
