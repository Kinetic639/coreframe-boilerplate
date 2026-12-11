"use server";

import { z } from "zod";
import { createClient } from "@/utils/supabase/server";
import { loadDashboardContextV2 } from "@/server/loaders/v2/load-dashboard-context.v2";
import { checkPermission } from "@/lib/utils/permissions";
import { entitlements, mapEntitlementError } from "@/server/guards/entitlements-guards";
import { OrgRolesService } from "@/server/services/organization.service";
import { eventService } from "@/server/services/event.service";
import { localizeRoleResult } from "@/server/permissions/localize-role-error";
import { MODULE_ORGANIZATION_MANAGEMENT } from "@/lib/constants/modules";
import {
  MODULE_ORGANIZATION_MANAGEMENT_ACCESS,
  MEMBERS_READ,
  MEMBERS_MANAGE,
  BRANCH_ROLES_MANAGE,
} from "@/lib/constants/permissions";

type Fail = { success: false; error: string };

/** Shared gate: organization management open, the caller in an organization. */
async function gate() {
  await entitlements.requireModuleAccess(MODULE_ORGANIZATION_MANAGEMENT);
  const context = await loadDashboardContextV2();
  if (!context?.app.activeOrgId)
    return { fail: { success: false, error: "No active organization" } as Fail };
  if (!checkPermission(context.user.permissionSnapshot, MODULE_ORGANIZATION_MANAGEMENT_ACCESS))
    return { fail: { success: false, error: "Unauthorized" } as Fail };
  return { context, orgId: context.app.activeOrgId as string };
}

function caught(error: unknown): Fail {
  const mapped = mapEntitlementError(error);
  if (mapped) return { success: false, error: mapped.message };
  return { success: false, error: "Unexpected error" };
}

/** The roles the caller may give, in the organization or in one branch. */
export async function listGrantableRolesAction(rawBranchId?: unknown) {
  try {
    const g = await gate();
    if ("fail" in g) return g.fail;
    const branchId = z.string().uuid().nullable().optional().safeParse(rawBranchId);
    if (!branchId.success) return { success: false, error: "Invalid branch" };
    const snapshot = g.context.user.permissionSnapshot;
    if (
      !checkPermission(snapshot, MEMBERS_MANAGE) &&
      !checkPermission(snapshot, BRANCH_ROLES_MANAGE) &&
      !checkPermission(snapshot, "invites.create")
    ) {
      return { success: true, data: [] as string[] };
    }
    const supabase = await createClient();
    return await OrgRolesService.grantableRoleIds(supabase, g.orgId, branchId.data ?? null);
  } catch (error) {
    return caught(error);
  }
}

/** Seats taken against the plan's user limit. */
export async function getSeatStatusAction() {
  try {
    const g = await gate();
    if ("fail" in g) return g.fail;
    const supabase = await createClient();
    return await OrgRolesService.seatStatus(supabase, g.orgId);
  } catch (error) {
    return caught(error);
  }
}

/** What a person may do, from their compiled permissions. */
export async function getMemberEffectiveAccessAction(rawUserId: unknown) {
  try {
    const g = await gate();
    if ("fail" in g) return g.fail;
    const userId = z.string().uuid().safeParse(rawUserId);
    if (!userId.success) return { success: false, error: "Invalid user" };
    const own = userId.data === g.context.user.user?.id;
    if (!own && !checkPermission(g.context.user.permissionSnapshot, MEMBERS_READ))
      return { success: false, error: "Unauthorized" };
    const supabase = await createClient();
    return await OrgRolesService.getEffectivePermissions(supabase, g.orgId, userId.data);
  } catch (error) {
    return caught(error);
  }
}

const changeOrgRoleSchema = z.object({
  userId: z.string().uuid(),
  roleId: z.string().uuid(),
});

/**
 * One role for a person in the whole organization (the role column on the
 * members list): give the new role, then take back their other organization
 * roles. The owner role is never changed here; branch roles stay.
 */
export async function changeMemberOrgRoleAction(rawInput: unknown) {
  try {
    const g = await gate();
    if ("fail" in g) return g.fail;
    if (!checkPermission(g.context.user.permissionSnapshot, MEMBERS_MANAGE))
      return { success: false, error: "Unauthorized" };
    const parsed = changeOrgRoleSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false, error: parsed.error.errors[0].message };
    const { userId, roleId } = parsed.data;
    const supabase = await createClient();

    const access = await OrgRolesService.getMemberAccess(supabase, g.orgId, userId);
    if (!access.success) return access;
    const current = access.data.assignments.filter((a) => a.scope === "org");
    if (current.some((a) => a.role_is_basic && a.role_name === "org_owner")) {
      return await localizeRoleResult({
        success: false,
        error: "OWNER_ONLY: use the ownership transfer to change the owner",
      });
    }

    const assigned = await OrgRolesService.assignRoleToUser(
      supabase,
      userId,
      roleId,
      g.orgId,
      "org"
    );
    if (!assigned.success) return await localizeRoleResult(assigned);

    for (const a of current) {
      if (a.role_id === roleId) continue;
      const removed = await OrgRolesService.removeRoleFromUser(
        supabase,
        userId,
        a.role_id,
        g.orgId,
        "org"
      );
      if (!removed.success) return await localizeRoleResult(removed);
    }

    const emitted = await eventService.emit({
      actionKey: "org.member.role_assigned",
      actorType: "user",
      actorUserId: g.context.user.user?.id ?? null,
      organizationId: g.orgId,
      entityType: "role",
      entityId: roleId,
      targetType: "user",
      targetId: userId,
      metadata: { target_user_id: userId, scope: "org", replaced: current.map((a) => a.role_name) },
      eventTier: "enhanced",
    });
    if (!emitted.success) {
      console.error("[changeMemberOrgRoleAction] Failed to emit org.member.role_assigned", {
        error: (emitted as Fail).error,
      });
    }

    return { success: true, data: undefined };
  } catch (error) {
    return caught(error);
  }
}

const transferSchema = z.object({
  userId: z.string().uuid(),
  confirmName: z.string().min(1).max(300),
});

/** The owner hands the organization to another member and stays as Administrator. */
export async function transferOwnershipAction(rawInput: unknown) {
  try {
    const g = await gate();
    if ("fail" in g) return g.fail;
    const parsed = transferSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false, error: parsed.error.errors[0].message };
    const supabase = await createClient();
    const result = await OrgRolesService.transferOwnership(
      supabase,
      g.orgId,
      parsed.data.userId,
      parsed.data.confirmName
    );
    if (result.success) {
      const emitted = await eventService.emit({
        actionKey: "org.member.role_assigned",
        actorType: "user",
        actorUserId: g.context.user.user?.id ?? null,
        organizationId: g.orgId,
        entityType: "organization",
        entityId: g.orgId,
        targetType: "user",
        targetId: parsed.data.userId,
        metadata: { target_user_id: parsed.data.userId, role_name: "org_owner", transfer: true },
        eventTier: "enhanced",
      });
      if (!emitted.success) {
        console.error("[transferOwnershipAction] Failed to emit event", {
          error: (emitted as Fail).error,
        });
      }
    }
    return await localizeRoleResult(result);
  } catch (error) {
    return caught(error);
  }
}
