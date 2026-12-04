"use server";

import { z } from "zod";
import { createClient } from "@/utils/supabase/server";
import { loadDashboardContextV2 } from "@/server/loaders/v2/load-dashboard-context.v2";
import { checkPermission } from "@/lib/utils/permissions";
import { BRANCHES_UPDATE, WAREHOUSE_STRUCTURE_MANAGE } from "@/lib/constants/permissions";
import {
  BranchWarehousesService,
  type BranchStructureSuggestions,
  type BranchWarehouse,
  type BranchWarehouseInput,
  type UnitWarehouse,
  type UnitWarehouseInput,
} from "@/server/services/branch-warehouses.service";
import { withActivity } from "@/server/audit/record-activity";

type ActionResult<T> = { success: true; data: T } | { success: false; error: string };

const inputSchema = z.object({
  code: z
    .string()
    .trim()
    .regex(/^[0-9]{3,5}$/, "invalid_code"),
  name: z
    .string()
    .trim()
    .max(80)
    .transform((v) => v || null)
    .nullable(),
  orderPrefix: z.enum(["ZL", "ZLEC"]),
});

/** Warehouses of a branch (any org member can read them). */
export async function listBranchWarehousesAction(
  branchId: string | null
): Promise<ActionResult<BranchWarehouse[]>> {
  const context = await loadDashboardContextV2();
  if (!context?.app.activeOrgId) return { success: false, error: "No active organization" };
  return BranchWarehousesService.list(await createClient(), context.app.activeOrgId, branchId);
}

const warehouseSchema = z.object({
  code: z
    .string()
    .trim()
    .regex(/^[0-9]{2,5}$/, "invalid_warehouse_code"),
  name: z
    .string()
    .trim()
    .max(80)
    .transform((v) => v || null)
    .nullable(),
  isActive: z.boolean().default(true),
});

const uuid = z.string().uuid();

/** Jednostki and magazyny: branches.update or warehouse.structure.manage (the database checks per branch). */
async function managerContext(): Promise<{ orgId: string; userId: string | null } | null> {
  const context = await loadDashboardContextV2();
  if (!context?.app.activeOrgId) return null;
  const snapshot = context.user.permissionSnapshot;
  if (
    !checkPermission(snapshot, BRANCHES_UPDATE) &&
    !checkPermission(snapshot, WAREHOUSE_STRUCTURE_MANAGE)
  )
    return null;
  return { orgId: context.app.activeOrgId, userId: context.user.user?.id ?? null };
}

type Client = Awaited<ReturnType<typeof createClient>>;

/** A jednostka or magazyn as it is before a change (code, name, branch), for the activity log. */
async function describe(
  supabase: Client,
  table: "branch_warehouses" | "unit_warehouses",
  id: string
): Promise<{ code: string; name: string | null; branchId: string | null } | null> {
  const { data } = await supabase
    .from(table)
    .select("code, name, branch_id")
    .eq("id", id)
    .maybeSingle();
  if (!data) return null;
  const row = data as { code: string; name: string | null; branch_id: string | null };
  return { code: row.code, name: row.name, branchId: row.branch_id };
}

export async function createBranchWarehouseAction(
  branchId: string,
  raw: unknown
): Promise<ActionResult<BranchWarehouse>> {
  const ctx = await managerContext();
  if (!ctx) return { success: false, error: "forbidden" };
  const { orgId } = ctx;
  if (!z.string().uuid().safeParse(branchId).success) return { success: false, error: "invalid" };
  const parsed = inputSchema.safeParse(raw);
  if (!parsed.success)
    return { success: false, error: parsed.error.errors[0]?.message ?? "invalid" };
  return withActivity(
    BranchWarehousesService.create(
      await createClient(),
      orgId,
      branchId,
      parsed.data as BranchWarehouseInput
    ),
    ({ data }) => ({
      actionKey: "org.unit.created",
      actorUserId: ctx.userId,
      organizationId: orgId,
      branchId,
      entityType: "branch_unit",
      entityId: data.id,
      metadata: { code: data.code, name: data.name },
    })
  );
}

export async function updateBranchWarehouseAction(
  id: string,
  raw: unknown
): Promise<ActionResult<BranchWarehouse>> {
  const ctx = await managerContext();
  if (!ctx) return { success: false, error: "forbidden" };
  const { orgId } = ctx;
  if (!z.string().uuid().safeParse(id).success) return { success: false, error: "invalid" };
  const parsed = inputSchema.safeParse(raw);
  if (!parsed.success)
    return { success: false, error: parsed.error.errors[0]?.message ?? "invalid" };
  return withActivity(
    BranchWarehousesService.update(
      await createClient(),
      orgId,
      id,
      parsed.data as BranchWarehouseInput
    ),
    ({ data }) => ({
      actionKey: "org.unit.updated",
      actorUserId: ctx.userId,
      organizationId: orgId,
      branchId: data.branchId,
      entityType: "branch_unit",
      entityId: data.id,
      metadata: { code: data.code, name: data.name },
    })
  );
}

