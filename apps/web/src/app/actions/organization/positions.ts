"use server";

import { z } from "zod";
import { createClient } from "@/utils/supabase/server";
import { loadDashboardContextV2 } from "@/server/loaders/v2/load-dashboard-context.v2";
import { checkPermission } from "@/lib/utils/permissions";
import { entitlements, mapEntitlementError } from "@/server/guards/entitlements-guards";
import {
  OrgPositionsService,
  type CreatePositionInput,
} from "@/server/services/organization.service";
import { MODULE_ORGANIZATION_MANAGEMENT } from "@/lib/constants/modules";
import { withActivity } from "@/server/audit/record-activity";
import {
  MODULE_ORGANIZATION_MANAGEMENT_ACCESS,
  MEMBERS_READ,
  MEMBERS_MANAGE,
} from "@/lib/constants/permissions";

const createPositionSchema = z.object({
  name: z.string().min(1).max(100),
  description: z.string().max(300).nullable().optional(),
});

const updatePositionSchema = z.object({
  positionId: z.string().uuid(),
  name: z.string().min(1).max(100).optional(),
  description: z.string().max(300).nullable().optional(),
});

const positionIdSchema = z.object({ positionId: z.string().uuid() });

const assignPositionSchema = z.object({
  userId: z.string().uuid(),
  positionId: z.string().uuid(),
  branchId: z.string().uuid().nullable().optional(),
});

const removeAssignmentSchema = z.object({ assignmentId: z.string().uuid() });

type Client = Awaited<ReturnType<typeof createClient>>;

/** Name of a position, for the activity log (read before it changes). */
async function positionName(supabase: Client, positionId: string): Promise<string> {
  const { data } = await supabase
    .from("org_positions")
    .select("name")
    .eq("id", positionId)
    .maybeSingle();
  return (data as { name?: string } | null)?.name ?? "";
}

export async function listPositionsAction() {
  try {
    const supabase = await createClient();
    await entitlements.requireModuleAccess(MODULE_ORGANIZATION_MANAGEMENT);
    const context = await loadDashboardContextV2();
    if (!context?.app.activeOrgId) return { success: false, error: "No active organization" };
    if (!checkPermission(context.user.permissionSnapshot, MODULE_ORGANIZATION_MANAGEMENT_ACCESS))
      return { success: false, error: "Unauthorized" };

    const canRead = checkPermission(context.user.permissionSnapshot, MEMBERS_READ);
    if (!canRead) return { success: false, error: "Unauthorized" };

    return await OrgPositionsService.listPositions(supabase, context.app.activeOrgId);
  } catch (error) {
    const mapped = mapEntitlementError(error);
    if (mapped) return { success: false, error: mapped.message };
    return { success: false, error: "Unexpected error" };
  }
}

export async function listPositionAssignmentsAction() {
  try {
    const supabase = await createClient();
    await entitlements.requireModuleAccess(MODULE_ORGANIZATION_MANAGEMENT);
    const context = await loadDashboardContextV2();
    if (!context?.app.activeOrgId) return { success: false, error: "No active organization" };
    if (!checkPermission(context.user.permissionSnapshot, MODULE_ORGANIZATION_MANAGEMENT_ACCESS))
      return { success: false, error: "Unauthorized" };

    const canRead = checkPermission(context.user.permissionSnapshot, MEMBERS_READ);
    if (!canRead) return { success: false, error: "Unauthorized" };

    return await OrgPositionsService.listAssignmentsForOrg(supabase, context.app.activeOrgId);
  } catch (error) {
    const mapped = mapEntitlementError(error);
    if (mapped) return { success: false, error: mapped.message };
    return { success: false, error: "Unexpected error" };
  }
}

