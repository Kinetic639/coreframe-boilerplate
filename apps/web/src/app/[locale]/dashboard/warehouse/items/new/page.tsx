import { redirect } from "@/i18n/navigation";
import { getLocale, getTranslations } from "next-intl/server";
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
import type { ProductCopySource } from "./_components/product-create-utils";
import type { InventoryProductDetail } from "@/lib/warehouse/inventory-types";

/** What the add form takes over from the product being duplicated. */
function copySourceOf(product: InventoryProductDetail, copyName: string): ProductCopySource {
  const single = product.variant_count <= 1;
  const variant =
    product.variants.find((item) => item.id === product.default_variant_id) ??
    product.variants.find((item) => item.is_default) ??
    product.variants[0];
  const attributes = new Map<string, string[]>();
  if (!single) {
    for (const item of product.variants) {
      for (const option of item.option_values) {
        const values = attributes.get(option.option_group_name) ?? [];
        if (!values.includes(option.value)) values.push(option.value);
        attributes.set(option.option_group_name, values);
      }
    }
  }
  return {
    sourceName: product.name,
    name: copyName,
    productType: product.product_type,
    unitId: product.base_unit_id,
    groupId: product.group_id,
    tags: product.tags,
    taxRatePercent: product.tax_rate_percent,
    brandName: product.brand_name,
    manufacturerName: product.manufacturer_name,
    description: product.description,
    returnable: product.returnable,
    lengthValue: product.length_value,
    widthValue: product.width_value,
    heightValue: product.height_value,
    dimensionUnit: product.dimension_unit,
    weightValue: product.weight_value,
    weightUnit: product.weight_unit,
    salesAccount: product.sales_account_code,
    purchaseAccount: product.purchase_account_code,
    purchasePrice: single ? (variant?.purchase_price ?? null) : null,
    salesPrice: single ? (variant?.sales_price ?? null) : null,
    attributes: [...attributes].map(([name, values]) => ({ name, values })),
  };
}

export default async function WarehouseNewItemPage({
  searchParams,
}: {
  searchParams: Promise<{ group?: string; next?: string; z?: string }>;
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
    copyResult,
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
    // "Duplikuj" on a card: the product the new one starts from.
    query.z && /^[0-9a-f-]{36}$/i.test(query.z)
      ? InventoryProductsService.getProductDetail(
          supabase,
          context.app.activeOrgId,
          query.z,
          context.app.activeBranchId
        )
      : Promise.resolve(null),
  ]);
  const t = await getTranslations("warehouseInventory.productForm");
  const copy =
    copyResult?.success && copyResult.data
      ? copySourceOf(copyResult.data, t("copyName", { name: copyResult.data.name }))
      : null;
  const groups = groupsResult.success ? groupsResult.data : [];
  const snapshot = context.user.permissionSnapshot;

  return (
    <div className="flex min-h-[calc(100vh-4rem)] flex-col bg-background">
      <InventoryProductCreateClient
        // "Zapisz i dodaj kolejny" comes back here with a new key: a clean form.
        key={query.next ?? query.z ?? "first"}
        copy={query.next ? null : copy}
        groups={groups}
        initialGroupId={
          copy && !query.next
            ? groups.some((group) => group.id === copy.groupId)
              ? copy.groupId
              : null
            : groups.some((group) => group.id === query.group)
              ? query.group!
              : null
        }
        askForGroup={!query.next && !copy}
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