export async function removeBranchWarehouseAction(id: string): Promise<ActionResult<null>> {
  const ctx = await managerContext();
  if (!ctx) return { success: false, error: "forbidden" };
  const { orgId } = ctx;
  if (!z.string().uuid().safeParse(id).success) return { success: false, error: "invalid" };
  const supabase = await createClient();
  const before = await describe(supabase, "branch_warehouses", id);
  return withActivity(BranchWarehousesService.remove(supabase, id), () =>
    before
      ? {
          actionKey: "org.unit.deleted",
          actorUserId: ctx.userId,
          organizationId: orgId,
          branchId: before.branchId,
          entityType: "branch_unit",
          entityId: id,
          metadata: { code: before.code, name: before.name },
        }
      : null
  );
}

export async function setUnitDefaultWarehouseAction(
  unitId: string,
  warehouseId: string | null
): Promise<ActionResult<null>> {
  const ctx = await managerContext();
  if (!ctx) return { success: false, error: "forbidden" };
  const { orgId } = ctx;
  if (!uuid.safeParse(unitId).success || (warehouseId && !uuid.safeParse(warehouseId).success))
    return { success: false, error: "invalid" };
  const supabase = await createClient();
  return withActivity(
    BranchWarehousesService.setDefaultWarehouse(supabase, orgId, unitId, warehouseId),
    async () => {
      const unit = await describe(supabase, "branch_warehouses", unitId);
      if (!unit) return null;
      return {
        actionKey: "org.unit.default_warehouse_changed",
        actorUserId: ctx.userId,
        organizationId: orgId,
        branchId: unit.branchId,
        entityType: "branch_unit",
        entityId: unitId,
        metadata: { code: unit.code, name: unit.name, warehouse_id: warehouseId },
      };
    }
  );
}

export async function createUnitWarehouseAction(
  branchId: string,
  unitId: string,
  raw: unknown
): Promise<ActionResult<UnitWarehouse>> {
  const ctx = await managerContext();
  if (!ctx) return { success: false, error: "forbidden" };
  const { orgId } = ctx;
  if (!uuid.safeParse(branchId).success || !uuid.safeParse(unitId).success)
    return { success: false, error: "invalid" };
  const parsed = warehouseSchema.safeParse(raw);
  if (!parsed.success)
    return { success: false, error: parsed.error.errors[0]?.message ?? "invalid" };
  return withActivity(
    BranchWarehousesService.createWarehouse(
      await createClient(),
      orgId,
      branchId,
      unitId,
      parsed.data as UnitWarehouseInput
    ),
    ({ data }) => ({
      actionKey: "org.unit_warehouse.created",
      actorUserId: ctx.userId,
      organizationId: orgId,
      branchId,
      entityType: "unit_warehouse",
      entityId: data.id,
      metadata: { code: data.code, name: data.name },
    })
  );
}

export async function updateUnitWarehouseAction(
  id: string,
  raw: unknown
): Promise<ActionResult<UnitWarehouse>> {
  const ctx = await managerContext();
  if (!ctx) return { success: false, error: "forbidden" };
  const { orgId } = ctx;
  if (!uuid.safeParse(id).success) return { success: false, error: "invalid" };
  const parsed = warehouseSchema.safeParse(raw);
  if (!parsed.success)
    return { success: false, error: parsed.error.errors[0]?.message ?? "invalid" };
  const supabase = await createClient();
  return withActivity(
    BranchWarehousesService.updateWarehouse(supabase, orgId, id, parsed.data as UnitWarehouseInput),
    async ({ data }) => ({
      actionKey: "org.unit_warehouse.updated",
      actorUserId: ctx.userId,
      organizationId: orgId,
      branchId: (await describe(supabase, "unit_warehouses", id))?.branchId ?? null,
      entityType: "unit_warehouse",
      entityId: data.id,
      metadata: { code: data.code, name: data.name },
    })
  );
}

export async function removeUnitWarehouseAction(id: string): Promise<ActionResult<null>> {
  const ctx = await managerContext();
  if (!ctx) return { success: false, error: "forbidden" };
  const { orgId } = ctx;
  if (!uuid.safeParse(id).success) return { success: false, error: "invalid" };
  const supabase = await createClient();
  const before = await describe(supabase, "unit_warehouses", id);
  return withActivity(BranchWarehousesService.removeWarehouse(supabase, id), () =>
    before
      ? {
          actionKey: "org.unit_warehouse.deleted",
          actorUserId: ctx.userId,
          organizationId: orgId,
          branchId: before.branchId,
          entityType: "unit_warehouse",
          entityId: id,
          metadata: { code: before.code, name: before.name },
        }
      : null
  );
}

/** Jednostki and magazyny the Matcher saw in this branch and the configuration lacks. */
export async function branchStructureSuggestionsAction(
  branchId: string
): Promise<ActionResult<BranchStructureSuggestions>> {
  const ctx = await managerContext();
  if (!ctx) return { success: false, error: "forbidden" };
  const { orgId } = ctx;
  if (!uuid.safeParse(branchId).success) return { success: false, error: "invalid" };
  return BranchWarehousesService.suggestions(await createClient(), orgId, branchId);
}
