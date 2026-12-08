"use server";

import { createClient } from "@/utils/supabase/server";
import { loadDashboardContextV2 } from "@/server/loaders/v2/load-dashboard-context.v2";
import { checkPermission } from "@/lib/utils/permissions";
import {
  CRM_PARTIES_READ,
  WAREHOUSE_PRODUCTS_MANAGE,
  WAREHOUSE_PRODUCTS_READ,
} from "@/lib/constants/permissions";
import {
  createWarehouseItemSupplierSchema,
  type CreateWarehouseItemSupplierInput,
  updateWarehouseItemSupplierSchema,
  type UpdateWarehouseItemSupplierInput,
} from "@/lib/validations/crm";
import {
  WarehouseItemSuppliersService,
  type WarehouseItemSupplierRow,
} from "@/server/services/warehouse-item-suppliers.service";
import { CrmPartiesService, type CrmSupplierOption } from "@/server/services/crm-parties.service";
import { getAuthUser } from "@/server/auth/get-auth-user";
import { friendlyCrmResult } from "@/server/crm/friendly-error";
import { withActivity } from "@/server/audit/record-activity";

type ActionResult<T> = { success: true; data: T } | { success: false; error: string };

async function getAuthedContext() {
  const supabase = await createClient("products.suppliers");
  const context = await loadDashboardContextV2();
  if (!context?.app.activeOrgId) return null;
  const {
    data: { user },
  } = await getAuthUser();
  if (!user) return null;
  return { supabase, context, userId: user.id, orgId: context.app.activeOrgId };
}

function supplierActivity(
  ctx: { userId: string; orgId: string },
  actionKey: string,
  link: { id: string; item_id: string; supplier_name: string }
) {
  return {
    actionKey,
    actorUserId: ctx.userId,
    organizationId: ctx.orgId,
    entityType: "inventory_product",
    entityId: link.item_id,
    metadata: { product_id: link.item_id, supplier_name: link.supplier_name },
  };
}

export async function listWarehouseItemSuppliersAction(
  itemId: string
): Promise<ActionResult<WarehouseItemSupplierRow[]>> {
  try {
    const ctx = await getAuthedContext();
    if (!ctx) return { success: false, error: "Unauthorized" };
    const snapshot = ctx.context.user.permissionSnapshot;
    if (
      !checkPermission(snapshot, WAREHOUSE_PRODUCTS_READ) ||
      !checkPermission(snapshot, CRM_PARTIES_READ)
    ) {
      return { success: false, error: "Insufficient permissions" };
    }
    return WarehouseItemSuppliersService.listByItem(ctx.supabase, ctx.orgId, itemId);
  } catch {
    return { success: false, error: "Unexpected error" };
  }
}

export async function searchCrmWarehouseSupplierPartiesAction(input: {
  query?: string;
  limit?: number;
}): Promise<ActionResult<CrmSupplierOption[]>> {
  try {
    const ctx = await getAuthedContext();
    if (!ctx) return { success: false, error: "Unauthorized" };
    const snapshot = ctx.context.user.permissionSnapshot;
    if (
      !checkPermission(snapshot, WAREHOUSE_PRODUCTS_READ) ||
      !checkPermission(snapshot, CRM_PARTIES_READ)
    ) {
      return { success: false, error: "Insufficient permissions" };
    }
    return CrmPartiesService.searchSuppliers(ctx.supabase, ctx.orgId, input.query, input.limit);
  } catch {
    return { success: false, error: "Unexpected error" };
  }
}

export async function createWarehouseItemSupplierAction(
  input: CreateWarehouseItemSupplierInput
): Promise<ActionResult<WarehouseItemSupplierRow[]>> {
  try {
    const ctx = await getAuthedContext();
    if (!ctx) return { success: false, error: "Unauthorized" };
    const snapshot = ctx.context.user.permissionSnapshot;
    if (
      !checkPermission(snapshot, WAREHOUSE_PRODUCTS_MANAGE) ||
      !checkPermission(snapshot, CRM_PARTIES_READ)
    ) {
      return { success: false, error: "Insufficient permissions" };
    }

    const parsed = createWarehouseItemSupplierSchema.safeParse(input);
    if (!parsed.success) {
      return {
        success: false,
        error: parsed.error.issues[0]?.message ?? parsed.error.message,
      };
    }

    return friendlyCrmResult(
      withActivity(
        WarehouseItemSuppliersService.create(ctx.supabase, ctx.orgId, ctx.userId, parsed.data),
        ({ data }) => {
          const row = data.find((r) => r.party_id === parsed.data.party_id);
          return supplierActivity(ctx, "warehouse.inventory.product.supplier_added", {
            id: row?.id ?? parsed.data.item_id,
            item_id: parsed.data.item_id,
            supplier_name: row?.supplier_name ?? "",
          });
        }
      )
    );
  } catch {
    return { success: false, error: "Unexpected error" };
  }
}

export async function updateWarehouseItemSupplierAction(
  input: UpdateWarehouseItemSupplierInput
): Promise<ActionResult<WarehouseItemSupplierRow[]>> {
  try {
    const ctx = await getAuthedContext();
    if (!ctx) return { success: false, error: "Unauthorized" };
    const snapshot = ctx.context.user.permissionSnapshot;
    if (
      !checkPermission(snapshot, WAREHOUSE_PRODUCTS_MANAGE) ||
      !checkPermission(snapshot, CRM_PARTIES_READ)
    ) {
      return { success: false, error: "Insufficient permissions" };
    }

    const parsed = updateWarehouseItemSupplierSchema.safeParse(input);
    if (!parsed.success) {
      return {
        success: false,
        error: parsed.error.issues[0]?.message ?? parsed.error.message,
      };
    }

    return friendlyCrmResult(
      withActivity(
        WarehouseItemSuppliersService.update(ctx.supabase, ctx.orgId, parsed.data),
        ({ data }) => {
          const row = data.find((r) => r.id === parsed.data.id);
          return supplierActivity(ctx, "warehouse.inventory.product.supplier_updated", {
            id: parsed.data.id,
            item_id: parsed.data.item_id,
            supplier_name: row?.supplier_name ?? "",
          });
        }
      )
    );
  } catch {
    return { success: false, error: "Unexpected error" };
  }
}

export async function deleteWarehouseItemSupplierAction(id: string): Promise<ActionResult<void>> {
  try {
    const ctx = await getAuthedContext();
    if (!ctx) return { success: false, error: "Unauthorized" };
    if (!checkPermission(ctx.context.user.permissionSnapshot, WAREHOUSE_PRODUCTS_MANAGE)) {
      return { success: false, error: "Insufficient permissions" };
    }
    const before = await ctx.supabase
      .from("warehouse_item_suppliers")
      .select("id, item_id, crm_parties(display_name)")
      .eq("id", id)
      .maybeSingle()
      .then(
        ({ data }) =>
          data as unknown as {
            id: string;
            item_id: string;
            crm_parties: { display_name: string } | { display_name: string }[] | null;
          } | null,
        () => null
      );
    const party = Array.isArray(before?.crm_parties) ? before?.crm_parties[0] : before?.crm_parties;
    return friendlyCrmResult(
      withActivity(WarehouseItemSuppliersService.softDelete(ctx.supabase, ctx.orgId, id), () =>
        before
          ? supplierActivity(ctx, "warehouse.inventory.product.supplier_removed", {
              id,
              item_id: before.item_id,
              supplier_name: party?.display_name ?? "",
            })
          : null
      )
    );
  } catch {
    return { success: false, error: "Unexpected error" };
  }
}
