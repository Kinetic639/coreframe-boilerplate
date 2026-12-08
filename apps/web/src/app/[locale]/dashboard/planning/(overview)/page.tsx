import { cookies } from "next/headers";
import { dehydrate, HydrationBoundary, QueryClient } from "@tanstack/react-query";
import { redirect } from "@/i18n/navigation";
import { getLocale } from "next-intl/server";
import { loadDashboardContextV2 } from "@/server/loaders/v2/load-dashboard-context.v2";
import { checkPermission } from "@/lib/utils/permissions";
import {
  PLANNING_ABSENCES_MANAGE,
  PLANNING_BOARDS_DELETE,
  PLANNING_BOARDS_UPDATE,
  PLANNING_READ,
  PLANNING_TASKS_ASSIGN,
  PLANNING_TASKS_CREATE,
  PLANNING_TASKS_DELETE,
  PLANNING_TASKS_UPDATE,
  PLANNING_TEAM_READ,
} from "@/lib/constants/permissions";
import { createClient } from "@/utils/supabase/server";
import { OrgMembersService } from "@/server/services/organization.service";
import { PlanningSettingsService } from "@/server/services/planning-settings.service";
import { UserPreferencesService } from "@/server/services/user-preferences.service";
import { getTimeZoneSettings } from "@/server/time-zone";
import { getPlanningCalendarDataAction } from "@/app/actions/planning/calendar";
import { PlanningCalendarClient } from "../_components/planning-calendar-client";
import {
  CALENDAR_DATE_PARAM,
  CALENDAR_UI_COOKIE,
  CALENDAR_VIEW_PARAM,
  DEFAULT_UNSCHEDULED_LIMIT,
  parseCalendarUiPrefs,
  parseCalendarView,
  planningCalendarKeys,
  rangeForView,
  resolveInitialCalendarState,
  splitCalendarData,
  todayInTimeZone,
} from "../_lib/calendar-state";

interface PlanningOverviewPageProps {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}

function firstParam(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

export default async function PlanningOverviewPage({ searchParams }: PlanningOverviewPageProps) {
  const locale = await getLocale();
  const context = await loadDashboardContextV2();

  if (!context?.app.activeOrgId) {
    return redirect({ href: "/sign-in", locale });
  }

  if (!checkPermission(context.user.permissionSnapshot, PLANNING_READ)) {
    return redirect({
      href: {
        pathname: "/dashboard/access-denied",
        query: { reason: "planning_read_required" },
      },
      locale,
    });
  }

  const supabase = await createClient();
  const orgId = context.app.activeOrgId;
  const userId = context.user.user?.id ?? "";
  const snap = context.user.permissionSnapshot;

  // The view and days the calendar opens on: from the address, else what this
  // browser had open last (cookie), in the zone the browser draws days in.
  const [params, cookieStore] = await Promise.all([searchParams, cookies()]);
  const prefs = parseCalendarUiPrefs(cookieStore.get(CALENDAR_UI_COOKIE)?.value);
  const timeZone = prefs.timeZone ?? (await getTimeZoneSettings()).effective;
  const initial = resolveInitialCalendarState({
    view: firstParam(params?.[CALENDAR_VIEW_PARAM]),
    date: firstParam(params?.[CALENDAR_DATE_PARAM]),
    prefs,
    today: todayInTimeZone(timeZone),
  });
  const range = rangeForView(initial.view, initial.date);

  const [membersResult, settingsResult, preferences, calendarResult] = await Promise.all([
    OrgMembersService.listMembers(supabase, orgId),
    PlanningSettingsService.getSettings(supabase, orgId),
    UserPreferencesService.getOrCreatePreferences(supabase, userId),
    // One read fills both cache entries (visible days and the pool), so the
    // calendar shows at once and the client does not fetch them again.
    getPlanningCalendarDataAction({
      rangeStart: range.rangeStart,
      rangeEnd: range.rangeEnd,
      includeUnscheduled: true,
      includeScheduled: true,
      unscheduledLimit: DEFAULT_UNSCHEDULED_LIMIT,
      timeZone,
    }),
  ]);

  const queryClient = new QueryClient();
  if (calendarResult.success) {
    const split = splitCalendarData(calendarResult.data);
    queryClient.setQueryData(planningCalendarKeys.range(range, timeZone), split.events);
    queryClient.setQueryData(
      planningCalendarKeys.poolPage(DEFAULT_UNSCHEDULED_LIMIT, ""),
      split.pool
    );
  }

  const members = membersResult.success
    ? membersResult.data.map((m) => ({
        user_id: m.user_id,
        name: [m.user_first_name, m.user_last_name].filter(Boolean).join(" ") || null,
        email: m.user_email,
      }))
    : [];

  const calendarSettings = preferences.moduleSettings.calendar as
    | { visibleSources?: Record<string, boolean> }
    | undefined;

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <PlanningCalendarClient
        branches={context.app.accessibleBranches.map((branch) => ({
          id: branch.id,
          name: branch.name,
        }))}
        activeBranchId={context.app.activeBranchId}
        orgId={orgId}
        members={members}
        currentUserId={userId}
        canAssign={checkPermission(snap, PLANNING_TASKS_ASSIGN)}
        canUpdateTasks={
          checkPermission(snap, PLANNING_TASKS_UPDATE) ||
          checkPermission(snap, PLANNING_BOARDS_UPDATE)
        }
        canArchiveTasks={
          checkPermission(snap, PLANNING_TASKS_DELETE) ||
          checkPermission(snap, PLANNING_BOARDS_DELETE)
        }
        canMoveTasks={checkPermission(snap, PLANNING_BOARDS_UPDATE)}
        canCreateTasks={checkPermission(snap, PLANNING_TASKS_CREATE)}
        // No planning_settings row yet (new or reset organization) → default badges
        priorityConfigs={
          settingsResult.success ? (settingsResult.data?.priority_configs ?? null) : null
        }
        initialVisibleSources={calendarSettings?.visibleSources ?? {}}
        initialView={initial.view}
        initialDate={initial.date}
        initialPrefs={prefs}
        initialTimeZone={timeZone}
        canSeeTeam={checkPermission(snap, PLANNING_TEAM_READ)}
        canManageAbsences={checkPermission(snap, PLANNING_ABSENCES_MANAGE)}
        workingHours={
          settingsResult.success && settingsResult.data
            ? settingsResult.data.working_hours
            : undefined
        }
        initialViewChosen={
          Boolean(parseCalendarView(firstParam(params?.[CALENDAR_VIEW_PARAM]))) ||
          Boolean(prefs.viewRemembered)
        }
      />
    </HydrationBoundary>
  );
}
