"use server";

import { createClient } from "@/utils/supabase/server";
import { loadDashboardContextV2 } from "@/server/loaders/v2/load-dashboard-context.v2";
import { checkPermission } from "@/lib/utils/permissions";
import { getAuthUser } from "@/server/auth/get-auth-user";
import { withServerSpan } from "@/server/observability/tracing";
import { OrgMembersService } from "@/server/services/organization.service";
import { PlanningSettingsService } from "@/server/services/planning-settings.service";
import { PLANNING_TASKS_ASSIGN, PLANNING_TASKS_CREATE } from "@/lib/constants/permissions";
import type { PlanningPriorityBadgeConfig } from "@/components/planning/planning-task-priority-badge";

type ActionResult<T> = { success: true; data: T } | { success: false; error: string };

export interface TaskCreateContext {
  members: { user_id: string; name: string | null; email: string | null }[];
  priorityConfigs: Record<string, PlanningPriorityBadgeConfig> | null;
  canAssign: boolean;
}

/**
 * What the task form needs where the page has not loaded it (the header's
 * "+" menu): the people a task can go to and the priority labels.
 */
export async function getTaskCreateContextAction(): Promise<ActionResult<TaskCreateContext>> {
  try {
    return await withServerSpan("planning.tasks.createContext", {}, async () => {
      const context = await loadDashboardContextV2();
      const orgId = context?.app.activeOrgId;
      if (!context || !orgId) return { success: false, error: "Unauthorized" };
      const {
        data: { user },
      } = await getAuthUser();
      if (!user) return { success: false, error: "Unauthorized" };
      const snap = context.user.permissionSnapshot;
      if (!checkPermission(snap, PLANNING_TASKS_CREATE)) {
        return { success: false, error: "Unauthorized" };
      }

      const supabase = await createClient();
      const [membersResult, settingsResult] = await Promise.all([
        OrgMembersService.listMembers(supabase, orgId),
        PlanningSettingsService.getSettings(supabase, orgId),
      ]);
      return {
        success: true,
        data: {
          members: membersResult.success
            ? membersResult.data.map((m) => ({
                user_id: m.user_id,
                name: [m.user_first_name, m.user_last_name].filter(Boolean).join(" ") || null,
                email: m.user_email,
              }))
            : [],
          priorityConfigs: settingsResult.success
            ? ((settingsResult.data?.priority_configs as Record<
                string,
                PlanningPriorityBadgeConfig
              > | null) ?? null)
            : null,
          canAssign: checkPermission(snap, PLANNING_TASKS_ASSIGN),
        },
      };
    });
  } catch {
    return { success: false, error: "Failed to load" };
  }
}
