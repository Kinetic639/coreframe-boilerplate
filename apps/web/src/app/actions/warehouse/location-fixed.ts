"use server";

import { z } from "zod";
import { createClient } from "@/utils/supabase/server";
import { loadDashboardContextV2 } from "@/server/loaders/v2/load-dashboard-context.v2";
import { checkPermission } from "@/lib/utils/permissions";
import { WAREHOUSE_LOCATIONS_MANAGE, WAREHOUSE_LOCATIONS_READ } from "@/lib/constants/permissions";
import { WarehouseLocationsService } from "@/server/services/warehouse-locations.service";
import {
  LocationFixedAssignmentsService,
  type FixedAssignment,
} from "@/server/services/location-fixed-assignments.service";
import { entitlements } from "@/server/guards/entitlements-guards";
import { MODULE_WAREHOUSE } from "@/lib/constants/modules";
import { recordActivity } from "@/server/audit/record-activity";

async function requireBranchContext(permission: string) {
  // The plan must include the warehouse module, as for every other location action.
  try {
    await entitlements.requireModuleAccess(MODULE_WAREHOUSE);
  } catch {
    return null;
  }
  const context = await loadDashboardContextV2();
  const orgId = context?.app.activeOrgId ?? null;
  const branchId = context?.app.activeBranchId ?? null;
  const userId = context?.user.user?.id ?? null;
  if (!context || !orgId || !branchId || !userId) return null;
  if (!checkPermission(context.user.permissionSnapshot, permission)) return null;
  return { orgId, branchId, userId };
}

/** The location must exist in the active branch. */
async function locationInBranch(
  supabase: Awaited<ReturnType<typeof createClient>>,
  orgId: string,
  branchId: string,
  locationId: string
) {
  const result = await WarehouseLocationsService.getById(supabase, orgId, locationId);
  return result.success && result.data?.branch_id === branchId ? result.data : null;
}

function fixedActivity(
  auth: { orgId: string; branchId: string; userId: string },
  actionKey: string,
  location: { id: string; name: string },
  count: number
): void {
  recordActivity({
    actionKey,
    actorUserId: auth.userId,
    organizationId: auth.orgId,
    branchId: auth.branchId,
    entityType: "warehouse_location",
    entityId: location.id,
    metadata: { location_id: location.id, location_name: location.name, count },
  });
}

type FixedListResult =
  | { success: true; data: FixedAssignment[] }
  | { success: false; error: string };

/**
 * After a change, the location's assignments as they now are, read with the
 * same client, so the panel needs no second request to show them.
 */
async function afterChange(
  change: { success: boolean; error?: string },
  supabase: Awaited<ReturnType<typeof createClient>>,
  orgId: string,
  branchId: string,
  locationId: string
): Promise<FixedListResult> {
  if (!change.success) return { success: false, error: change.error ?? "unexpected" };
  return LocationFixedAssignmentsService.listForLocation(supabase, orgId, branchId, locationId);
}

export async function listFixedAssignmentsAction(rawInput: unknown) {
  try {
    const auth = await requireBranchContext(WAREHOUSE_LOCATIONS_READ);
    if (!auth) return { success: false as const, error: "unauthorized" };
    const parsed = z.object({ locationId: z.string().uuid() }).safeParse(rawInput);
    if (!parsed.success) return { success: false as const, error: "invalid_input" };
    const supabase = await createClient("locations.fixed.list");
    return LocationFixedAssignmentsService.listForLocation(
      supabase,
      auth.orgId,
      auth.branchId,
      parsed.data.locationId
    );
  } catch {
    return { success: false as const, error: "unexpected" };
  }
}

