import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { redirect, Link, getPathname } from "@/i18n/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { checkPermission } from "@/lib/utils/permissions";
import {
  CRM_PARTIES_READ,
  WAREHOUSE_INVENTORY_OPERATE,
  WAREHOUSE_INVENTORY_READ,
  WAREHOUSE_PRODUCTS_MANAGE,
  WAREHOUSE_PRODUCTS_READ,
  WAREHOUSE_READ,
  AUDIT_EVENTS_READ,
} from "@/lib/constants/permissions";
import { loadDashboardContextV2 } from "@/server/loaders/v2/load-dashboard-context.v2";
import { createClient } from "@/utils/supabase/server";
import { InventoryProductsService } from "@/server/services/inventory-products.service";
import { InventoryBalancesService } from "@/server/services/inventory-balances.service";
import { ProductCard } from "../_components/product-card";
import { ProductGroupPicker } from "./_components/product-group-picker";
import { InventoryProductGroupsService } from "@/server/services/inventory-product-groups.service";
import { InventoryReservationsService } from "@/server/services/inventory-reservations.service";
import { InventoryBlocksService } from "@/server/services/inventory-blocks.service";
import { ItemStockActions } from "@/components/warehouse/stock-commitments";
import { StockByLocationTable } from "@/components/warehouse/stock-by-location-table";
import {
  WarehouseStockSection,
  withWarehouseReservations,
} from "@/components/warehouse/warehouse-stock-section";
import { StockViewSwitch } from "@/components/warehouse/stock-view-switch";
import { WarehouseStockService } from "@/server/services/warehouse-stock.service";
import { UUID_RE } from "@/lib/mentions";
import { loadRecordHistory } from "@/server/audit/record-history";
import { RecordChangeHistory } from "@/components/features/record-history/record-change-history";

type PageProps = {
  params: Promise<{ productId: string }>;
};

