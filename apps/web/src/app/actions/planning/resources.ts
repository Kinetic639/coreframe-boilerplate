"use server";

import { createClient } from "@/utils/supabase/server";
import { loadDashboardContextV2 } from "@/server/loaders/v2/load-dashboard-context.v2";
import { checkPermission } from "@/lib/utils/permissions";
import { getAuthUser } from "@/server/auth/get-auth-user";
import { withServerSpan } from "@/server/observability/tracing";
import { PlanningResourcesService } from "@/server/services/planning-resources.service";
import { PLANNING_READ, PLANNING_RESOURCES_MANAGE } from "@/lib/constants/permissions";
import {
  listResourcesSchema,
  resourceIdSchema,
  saveResourceSchema,
  setResourceActiveSchema,
  type ListResourcesInput,
  type ResourceIdInput,
  type SaveResourceInput,
  type SetResourceActiveInput,
} from "@/lib/validations/planning-resources";
import type { PlanningResource } from "@/lib/types/planning-resources";

type ActionResult<T> = { success: true; data: T } | { success: false; error: string };

async function getPlanningContext() {
  const context = await loadDashboardContextV2();
  if (!context?.app.activeOrgId) return null;
  const {
    data: { user },
  } = await getAuthUser();
  if (!user) return null;
  if (!checkPermission(context.user.permissionSnapshot, PLANNING_READ)) return null;
  return {
    supabase: await createClient(),
    orgId: context.app.activeOrgId,
    canManage: checkPermission(context.user.permissionSnapshot, PLANNING_RESOURCES_MANAGE),
  };
}

function firstZodError(error: unknown) {
  const issues = (error as { issues?: Array<{ message?: string }> })?.issues;
  return issues?.[0]?.message ?? "Invalid input";
}

/** Resources to book (active ones), or all of them for the settings page. */
export async function listResourcesAction(
  input?: ListResourcesInput
): Promise<ActionResult<PlanningResource[]>> {
  try {
    return await withServerSpan("planning.resources.list", {}, async () => {
      const ctx = await getPlanningContext();
      if (!ctx) return { success: false, error: "Unauthorized" };
      const parsed = listResourcesSchema.safeParse(input);
      if (!parsed.success) return { success: false, error: firstZodError(parsed.error) };
      return PlanningResourcesService.list(
        ctx.supabase,
        ctx.orgId,
        parsed.data.includeInactive && ctx.canManage
      );
    });
  } catch {
    return { success: false, error: "Unexpected error" };
  }
}

export async function saveResourceAction(
  input: SaveResourceInput
): Promise<ActionResult<PlanningResource>> {
  try {
    return await withServerSpan("planning.resources.save", {}, async () => {
      const ctx = await getPlanningContext();
      if (!ctx) return { success: false, error: "Unauthorized" };
      if (!ctx.canManage) return { success: false, error: "Insufficient permissions" };
      const parsed = saveResourceSchema.safeParse(input);
      if (!parsed.success) return { success: false, error: firstZodError(parsed.error) };
      return PlanningResourcesService.save(ctx.supabase, ctx.orgId, parsed.data);
    });
  } catch {
    return { success: false, error: "Unexpected error" };
  }
}

export async function setResourceActiveAction(
  input: SetResourceActiveInput
): Promise<ActionResult<PlanningResource>> {
  try {
    return await withServerSpan("planning.resources.set_active", {}, async () => {
      const ctx = await getPlanningContext();
      if (!ctx) return { success: false, error: "Unauthorized" };
      if (!ctx.canManage) return { success: false, error: "Insufficient permissions" };
      const parsed = setResourceActiveSchema.safeParse(input);
      if (!parsed.success) return { success: false, error: firstZodError(parsed.error) };
      return PlanningResourcesService.setActive(
        ctx.supabase,
        ctx.orgId,
        parsed.data.id,
        parsed.data.isActive
      );
    });
  } catch {
    return { success: false, error: "Unexpected error" };
  }
}

export async function deleteResourceAction(input: ResourceIdInput): Promise<ActionResult<void>> {
  try {
    return await withServerSpan("planning.resources.delete", {}, async () => {
      const ctx = await getPlanningContext();
      if (!ctx) return { success: false, error: "Unauthorized" };
      if (!ctx.canManage) return { success: false, error: "Insufficient permissions" };
      const parsed = resourceIdSchema.safeParse(input);
      if (!parsed.success) return { success: false, error: firstZodError(parsed.error) };
      return PlanningResourcesService.remove(ctx.supabase, ctx.orgId, parsed.data.id);
    });
  } catch {
    return { success: false, error: "Unexpected error" };
  }
}
