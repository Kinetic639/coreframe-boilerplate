import { redirect } from "@/i18n/navigation";
import { getLocale } from "next-intl/server";
import { checkPermission } from "@/lib/utils/permissions";
import {
  WAREHOUSE_PRODUCTS_MANAGE,
  WAREHOUSE_PRODUCTS_READ,
  WAREHOUSE_READ,
  CRM_PARTIES_READ,
  CRM_PARTIES_CREATE,
} from "@/lib/constants/permissions";
import { loadDashboardContextV2 } from "@/server/loaders/v2/load-dashboard-context.v2";
import { createClient } from "@/utils/supabase/server";
import { InventoryProductsService } from "@/server/services/inventory-products.service";
import { WarehouseLocationsService } from "@/server/services/warehouse-locations.service";
import { InventoryProductGroupsService } from "@/server/services/inventory-product-groups.service";
import { InventoryProductCreateClient } from "./_components/inventory-product-create-client";

export default async function WarehouseNewItemPage({
  searchParams,
}: {
  searchParams: Promise<{ group?: string; next?: string }>;
}) {
  const query = await searchParams;
  const locale = await getLocale();
  const context = await loadDashboardContextV2();

  if (!context?.app.activeOrgId) return redirect({ href: "/sign-in", locale });
  if (
    !checkPermission(context.user.permissionSnapshot, WAREHOUSE_READ) ||
    !checkPermission(context.user.permissionSnapshot, WAREHOUSE_PRODUCTS_READ) ||
    !checkPermission(context.user.permissionSnapshot, WAREHOUSE_PRODUCTS_MANAGE)
  ) {
    return redirect({
      href: {
        pathname: "/dashboard/access-denied",
        query: { reason: "warehouse_products_manage" },
      },
      locale,
    });
  }

  const supabase = await createClient("products.new-page");
  const [
    unitsResult,
    optionGroupsResult,
    locationsResult,
    tagsResult,
    customFieldsResult,
    brandsResult,
    manufacturersResult,
    skuTemplatesResult,
    taxRatesResult,
    groupsResult,
  ] = await Promise.all([
    InventoryProductsService.listUnits(supabase, context.app.activeOrgId),
    InventoryProductsService.listOptionGroupsWithValues(supabase, context.app.activeOrgId),
    context.app.activeBranchId
      ? WarehouseLocationsService.listByBranch(
          supabase,
          context.app.activeOrgId,
          context.app.activeBranchId
        )
      : Promise.resolve({ success: true as const, data: [] }),
    InventoryProductsService.listTags(supabase, context.app.activeOrgId),
    InventoryProductsService.listCustomFields(supabase, context.app.activeOrgId),
    InventoryProductsService.listBrands(supabase, context.app.activeOrgId),
    InventoryProductsService.listManufacturers(supabase, context.app.activeOrgId),
    InventoryProductsService.listSkuTemplates(supabase, context.app.activeOrgId),
    InventoryProductsService.listTaxRates(supabase, context.app.activeOrgId),
    InventoryProductGroupsService.list(supabase, context.app.activeOrgId),
  ]);
  const groups = groupsResult.success ? groupsResult.data : [];
  const snapshot = context.user.permissionSnapshot;

  return (
    <div className="flex min-h-[calc(100vh-4rem)] flex-col bg-background">
      <InventoryProductCreateClient
        // "Zapisz i dodaj kolejny" comes back here with a new key: a clean form.
        key={query.next ?? "first"}
        groups={groups}
        initialGroupId={groups.some((group) => group.id === query.group) ? query.group! : null}
        askForGroup={!query.next}
        canUseCrm={checkPermission(snapshot, CRM_PARTIES_READ)}
        canCreateCrmParty={checkPermission(snapshot, CRM_PARTIES_CREATE)}
        units={unitsResult.success ? unitsResult.data : []}
        optionGroups={optionGroupsResult.success ? optionGroupsResult.data : []}
        locations={
          locationsResult.success
            ? locationsResult.data.map((location) => ({
                id: location.id,
                name: location.name,
                code: location.code,
              }))
            : []
        }
        tags={tagsResult.success ? tagsResult.data : []}
        customFields={customFieldsResult.success ? customFieldsResult.data : []}
        brands={brandsResult.success ? brandsResult.data : []}
        manufacturers={manufacturersResult.success ? manufacturersResult.data : []}
        skuTemplates={skuTemplatesResult.success ? skuTemplatesResult.data : []}
        taxRates={taxRatesResult.success ? taxRatesResult.data : []}
      />
    </div>
  );
}
