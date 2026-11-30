"use server";

import { z } from "zod";
import { createClient } from "@/utils/supabase/server";
import { loadDashboardContextV2 } from "@/server/loaders/v2/load-dashboard-context.v2";
import { checkPermission } from "@/lib/utils/permissions";
import { WAREHOUSE_LOCATIONS_MANAGE, WAREHOUSE_LOCATIONS_READ } from "@/lib/constants/permissions";
import { WarehouseLocationsService } from "@/server/services/warehouse-locations.service";
import { LocationFixedAssignmentsService } from "@/server/services/location-fixed-assignments.service";

async function requireBranchContext(permission: string) {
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

export async function listFixedAssignmentsAction(rawInput: unknown) {
  try {
    const auth = await requireBranchContext(WAREHOUSE_LOCATIONS_READ);
    if (!auth) return { success: false as const, error: "unauthorized" };
    const parsed = z.object({ locationId: z.string().uuid() }).safeParse(rawInput);
    if (!parsed.success) return { success: false as const, error: "invalid_input" };
    const supabase = await createClient();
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
    const supabase = await createClient();
    const location = await locationInBranch(
      supabase,
      auth.orgId,
      auth.branchId,
      parsed.data.locationId
    );
    if (!location) return { success: false as const, error: "location_not_found" };
    if (location.purpose !== "fixed") return { success: false as const, error: "not_fixed" };
    return LocationFixedAssignmentsService.assignProducts(
      supabase,
      auth.orgId,
      auth.branchId,
      parsed.data.locationId,
      parsed.data.productIds,
      auth.userId
    );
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
    const supabase = await createClient();
    const location = await locationInBranch(
      supabase,
      auth.orgId,
      auth.branchId,
      parsed.data.locationId
    );
    if (!location) return { success: false as const, error: "location_not_found" };
    if (location.purpose !== "fixed") return { success: false as const, error: "not_fixed" };
    return LocationFixedAssignmentsService.assignGroups(
      supabase,
      auth.orgId,
      auth.branchId,
      parsed.data.locationId,
      parsed.data.groupIds,
      auth.userId
    );
  } catch {
    return { success: false as const, error: "unexpected" };
  }
}

/** Removes a product or group assignment (one putaway rule). */
export async function unassignFixedProductAction(rawInput: unknown) {
  try {
    const auth = await requireBranchContext(WAREHOUSE_LOCATIONS_MANAGE);
    if (!auth) return { success: false as const, error: "unauthorized" };
    const parsed = z.object({ ruleId: z.string().uuid() }).safeParse(rawInput);
    if (!parsed.success) return { success: false as const, error: "invalid_input" };
    const supabase = await createClient();
    return LocationFixedAssignmentsService.unassign(
      supabase,
      auth.orgId,
      auth.branchId,
      parsed.data.ruleId,
      auth.userId
    );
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
    const supabase = await createClient();
    return LocationFixedAssignmentsService.searchProducts(supabase, auth.orgId, parsed.data.query);
  } catch {
    return { success: false as const, error: "unexpected" };
  }
}
