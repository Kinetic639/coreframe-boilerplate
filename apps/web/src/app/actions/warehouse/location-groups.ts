"use server";

import { createClient } from "@/utils/supabase/server";
import { loadDashboardContextV2 } from "@/server/loaders/v2/load-dashboard-context.v2";
import { checkPermission } from "@/lib/utils/permissions";
import { entitlements, mapEntitlementError } from "@/server/guards/entitlements-guards";
import { WarehouseLocationGroupsService } from "@/server/services/warehouse-location-groups.service";
import { MODULE_WAREHOUSE } from "@/lib/constants/modules";
import {
  MODULE_WAREHOUSE_ACCESS,
  WAREHOUSE_READ,
  WAREHOUSE_LOCATIONS_READ,
  WAREHOUSE_LOCATIONS_MANAGE,
} from "@/lib/constants/permissions";
import {
  createLocationGroupSchema,
  updateLocationGroupSchema,
  deleteLocationGroupSchema,
  reorderGroupsSchema,
} from "./schemas";
import { withActivity } from "@/server/audit/record-activity";

// ─── Shared auth helper ───────────────────────────────────────────────────────

async function requireWarehouseContext() {
  await entitlements.requireModuleAccess(MODULE_WAREHOUSE);
  const context = await loadDashboardContextV2();
  if (!context?.app.activeOrgId) {
    return { success: false as const, error: "No active organization" };
  }
  if (!checkPermission(context.user.permissionSnapshot, MODULE_WAREHOUSE_ACCESS)) {
    return { success: false as const, error: "Unauthorized" };
  }
  if (!checkPermission(context.user.permissionSnapshot, WAREHOUSE_READ)) {
    return { success: false as const, error: "Unauthorized" };
  }
  return { success: true as const, context };
}

// ─── Actions ──────────────────────────────────────────────────────────────────

export async function listLocationGroupsAction() {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;

    if (!checkPermission(auth.context.user.permissionSnapshot, WAREHOUSE_LOCATIONS_READ)) {
      return { success: false, error: "Unauthorized" };
    }

    if (!auth.context.app.activeBranchId) {
      return { success: false, error: "No active branch" };
    }

    const supabase = await createClient("locations.groups.list-location-groups");
    return WarehouseLocationGroupsService.listByBranch(
      supabase,
      auth.context.app.activeOrgId,
      auth.context.app.activeBranchId
    );
  } catch (error) {
    const mapped = mapEntitlementError(error);
    if (mapped) return { success: false, error: mapped.message };
    return { success: false, error: "Unexpected error" };
  }
}

export async function createLocationGroupAction(rawInput: unknown) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;

    if (!checkPermission(auth.context.user.permissionSnapshot, WAREHOUSE_LOCATIONS_MANAGE)) {
      return { success: false, error: "Unauthorized" };
    }

    const parsed = createLocationGroupSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false, error: parsed.error.errors[0].message };

    if (!auth.context.app.activeBranchId) {
      return { success: false, error: "No active branch" };
    }

    const userId = auth.context.user.user?.id;
    if (!userId) return { success: false, error: "User identity unavailable" };

    const supabase = await createClient("locations.groups.create-location-group");
    const { name, description, color, sort_order, parent_location_id } = parsed.data;
    const orgId = auth.context.app.activeOrgId;
    const branchId = auth.context.app.activeBranchId;
    return withActivity(
      WarehouseLocationGroupsService.create(
        supabase,
        orgId,
        branchId,
        { name: name!, description, color, sort_order, parent_location_id },
        userId
      ),
      ({ data }) => ({
        actionKey: "warehouse.location_group.created",
        actorUserId: userId,
        organizationId: orgId,
        branchId,
        entityType: "warehouse_location_group",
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

export async function updateLocationGroupAction(rawInput: unknown) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;

    if (!checkPermission(auth.context.user.permissionSnapshot, WAREHOUSE_LOCATIONS_MANAGE)) {
      return { success: false, error: "Unauthorized" };
    }

    if (!auth.context.app.activeBranchId) {
      return { success: false, error: "No active branch" };
    }

    const parsed = updateLocationGroupSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false, error: parsed.error.errors[0].message };

    const { id, ...updateInput } = parsed.data;

    const supabase = await createClient("locations.groups.update-location-group");

    // Verify the group belongs to the active branch before mutating
    const fetchResult = await WarehouseLocationGroupsService.getById(
      supabase,
      auth.context.app.activeOrgId,
      id
    );
    if (!fetchResult.success) return fetchResult;
    if (!fetchResult.data) return { success: false, error: "Group not found" };
    if (fetchResult.data.branch_id !== auth.context.app.activeBranchId) {
      return { success: false, error: "Group does not belong to the active branch" };
    }

    const orgId = auth.context.app.activeOrgId;
    return withActivity(
      WarehouseLocationGroupsService.update(supabase, orgId, id, updateInput),
      ({ data }) => ({
        actionKey: "warehouse.location_group.updated",
        actorUserId: auth.context.user.user?.id ?? null,
        organizationId: orgId,
        branchId: auth.context.app.activeBranchId,
        entityType: "warehouse_location_group",
        entityId: id,
        metadata: { name: data.name },
      })
    );
  } catch (error) {
    const mapped = mapEntitlementError(error);
    if (mapped) return { success: false, error: mapped.message };
    return { success: false, error: "Unexpected error" };
  }
}

