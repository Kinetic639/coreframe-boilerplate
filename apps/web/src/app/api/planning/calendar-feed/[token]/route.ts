import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { PlanningCalendarFeedsService } from "@/server/services/planning-calendar-feeds.service";
import { buildIcs, type CalendarFeedRow } from "@/lib/planning/ics";
import { parseCalendarFeedToken } from "@/lib/planning/calendar-feed-url";
import { getTranslations } from "next-intl/server";
import { ABSENCE_KINDS } from "@/lib/types/planning-absences";
import { getPathname } from "@/i18n/navigation";

// A personal, read-only calendar for Google, Outlook and Apple. Calendar
// servers read it without a session: the token in the address is checked by
// planning_calendar_feed (the only database function open without sign-in).

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ token: string }> };

async function feedLabels(locale: "pl" | "en") {
  const t = await getTranslations({
    locale,
    namespace: "modules.planning.calendar",
  });
  return {
    calendarName: t("feed.calendarName"),
    absence: Object.fromEntries(ABSENCE_KINDS.map((kind) => [kind, t(`absences.kinds.${kind}`)])),
    requested: t("absences.requested"),
  };
}

function itemUrl(origin: string, locale: "pl" | "en", row: CalendarFeedRow): string | null {
  if (row.kind === "absence") return null;
  const path = getPathname({
    href: { pathname: "/dashboard/planning/tasks/[taskId]", params: { taskId: row.id } },
    locale,
  });
  return `${origin}${path}`;
}

export async function GET(request: NextRequest, { params }: Context) {
  const token = parseCalendarFeedToken((await params).token);
  // An unknown, revoked or malformed link looks the same: not found.
  if (!token) return new NextResponse("Not found", { status: 404 });

  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { auth: { persistSession: false, autoRefreshToken: false } }
  );
  const result = await PlanningCalendarFeedsService.readFeed(supabase, token);
  if (!result.success) return new NextResponse("Unavailable", { status: 503 });

  const origin = request.nextUrl.origin;
  const locale = request.nextUrl.searchParams.get("lang") === "en" ? "en" : "pl";
  const body = buildIcs(result.data, {
    ...(await feedLabels(locale)),
    itemUrl: (row) => itemUrl(origin, locale, row),
  });
  return new NextResponse(body, {
    status: 200,
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": 'inline; filename="ambra-planowanie.ics"',
      "Cache-Control": "private, max-age=300",
      "X-Robots-Tag": "noindex",
      "Referrer-Policy": "no-referrer",
    },
  });
}
