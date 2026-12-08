"use server";

import { createClient } from "@/utils/supabase/server";
import { loadDashboardContextV2 } from "@/server/loaders/v2/load-dashboard-context.v2";
import { checkPermission } from "@/lib/utils/permissions";
import { getAuthUser } from "@/server/auth/get-auth-user";
import { withServerSpan } from "@/server/observability/tracing";
import { PlanningSettingsService } from "@/server/services/planning-settings.service";
import { PLANNING_READ, PLANNING_SETTINGS_MANAGE } from "@/lib/constants/permissions";
import {
  workingHoursSchema,
  type WorkingHoursInput,
} from "@/lib/validations/planning-working-hours";
import type { PlanningWorkingHours } from "@/lib/planning/working-hours";

type ActionResult<T> = { success: true; data: T } | { success: false; error: string };

/** Sets the organization's working days and hours (planning settings managers). */
export async function saveWorkingHoursAction(
  input: WorkingHoursInput
): Promise<ActionResult<PlanningWorkingHours>> {
  try {
    return await withServerSpan("planning.working_hours.save", {}, async () => {
      const context = await loadDashboardContextV2();
      if (!context?.app.activeOrgId) return { success: false, error: "Unauthorized" };
      const {
        data: { user },
      } = await getAuthUser();
      if (!user) return { success: false, error: "Unauthorized" };
      const snapshot = context.user.permissionSnapshot;
      if (
        !checkPermission(snapshot, PLANNING_READ) ||
        !checkPermission(snapshot, PLANNING_SETTINGS_MANAGE)
      )
        return { success: false, error: "Insufficient permissions" };
      const parsed = workingHoursSchema.safeParse(input);
      if (!parsed.success)
        return { success: false, error: parsed.error.issues[0]?.message ?? "Invalid input" };
      return PlanningSettingsService.saveWorkingHours(
        await createClient(),
        context.app.activeOrgId,
        parsed.data as PlanningWorkingHours
      );
    });
  } catch {
    return { success: false, error: "Unexpected error" };
  }
}
