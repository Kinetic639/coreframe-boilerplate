"use server";

import { createClient } from "@/utils/supabase/server";
import { loadDashboardContextV2 } from "@/server/loaders/v2/load-dashboard-context.v2";
import { checkPermission } from "@/lib/utils/permissions";
import { getAuthUser } from "@/server/auth/get-auth-user";
import { withServerSpan } from "@/server/observability/tracing";
import {
  PlanningCalendarFeedsService,
  type CalendarFeedStatus,
} from "@/server/services/planning-calendar-feeds.service";
import { PLANNING_READ, PLANNING_SETTINGS_MANAGE } from "@/lib/constants/permissions";
import { calendarFeedPath } from "@/lib/planning/calendar-feed-url";

type ActionResult<T> = { success: true; data: T } | { success: false; error: string };

async function getPlanningContext() {
  const context = await loadDashboardContextV2();
  if (!context?.app.activeOrgId) return null;
  const {
    data: { user },
  } = await getAuthUser();
  if (!user) return null;
  const snapshot = context.user.permissionSnapshot;
  if (!checkPermission(snapshot, PLANNING_READ)) return null;
  return {
    supabase: await createClient(),
    orgId: context.app.activeOrgId,
    userId: user.id,
    canManageSettings: checkPermission(snapshot, PLANNING_SETTINGS_MANAGE),
  };
}

export async function getCalendarFeedStatusAction(): Promise<ActionResult<CalendarFeedStatus>> {
  try {
    return await withServerSpan("planning.calendar_feed.status", {}, async () => {
      const ctx = await getPlanningContext();
      if (!ctx) return { success: false, error: "Unauthorized" };
      return PlanningCalendarFeedsService.getStatus(ctx.supabase, ctx.orgId, ctx.userId);
    });
  } catch {
    return { success: false, error: "Unexpected error" };
  }
}

/** Makes a new personal link (the old one stops working) and returns its path. */
export async function createCalendarFeedAction(): Promise<ActionResult<{ path: string }>> {
  try {
    return await withServerSpan("planning.calendar_feed.create", {}, async () => {
      const ctx = await getPlanningContext();
      if (!ctx) return { success: false, error: "Unauthorized" };
      const result = await PlanningCalendarFeedsService.create(ctx.supabase, ctx.orgId);
      if (!result.success) {
        return { success: false, error: "error" in result ? result.error : "Unexpected error" };
      }
      return { success: true, data: { path: calendarFeedPath(result.data) } };
    });
  } catch {
    return { success: false, error: "Unexpected error" };
  }
}

export async function revokeCalendarFeedAction(): Promise<ActionResult<void>> {
  try {
    return await withServerSpan("planning.calendar_feed.revoke", {}, async () => {
      const ctx = await getPlanningContext();
      if (!ctx) return { success: false, error: "Unauthorized" };
      return PlanningCalendarFeedsService.revoke(ctx.supabase, ctx.orgId);
    });
  } catch {
    return { success: false, error: "Unexpected error" };
  }
}

export async function setCalendarFeedsEnabledAction(input: {
  enabled: boolean;
}): Promise<ActionResult<boolean>> {
  try {
    return await withServerSpan("planning.calendar_feed.set_enabled", {}, async () => {
      const ctx = await getPlanningContext();
      if (!ctx) return { success: false, error: "Unauthorized" };
      if (!ctx.canManageSettings) return { success: false, error: "Insufficient permissions" };
      if (typeof input?.enabled !== "boolean") return { success: false, error: "Invalid input" };
      return PlanningCalendarFeedsService.setEnabled(ctx.supabase, ctx.orgId, input.enabled);
    });
  } catch {
    return { success: false, error: "Unexpected error" };
  }
}
