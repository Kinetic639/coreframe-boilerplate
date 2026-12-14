import { notFound } from "next/navigation";
import { redirect } from "@/i18n/navigation";
import { getLocale } from "next-intl/server";
import { checkPermission } from "@/lib/utils/permissions";
import {
  WAREHOUSE_PRODUCTS_MANAGE,
  WAREHOUSE_PRODUCTS_READ,
  WAREHOUSE_READ,
  CRM_PARTIES_READ,
} from "@/lib/constants/permissions";
import { loadDashboardContextV2 } from "@/server/loaders/v2/load-dashboard-context.v2";
import { createClient } from "@/utils/supabase/server";
import { InventoryProductsService } from "@/server/services/inventory-products.service";
import { InventoryProductGroupsService } from "@/server/services/inventory-product-groups.service";
import { InventoryCountSessionsService } from "@/server/services/inventory-count-sessions.service";
import { InventoryProductEditClient } from "./_components/inventory-product-edit-client";

type PageProps = {
  params: Promise<{ productId: string }>;
};

export default async function WarehouseEditItemPage({ params }: PageProps) {
  const locale = await getLocale();
  const context = await loadDashboardContextV2();
  const { productId } = await params;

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

  const supabase = await createClient("products.edit-page");
  const [
    productResult,
    unitsResult,
    brandsResult,
    manufacturersResult,
    taxRatesResult,
    customFieldsResult,
    groupsResult,
  ] = await Promise.all([
    InventoryProductsService.getProductDetail(
      supabase,
      context.app.activeOrgId,
      productId,
      context.app.activeBranchId
    ),
    InventoryProductsService.listUnits(supabase, context.app.activeOrgId),
    InventoryProductsService.listBrands(supabase, context.app.activeOrgId),
    InventoryProductsService.listManufacturers(supabase, context.app.activeOrgId),
    InventoryProductsService.listTaxRates(supabase, context.app.activeOrgId),
    InventoryProductsService.listCustomFields(supabase, context.app.activeOrgId),
    InventoryProductGroupsService.list(supabase, context.app.activeOrgId),
  ]);

  if (!productResult.success || !productResult.data) notFound();

  const openCountNumber = await InventoryCountSessionsService.getOpenCountNumberForVariants(
    supabase,
    productResult.data.variants.map((variant) => variant.id)
  );

  return (
    <InventoryProductEditClient
      product={productResult.data}
      units={unitsResult.success ? unitsResult.data : []}
      brands={brandsResult.success ? brandsResult.data : []}
      manufacturers={manufacturersResult.success ? manufacturersResult.data : []}
      taxRates={taxRatesResult.success ? taxRatesResult.data : []}
      customFields={customFieldsResult.success ? customFieldsResult.data : []}
      groups={groupsResult.success ? groupsResult.data : []}
      canUseCrm={checkPermission(context.user.permissionSnapshot, CRM_PARTIES_READ)}
      openCountNumber={openCountNumber}
    />
  );
}
