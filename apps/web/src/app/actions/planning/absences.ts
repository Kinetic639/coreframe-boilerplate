"use server";

import { createClient } from "@/utils/supabase/server";
import { loadDashboardContextV2 } from "@/server/loaders/v2/load-dashboard-context.v2";
import { checkPermission } from "@/lib/utils/permissions";
import { getAuthUser } from "@/server/auth/get-auth-user";
import { withServerSpan } from "@/server/observability/tracing";
import { PlanningAbsencesService } from "@/server/services/planning-absences.service";
import { PLANNING_ABSENCES_MANAGE, PLANNING_READ } from "@/lib/constants/permissions";
import {
  absenceIdSchema,
  listAbsencesSchema,
  saveAbsenceSchema,
  type AbsenceIdInput,
  type ListAbsencesInput,
  type SaveAbsenceInput,
} from "@/lib/validations/planning-absences";
import type { PlanningAbsence } from "@/lib/types/planning-absences";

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
    userId: user.id,
    canManage: checkPermission(context.user.permissionSnapshot, PLANNING_ABSENCES_MANAGE),
  };
}

function firstZodError(error: unknown) {
  const issues = (error as { issues?: Array<{ message?: string }> })?.issues;
  return issues?.[0]?.message ?? "Invalid input";
}

/** Absences on the days, as far as the caller may see them. */
export async function listAbsencesAction(
  input: ListAbsencesInput
): Promise<ActionResult<PlanningAbsence[]>> {
  try {
    return await withServerSpan("planning.absences.list", {}, async () => {
      const ctx = await getPlanningContext();
      if (!ctx) return { success: false, error: "Unauthorized" };
      const parsed = listAbsencesSchema.safeParse(input);
      if (!parsed.success) return { success: false, error: firstZodError(parsed.error) };
      return PlanningAbsencesService.list(ctx.supabase, ctx.orgId, parsed.data);
    });
  } catch {
    return { success: false, error: "Unexpected error" };
  }
}

/** Adds or changes an absence: one's own as a request, anyone's with absences.manage. */
export async function saveAbsenceAction(
  input: SaveAbsenceInput
): Promise<ActionResult<PlanningAbsence>> {
  try {
    return await withServerSpan("planning.absences.save", {}, async () => {
      const ctx = await getPlanningContext();
      if (!ctx) return { success: false, error: "Unauthorized" };
      const parsed = saveAbsenceSchema.safeParse(input);
      if (!parsed.success) return { success: false, error: firstZodError(parsed.error) };
      if (parsed.data.userId !== ctx.userId && !ctx.canManage)
        return { success: false, error: "Insufficient permissions" };
      return PlanningAbsencesService.save(ctx.supabase, ctx.orgId, parsed.data);
    });
  } catch {
    return { success: false, error: "Unexpected error" };
  }
}

export async function approveAbsenceAction(
  input: AbsenceIdInput
): Promise<ActionResult<PlanningAbsence>> {
  try {
    return await withServerSpan("planning.absences.approve", {}, async () => {
      const ctx = await getPlanningContext();
      if (!ctx) return { success: false, error: "Unauthorized" };
      if (!ctx.canManage) return { success: false, error: "Insufficient permissions" };
      const parsed = absenceIdSchema.safeParse(input);
      if (!parsed.success) return { success: false, error: firstZodError(parsed.error) };
      return PlanningAbsencesService.approve(ctx.supabase, ctx.orgId, parsed.data.id);
    });
  } catch {
    return { success: false, error: "Unexpected error" };
  }
}

export async function deleteAbsenceAction(input: AbsenceIdInput): Promise<ActionResult<void>> {
  try {
    return await withServerSpan("planning.absences.delete", {}, async () => {
      const ctx = await getPlanningContext();
      if (!ctx) return { success: false, error: "Unauthorized" };
      const parsed = absenceIdSchema.safeParse(input);
      if (!parsed.success) return { success: false, error: firstZodError(parsed.error) };
      return PlanningAbsencesService.remove(ctx.supabase, ctx.orgId, parsed.data.id);
    });
  } catch {
    return { success: false, error: "Unexpected error" };
  }
}