export async function reorderGroupsAction(rawInput: unknown) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;

    if (!checkPermission(auth.context.user.permissionSnapshot, WAREHOUSE_LOCATIONS_MANAGE)) {
      return { success: false, error: "Unauthorized" };
    }

    const parsed = reorderGroupsSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false, error: parsed.error.errors[0].message };

    if (!auth.context.app.activeBranchId) {
      return { success: false, error: "No active branch" };
    }

    const supabase = await createClient("locations.groups.reorder-groups");
    const branchId = auth.context.app.activeBranchId;
    return withActivity(
      WarehouseLocationGroupsService.reorderBatch(
        supabase,
        auth.context.app.activeOrgId,
        branchId,
        parsed.data.items as { id: string; sort_order: number }[]
      ),
      () => ({
        actionKey: "warehouse.locations.reordered",
        actorUserId: auth.context.user.user?.id ?? null,
        organizationId: auth.context.app.activeOrgId,
        branchId,
        entityType: "branch",
        entityId: branchId,
        metadata: { kind: "groups", count: parsed.data.items.length },
      })
    );
  } catch (error) {
    const mapped = mapEntitlementError(error);
    if (mapped) return { success: false, error: mapped.message };
    return { success: false, error: "Unexpected error" };
  }
}

export async function deleteLocationGroupAction(rawInput: unknown) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;

    if (!checkPermission(auth.context.user.permissionSnapshot, WAREHOUSE_LOCATIONS_MANAGE)) {
      return { success: false, error: "Unauthorized" };
    }

    if (!auth.context.app.activeBranchId) {
      return { success: false, error: "No active branch" };
    }

    const parsed = deleteLocationGroupSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false, error: parsed.error.errors[0].message };

    const supabase = await createClient("locations.groups.delete-location-group");

    // Verify branch ownership before deleting
    const fetchResult = await WarehouseLocationGroupsService.getById(
      supabase,
      auth.context.app.activeOrgId,
      parsed.data.id
    );
    if (!fetchResult.success) return fetchResult;
    if (!fetchResult.data) return { success: false, error: "Group not found" };
    if (fetchResult.data.branch_id !== auth.context.app.activeBranchId) {
      return { success: false, error: "Group does not belong to the active branch" };
    }

    const deleted = fetchResult.data;
    return withActivity(
      WarehouseLocationGroupsService.softDelete(
        supabase,
        auth.context.app.activeOrgId,
        parsed.data.id
      ),
      () => ({
        actionKey: "warehouse.location_group.deleted",
        actorUserId: auth.context.user.user?.id ?? null,
        organizationId: auth.context.app.activeOrgId,
        branchId: auth.context.app.activeBranchId,
        entityType: "warehouse_location_group",
        entityId: deleted.id,
        metadata: { name: deleted.name },
      })
    );
  } catch (error) {
    const mapped = mapEntitlementError(error);
    if (mapped) return { success: false, error: mapped.message };
    return { success: false, error: "Unexpected error" };
  }
}