export async function assignFixedProductsAction(rawInput: unknown) {
  try {
    const auth = await requireBranchContext(WAREHOUSE_LOCATIONS_MANAGE);
    if (!auth) return { success: false as const, error: "unauthorized" };
    const parsed = z
      .object({
        locationId: z.string().uuid(),
        productIds: z.array(z.string().uuid()).min(1).max(200),
      })
      .safeParse(rawInput);
    if (!parsed.success) return { success: false as const, error: "invalid_input" };
    const supabase = await createClient("locations.fixed.assign-products");
    const location = await locationInBranch(
      supabase,
      auth.orgId,
      auth.branchId,
      parsed.data.locationId
    );
    if (!location) return { success: false as const, error: "location_not_found" };
    if (location.purpose !== "fixed") return { success: false as const, error: "not_fixed" };
    const change = await LocationFixedAssignmentsService.assignProducts(
      supabase,
      auth.orgId,
      auth.branchId,
      parsed.data.locationId,
      parsed.data.productIds,
      auth.userId
    );
    if (change.success)
      fixedActivity(
        auth,
        "warehouse.location.fixed_products_assigned",
        location,
        change.data.added
      );
    return afterChange(change, supabase, auth.orgId, auth.branchId, parsed.data.locationId);
  } catch {
    return { success: false as const, error: "unexpected" };
  }
}

export async function assignFixedGroupsAction(rawInput: unknown) {
  try {
    const auth = await requireBranchContext(WAREHOUSE_LOCATIONS_MANAGE);
    if (!auth) return { success: false as const, error: "unauthorized" };
    const parsed = z
      .object({
        locationId: z.string().uuid(),
        groupIds: z.array(z.string().uuid()).min(1).max(50),
      })
      .safeParse(rawInput);
    if (!parsed.success) return { success: false as const, error: "invalid_input" };
    const supabase = await createClient("locations.fixed.assign-groups");
    const location = await locationInBranch(
      supabase,
      auth.orgId,
      auth.branchId,
      parsed.data.locationId
    );
    if (!location) return { success: false as const, error: "location_not_found" };
    if (location.purpose !== "fixed") return { success: false as const, error: "not_fixed" };
    const change = await LocationFixedAssignmentsService.assignGroups(
      supabase,
      auth.orgId,
      auth.branchId,
      parsed.data.locationId,
      parsed.data.groupIds,
      auth.userId
    );
    if (change.success)
      fixedActivity(
        auth,
        "warehouse.location.fixed_products_assigned",
        location,
        change.data.added
      );
    return afterChange(change, supabase, auth.orgId, auth.branchId, parsed.data.locationId);
  } catch {
    return { success: false as const, error: "unexpected" };
  }
}

/** Removes a product or group assignment (one putaway rule). */
export async function unassignFixedProductAction(rawInput: unknown) {
  try {
    const auth = await requireBranchContext(WAREHOUSE_LOCATIONS_MANAGE);
    if (!auth) return { success: false as const, error: "unauthorized" };
    const parsed = z
      .object({ ruleId: z.string().uuid(), locationId: z.string().uuid() })
      .safeParse(rawInput);
    if (!parsed.success) return { success: false as const, error: "invalid_input" };
    const supabase = await createClient("locations.fixed.unassign");
    const change = await LocationFixedAssignmentsService.unassign(
      supabase,
      auth.orgId,
      auth.branchId,
      parsed.data.ruleId,
      auth.userId
    );
    if (change.success) {
      const location = await locationInBranch(
        supabase,
        auth.orgId,
        auth.branchId,
        parsed.data.locationId
      );
      if (location) fixedActivity(auth, "warehouse.location.fixed_product_unassigned", location, 1);
    }
    return afterChange(change, supabase, auth.orgId, auth.branchId, parsed.data.locationId);
  } catch {
    return { success: false as const, error: "unexpected" };
  }
}

export async function searchProductsForFixedAction(rawInput: unknown) {
  try {
    const auth = await requireBranchContext(WAREHOUSE_LOCATIONS_MANAGE);
    if (!auth) return { success: false as const, error: "unauthorized" };
    const parsed = z.object({ query: z.string().max(100) }).safeParse(rawInput);
    if (!parsed.success) return { success: false as const, error: "invalid_input" };
    const supabase = await createClient("locations.fixed.search-products");
    return LocationFixedAssignmentsService.searchProducts(supabase, auth.orgId, parsed.data.query);
  } catch {
    return { success: false as const, error: "unexpected" };
  }
}