export async function createPositionAction(rawInput: unknown) {
  try {
    const supabase = await createClient();
    await entitlements.requireModuleAccess(MODULE_ORGANIZATION_MANAGEMENT);
    const context = await loadDashboardContextV2();
    if (!context?.app.activeOrgId || !context.user.user.id) {
      return { success: false, error: "No active organization" };
    }
    if (!checkPermission(context.user.permissionSnapshot, MODULE_ORGANIZATION_MANAGEMENT_ACCESS))
      return { success: false, error: "Unauthorized" };

    const canManage = checkPermission(context.user.permissionSnapshot, MEMBERS_MANAGE);
    if (!canManage) return { success: false, error: "Unauthorized" };

    const parsed = createPositionSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false, error: parsed.error.errors[0].message };

    const orgId = context.app.activeOrgId;
    const actorUserId = context.user.user.id;
    return await withActivity(
      OrgPositionsService.createPosition(
        supabase,
        orgId,
        actorUserId,
        parsed.data as CreatePositionInput
      ),
      ({ data }) => ({
        actionKey: "org.position.created",
        actorUserId,
        organizationId: orgId,
        entityType: "org_position",
        entityId: data.id,
        metadata: { name: data.name },
      })
    );
  } catch (error) {
    const mapped = mapEntitlementError(error);
    if (mapped) return { success: false, error: mapped.message };
    return { success: false, error: "Unexpected error" };
  }
}

export async function updatePositionAction(rawInput: unknown) {
  try {
    const supabase = await createClient();
    await entitlements.requireModuleAccess(MODULE_ORGANIZATION_MANAGEMENT);
    const context = await loadDashboardContextV2();
    if (!context?.app.activeOrgId) return { success: false, error: "No active organization" };
    if (!checkPermission(context.user.permissionSnapshot, MODULE_ORGANIZATION_MANAGEMENT_ACCESS))
      return { success: false, error: "Unauthorized" };

    const canManage = checkPermission(context.user.permissionSnapshot, MEMBERS_MANAGE);
    if (!canManage) return { success: false, error: "Unauthorized" };

    const parsed = updatePositionSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false, error: parsed.error.errors[0].message };

    const { positionId, ...updateInput } = parsed.data;
    const orgId = context.app.activeOrgId;
    const result = await OrgPositionsService.updatePosition(
      supabase,
      positionId,
      orgId,
      updateInput
    );
    const name =
      updateInput.name ?? (result.success ? await positionName(supabase, positionId) : "");
    return await withActivity(result, () => ({
      actionKey: "org.position.updated",
      actorUserId: context.user.user.id,
      organizationId: orgId,
      entityType: "org_position",
      entityId: positionId,
      metadata: {
        name,
        updated_fields: Object.keys(updateInput).filter(
          (k) => updateInput[k as keyof typeof updateInput] !== undefined
        ),
      },
    }));
  } catch (error) {
    const mapped = mapEntitlementError(error);
    if (mapped) return { success: false, error: mapped.message };
    return { success: false, error: "Unexpected error" };
  }
}

export async function deletePositionAction(rawInput: unknown) {
  try {
    const supabase = await createClient();
    await entitlements.requireModuleAccess(MODULE_ORGANIZATION_MANAGEMENT);
    const context = await loadDashboardContextV2();
    if (!context?.app.activeOrgId) return { success: false, error: "No active organization" };
    if (!checkPermission(context.user.permissionSnapshot, MODULE_ORGANIZATION_MANAGEMENT_ACCESS))
      return { success: false, error: "Unauthorized" };

    const canManage = checkPermission(context.user.permissionSnapshot, MEMBERS_MANAGE);
    if (!canManage) return { success: false, error: "Unauthorized" };

    const parsed = positionIdSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false, error: parsed.error.errors[0].message };

    const orgId = context.app.activeOrgId;
    const { positionId } = parsed.data;
    const name = await positionName(supabase, positionId);
    return await withActivity(
      OrgPositionsService.deletePosition(supabase, positionId, orgId),
      () => ({
        actionKey: "org.position.deleted",
        actorUserId: context.user.user.id,
        organizationId: orgId,
        entityType: "org_position",
        entityId: positionId,
        metadata: { name },
      })
    );
  } catch (error) {
    const mapped = mapEntitlementError(error);
    if (mapped) return { success: false, error: mapped.message };
    return { success: false, error: "Unexpected error" };
  }
}

