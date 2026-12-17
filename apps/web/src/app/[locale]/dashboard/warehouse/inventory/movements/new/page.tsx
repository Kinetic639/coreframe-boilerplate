import { redirect } from "@/i18n/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { checkPermission } from "@/lib/utils/permissions";
import {
  WAREHOUSE_INVENTORY_OPERATE,
  WAREHOUSE_INVENTORY_READ,
  WAREHOUSE_PRODUCTS_MANAGE,
  WAREHOUSE_PRODUCTS_READ,
  WAREHOUSE_READ,
} from "@/lib/constants/permissions";
import { loadDashboardContextV2 } from "@/server/loaders/v2/load-dashboard-context.v2";
import { createClient } from "@/utils/supabase/server";
import { InventoryProductsService } from "@/server/services/inventory-products.service";
import { InventoryMovementsService } from "@/server/services/inventory-movements.service";
import { InventoryMovementFieldPoliciesService } from "@/server/services/inventory-movement-field-policies.service";
import { WarehouseLocationsService } from "@/server/services/warehouse-locations.service";
import { InventoryReceivingService } from "@/server/services/inventory-receiving.service";
import { MovementDocumentForm } from "./_components/movement-document-form";

// MMJ+ (305) is created only by accepting an MMJ- at the receiving branch.
const FLOW_ONLY_MOVEMENT_TYPES = new Set(["102", "202", "261", "262", "305", "900"]);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type SearchParams = Promise<{ type?: string | string[]; svwmsSession?: string | string[] }>;

export default async function WarehouseInventoryNewMovementPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  // "Utwórz PZ" in the Matcher: ?type=101&svwmsSession=<id> opens a PZ that
  // imports that session by itself.
  const params = await searchParams;
  const requestedType = typeof params.type === "string" ? params.type : undefined;
  const svwmsSession =
    typeof params.svwmsSession === "string" && UUID_RE.test(params.svwmsSession)
      ? params.svwmsSession
      : null;
  const locale = await getLocale();
  const context = await loadDashboardContextV2();

  if (!context?.app.activeOrgId) return redirect({ href: "/sign-in", locale });
  if (
    !checkPermission(context.user.permissionSnapshot, WAREHOUSE_READ) ||
    !checkPermission(context.user.permissionSnapshot, WAREHOUSE_INVENTORY_READ) ||
    !checkPermission(context.user.permissionSnapshot, WAREHOUSE_INVENTORY_OPERATE)
  ) {
    return redirect({
      href: {
        pathname: "/dashboard/access-denied",
        query: { reason: "warehouse_inventory_operate" },
      },
      locale,
    });
  }

  const branchId = context.app.activeBranchId;
  if (!branchId) {
    const t = await getTranslations("warehouseInventory.movementEditor");
    return (
      <div className="flex h-[calc(100vh-4rem)] items-center justify-center p-6">
        <div className="rounded-md border p-6 text-sm text-muted-foreground">
          {t("selectBranchFirst")}
        </div>
      </div>
    );
  }

  const supabase = await createClient();
  const [variantsResult, locationsResult, typesResult, unitsResult, policiesResult] =
    await Promise.all([
      checkPermission(context.user.permissionSnapshot, WAREHOUSE_PRODUCTS_READ)
        ? InventoryProductsService.listVariantOptions(supabase, context.app.activeOrgId, branchId)
        : Promise.resolve({ success: true as const, data: [] }),
      WarehouseLocationsService.listByBranch(supabase, context.app.activeOrgId, branchId),
      InventoryMovementsService.listMovementTypes(supabase, context.app.activeOrgId),
      InventoryProductsService.listUnits(supabase, context.app.activeOrgId),
      InventoryMovementFieldPoliciesService.listForOrganization(supabase, context.app.activeOrgId),
    ]);

  const receivingLocationId = await InventoryReceivingService.getReceivingLocationId(
    supabase,
    context.app.activeOrgId,
    branchId
  );

  const movementTypes = typesResult.success
    ? typesResult.data.filter((type) => !FLOW_ONLY_MOVEMENT_TYPES.has(type.code))
    : [];
  const initialTypeCode = movementTypes.some((type) => type.code === requestedType)
    ? requestedType
    : undefined;
  const autoImport =
    svwmsSession && initialTypeCode === "101"
      ? { sourceType: "svwms_wdd_matcher", sourceInput: { session_id: svwmsSession } }
      : null;

  const stockableLocations = locationsResult.success
    ? locationsResult.data
        .filter((loc) => loc.can_store_inventory)
        .map((loc) => ({ id: loc.id, name: loc.name, code: loc.code }))
    : [];

  return (
    <MovementDocumentForm
      mode="create"
      organizationName={context.app.activeOrg?.name ?? ""}
      activeBranch={
        context.app.activeBranch
          ? {
              id: context.app.activeBranch.id,
              name: context.app.activeBranch.name,
              branch_number: context.app.activeBranch.branch_number,
              slug: context.app.activeBranch.slug,
            }
          : null
      }
      branchName={context.app.activeBranch?.name ?? ""}
      createdByName={
        [context.user.user?.first_name, context.user.user?.last_name].filter(Boolean).join(" ") ||
        context.user.user?.email ||
        ""
      }
      // KPZ (102), RW (261), MMJ+ (305) and storno (900) are posted by their
      // own flows (PZ correction, repair-order issue, accepting an MMJ-,
      // reversal), not composed here.
      movementTypes={movementTypes}
      initialTypeCode={initialTypeCode}
      autoImport={autoImport}
      fieldPolicies={policiesResult.success ? policiesResult.data : {}}
      stockableLocations={stockableLocations}
      receivingLocationId={receivingLocationId}
      variants={variantsResult.success ? variantsResult.data : []}
      units={unitsResult.success ? unitsResult.data : []}
      canManageProducts={checkPermission(
        context.user.permissionSnapshot,
        WAREHOUSE_PRODUCTS_MANAGE
      )}
    />
  );
}