export default async function WarehouseItemDetailPage({ params }: PageProps) {
  // Everything the card needs is read in two waves: the context, then all the
  // reads at once (the stock reads start as soon as the variant ids are known,
  // alongside the product itself).
  const [
    locale,
    context,
    { productId },
    tc,
    tList,
    tStock,
    tWarehouseStock,
    tCommit,
    tCard,
    tChanges,
    tViews,
  ] = await Promise.all([
    getLocale(),
    loadDashboardContextV2(),
    params,
    getTranslations("warehouseInventory.common"),
    getTranslations("warehouseInventory.list"),
    getTranslations("warehouseInventory.detail.stockByLocation"),
    getTranslations("warehouseInventory.detail.warehouseStock"),
    getTranslations("modules.warehouse.stockCommitments"),
    getTranslations("warehouseInventory.card"),
    getTranslations("recordHistory"),
    getTranslations("warehouseInventory.detail.stockViews"),
  ]);

  if (!context?.app.activeOrgId) return redirect({ href: "/sign-in", locale });
  if (
    !checkPermission(context.user.permissionSnapshot, WAREHOUSE_READ) ||
    !checkPermission(context.user.permissionSnapshot, WAREHOUSE_PRODUCTS_READ)
  ) {
    return redirect({
      href: { pathname: "/dashboard/access-denied", query: { reason: "warehouse_products_read" } },
      locale,
    });
  }

  const supabase = await createClient("products.card-page");
  const orgId = context.app.activeOrgId;
  const activeBranchId = context.app.activeBranchId ?? null;
  const normalizedProductId = productId.includes("::") ? productId.split("::")[0] : productId;
  const canReadCrmParties = checkPermission(context.user.permissionSnapshot, CRM_PARTIES_READ);
  const canReadStock = checkPermission(context.user.permissionSnapshot, WAREHOUSE_INVENTORY_READ);
  const canManage = checkPermission(context.user.permissionSnapshot, WAREHOUSE_PRODUCTS_MANAGE);
  const canOperateStock = checkPermission(
    context.user.permissionSnapshot,
    WAREHOUSE_INVENTORY_OPERATE
  );

  // Stock of the active branch: per location (with the reservations and blocks
  // behind the numbers) and per AutoStacja magazyn. Needs only the variant ids.
  const stockPromise =
    activeBranchId && canReadStock
      ? Promise.resolve(
          supabase
            .from("inventory_variants")
            .select("id")
            .eq("organization_id", orgId)
            .eq("product_id", normalizedProductId)
            .is("deleted_at", null)
        ).then(async ({ data, error }) => {
          if (error) return null;
          const variantIds = ((data ?? []) as { id: string }[]).map((variant) => variant.id);
          const [stock, reservations, blocks, warehouse] = await Promise.all([
            InventoryBalancesService.listForProduct(
              supabase,
              orgId,
              activeBranchId,
              normalizedProductId,
              variantIds
            ),
            variantIds.length > 0
              ? InventoryReservationsService.listActiveDetailed(supabase, orgId, activeBranchId, {
                  variantIds,
                })
              : null,
            variantIds.length > 0
              ? InventoryBlocksService.listActiveDetailed(supabase, orgId, activeBranchId, {
                  variantIds,
                })
              : null,
            WarehouseStockService.forVariants(supabase, orgId, activeBranchId, variantIds),
          ]);
          return { stock, reservations, blocks, warehouse };
        })
      : Promise.resolve(null);

  const canReadChanges =
    checkPermission(context.user.permissionSnapshot, AUDIT_EVENTS_READ) && UUID_RE.test(productId);
  const [productResult, customFieldsResult, stockBundle, groupsResult, changesPage] =
    await Promise.all([
      InventoryProductsService.getProductDetail(supabase, orgId, productId, activeBranchId),
      InventoryProductsService.listCustomFields(supabase, orgId),
      stockPromise,
      InventoryProductGroupsService.list(supabase, orgId),
      canReadChanges
        ? loadRecordHistory(supabase, orgId, "inventory_products", productId)
        : Promise.resolve(null),
    ]);
  const productGroups = groupsResult.success ? groupsResult.data : [];
  if (!productResult.success || !productResult.data) notFound();
  const product = productResult.data;
  const customFields = customFieldsResult.success ? customFieldsResult.data : [];
  const hasVisibleVariants = product.variant_count > 1;
  // A failed variant read shows as a stock read error, like a failed stock read.
  const stockResult =
    activeBranchId && canReadStock
      ? (stockBundle?.stock ?? { success: false as const, error: "Could not read variants" })
      : null;
  const stockRows = stockResult?.success ? stockResult.data : [];
  const reservationsResult = stockBundle?.reservations ?? null;
  const blocksResult = stockBundle?.blocks ?? null;
  const reservationLines = reservationsResult?.success ? reservationsResult.data : [];
  const blockLines = blocksResult?.success ? blocksResult.data : [];
  const warehouseStockById = stockBundle?.warehouse.success ? stockBundle.warehouse.data : null;
  const warehouseStock = warehouseStockById
    ? withWarehouseReservations(
        product.variants.flatMap((variant) => {
          const stock = warehouseStockById.get(variant.id);
          return stock
            ? [
                {
                  variantId: variant.id,
                  sku: variant.sku ?? null,
                  rows: stock.rows,
                  withoutWarehouse: stock.withoutWarehouse,
                },
              ]
            : [];
        }),
        reservationLines
      )
    : [];
  const branchName = context.app.activeBranch?.name ?? "";

  const editHref = getPathname({
    locale,
    href: {
      pathname: "/dashboard/warehouse/items/[productId]/edit",
      params: { productId: product.id },
    },
  });

  const stockTab = (
    <div className="grid gap-6">
      {canReadStock ? (
        <section className="grid gap-4" data-testid="stock-by-location">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold">
                {branchName
                  ? tCard("stockTitle", { branch: branchName })
                  : tCard("stockTitleNoBranch")}
              </h2>
              <p className="text-xs text-muted-foreground">{tCommit("breakdown.hint")}</p>
            </div>
            {canOperateStock && activeBranchId ? (
              <ItemStockActions
                stock={stockRows.map((row) => ({
                  variantId: row.variant_id,
                  sku: hasVisibleVariants ? row.sku : null,
                  locationId: row.location_id,
                  locationCode: row.location_code,
                  locationName: row.location_name,
                  available: row.available_quantity,
                }))}
              />
            ) : null}
          </div>
          {stockResult && !stockResult.success ? (
            <p className="text-sm text-destructive" data-testid="stock-load-error">
              {tCommit("pages.loadError")}
            </p>
          ) : null}
          {(reservationsResult && !reservationsResult.success) ||
          (blocksResult && !blocksResult.success) ? (
            <p className="text-sm text-destructive">{tCommit("pages.loadError")}</p>
          ) : null}
          {stockResult && !stockResult.success ? null : (
            <StockViewSwitch
              labels={{
                warehouses: tViews("warehouses"),
                locations: tViews("locations"),
                switch: tViews("switch"),
              }}
              warehouses={
                <WarehouseStockSection
                  framed={false}
                  variants={warehouseStock}
                  showSku={hasVisibleVariants}
                  labels={{
                    title: tWarehouseStock("title"),
                    hint: tWarehouseStock("hint"),
                    unit: tWarehouseStock("unit"),
                    warehouse: tWarehouseStock("warehouse"),
                    quantity: tWarehouseStock("quantity"),
                    reserved: tWarehouseStock("reserved"),
                    available: tWarehouseStock("available"),
                    without: tWarehouseStock("without"),
                    withoutHint: tWarehouseStock("withoutHint"),
                    empty: tWarehouseStock("empty"),
                  }}
                />
              }
              locations={
                <StockByLocationTable
                  rows={stockRows}
                  reservations={reservationLines}
                  blocks={blockLines}
                  showSku={hasVisibleVariants}
                  locale={locale}
                  canOperate={canOperateStock}
                  branchId={activeBranchId}
                  labels={{
                    title: tStock("title"),
                    empty: activeBranchId ? tStock("empty") : tStock("noBranch"),
                    sku: tc("sku"),
                    location: tc("location"),
                    onHand: tList("onHand"),
                    available: tCommit("states.available"),
                    reserved: tCommit("states.reserved"),
                    blocked: tCommit("states.blocked"),
                    avgCost: tStock("avgCost"),
                    value: tStock("value"),
                    lastMovement: tStock("lastMovement"),
                    total: tStock("total"),
                  }}
                />
              }
            />
          )}
        </section>
      ) : null}
    </div>
  );

  return (
    <div className="mx-auto grid w-full max-w-[1200px] gap-5 p-4 md:p-6">
      <nav className="flex min-w-0 items-center gap-1.5 text-sm" aria-label={tCard("back")}>
        <Link
          href="/dashboard/warehouse/items"
          className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <ArrowLeft className="size-4" />
          {tCard("back")}
        </Link>
        <span className="text-muted-foreground/60">/</span>
        <span className="truncate font-mono text-[13px]">{product.sku}</span>
      </nav>

      <ProductCard
        detail={product}
        customFields={customFields}
        layout="page"
        headingId="product-card-title"
        canManage={canManage}
        canReadStock={canReadStock}
        canReadSuppliers={canReadCrmParties}
        branchName={branchName || null}
        editHref={editHref}
        stock={stockTab}
        groupControl={
          productGroups.length > 0 || product.group_id ? (
            <ProductGroupPicker
              productId={product.id}
              groupId={product.group_id}
              groups={productGroups}
              canManage={canManage}
            />
          ) : undefined
        }
      />

      {changesPage && (
        <section aria-labelledby="product-changes-title" className="grid gap-3">
          <h2 id="product-changes-title" className="text-base font-semibold">
            {tChanges("title")}
          </h2>
          <RecordChangeHistory
            tableName="inventory_products"
            recordId={product.id}
            initialEntries={changesPage.entries}
            initialNextBefore={changesPage.nextBefore}
          />
        </section>
      )}
    </div>
  );
}