export async function assignPositionAction(rawInput: unknown) {
  try {
    const supabase = await createClient();
    await entitlements.requireModuleAccess(MODULE_ORGANIZATION_MANAGEMENT);
    const context = await loadDashboardContextV2();
    if (!context?.app.activeOrgId || !context.user.user.id) {
      return { success: false, error: "No active organization" };
    }
    if (!checkPermission(context.user.permissionSnapshot, MODULE_ORGANIZATION_MANAGEMENT_ACCESS))
      return { success: false, error: "Unauthorized" };

    const canManage = checkPermission(context.user.permissionSnapshot, MEMBERS_MANAGE);
    if (!canManage) return { success: false, error: "Unauthorized" };

    const parsed = assignPositionSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false, error: parsed.error.errors[0].message };

    const orgId = context.app.activeOrgId;
    const actorUserId = context.user.user.id;
    const { userId, positionId, branchId } = parsed.data;
    return await withActivity(
      OrgPositionsService.assignPosition(
        supabase,
        orgId,
        userId,
        positionId,
        actorUserId,
        branchId
      ),
      async () => ({
        actionKey: "org.position.assigned",
        actorUserId,
        organizationId: orgId,
        branchId: branchId ?? null,
        entityType: "org_position",
        entityId: positionId,
        targetType: "user",
        targetId: userId,
        metadata: { name: await positionName(supabase, positionId), branch_id: branchId ?? null },
      })
    );
  } catch (error) {
    const mapped = mapEntitlementError(error);
    if (mapped) return { success: false, error: mapped.message };
    return { success: false, error: "Unexpected error" };
  }
}

export async function removePositionAssignmentAction(rawInput: unknown) {
  try {
    const supabase = await createClient();
    await entitlements.requireModuleAccess(MODULE_ORGANIZATION_MANAGEMENT);
    const context = await loadDashboardContextV2();
    if (!context?.app.activeOrgId) return { success: false, error: "No active organization" };
    if (!checkPermission(context.user.permissionSnapshot, MODULE_ORGANIZATION_MANAGEMENT_ACCESS))
      return { success: false, error: "Unauthorized" };

    const canManage = checkPermission(context.user.permissionSnapshot, MEMBERS_MANAGE);
    if (!canManage) return { success: false, error: "Unauthorized" };

    const parsed = removeAssignmentSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false, error: parsed.error.errors[0].message };

    const orgId = context.app.activeOrgId;
    const { assignmentId } = parsed.data;
    const { data: assignment } = await supabase
      .from("org_position_assignments")
      .select("user_id, position_id, branch_id, org_positions(name)")
      .eq("id", assignmentId)
      .maybeSingle();
    const found = assignment as {
      user_id: string;
      position_id: string;
      branch_id: string | null;
      org_positions: { name: string } | { name: string }[] | null;
    } | null;
    const position = Array.isArray(found?.org_positions)
      ? found?.org_positions[0]
      : found?.org_positions;
    return await withActivity(
      OrgPositionsService.removeAssignment(supabase, assignmentId, orgId),
      () =>
        found
          ? {
              actionKey: "org.position.unassigned",
              actorUserId: context.user.user.id,
              organizationId: orgId,
              branchId: found.branch_id,
              entityType: "org_position",
              entityId: found.position_id,
              targetType: "user",
              targetId: found.user_id,
              metadata: { name: position?.name ?? "" },
            }
          : null
    );
  } catch (error) {
    const mapped = mapEntitlementError(error);
    if (mapped) return { success: false, error: mapped.message };
    return { success: false, error: "Unexpected error" };
  }
}
