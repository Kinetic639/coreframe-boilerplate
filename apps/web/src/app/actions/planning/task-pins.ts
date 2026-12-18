"use server";

import { z } from "zod";
import { createClient } from "@/utils/supabase/server";
import { loadDashboardContextV2 } from "@/server/loaders/v2/load-dashboard-context.v2";
import { getAuthUser } from "@/server/auth/get-auth-user";
import { checkPermission } from "@/lib/utils/permissions";
import { PLANNING_TASKS_READ } from "@/lib/constants/permissions";
import { PlanningTaskPinsService } from "@/server/services/planning-task-pins.service";

type ActionResult<T> = { success: true; data: T } | { success: false; error: string };

const setPinSchema = z.object({ taskId: z.string().uuid(), pinned: z.boolean() });

async function context() {
  const supabase = await createClient();
  const dashboard = await loadDashboardContextV2();
  const orgId = dashboard?.app.activeOrgId;
  if (!dashboard || !orgId) return null;
  const {
    data: { user },
  } = await getAuthUser();
  if (!user) return null;
  if (!checkPermission(dashboard.user.permissionSnapshot, PLANNING_TASKS_READ)) return null;
  return { supabase, orgId, userId: user.id };
}

/** The ids of the tasks the person pinned on Start. */
export async function listTaskStartPinsAction(): Promise<ActionResult<string[]>> {
  const ctx = await context();
  if (!ctx) return { success: false, error: "Unauthorized" };
  return PlanningTaskPinsService.listIds(ctx.supabase, ctx.orgId, ctx.userId);
}

/** Pins a task on the person's Start page, or takes it off. */
export async function setTaskStartPinAction(
  rawInput: unknown
): Promise<ActionResult<{ taskId: string; pinned: boolean }>> {
  const parsed = setPinSchema.safeParse(rawInput);
  if (!parsed.success) return { success: false, error: "Invalid input" };
  const ctx = await context();
  if (!ctx) return { success: false, error: "Unauthorized" };
  return PlanningTaskPinsService.set(
    ctx.supabase,
    ctx.orgId,
    ctx.userId,
    parsed.data.taskId,
    parsed.data.pinned
  );
}
