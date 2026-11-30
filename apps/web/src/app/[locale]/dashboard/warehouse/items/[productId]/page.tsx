import { InventoryImage } from "@/components/warehouse/inventory-image";
import type React from "react";
import { notFound } from "next/navigation";
import { ArrowLeft, ChevronDown, Edit, PackagePlus } from "lucide-react";
import { redirect, Link } from "@/i18n/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { checkPermission } from "@/lib/utils/permissions";
import {
  CRM_PARTIES_READ,
  WAREHOUSE_INVENTORY_OPERATE,
  WAREHOUSE_INVENTORY_READ,
  WAREHOUSE_PRODUCTS_MANAGE,
  WAREHOUSE_PRODUCTS_READ,
  WAREHOUSE_READ,
} from "@/lib/constants/permissions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { InventoryRichTextDisplay } from "../_components/inventory-rich-text";
import { loadDashboardContextV2 } from "@/server/loaders/v2/load-dashboard-context.v2";
import { createClient } from "@/utils/supabase/server";
import {
  InventoryProductsService,
  type InventoryCustomFieldDefinition,
  type InventoryProductImageRow,
  type InventoryProductVariantListRow,
} from "@/server/services/inventory-products.service";
import {
  WarehouseItemSuppliersService,
  type WarehouseItemSupplierRow,
} from "@/server/services/warehouse-item-suppliers.service";
import { InventoryReceivingService } from "@/server/services/inventory-receiving.service";
import { InventoryBalancesService } from "@/server/services/inventory-balances.service";
import { ProductHandlingCard, type RulePlacement } from "./_components/product-handling-card";
import { LocationFixedAssignmentsService } from "@/server/services/location-fixed-assignments.service";
import { GalleryAddContent, ProductGallery } from "../_components/product-gallery";
import { productGalleryImages } from "../_components/product-gallery-images";
import { ProductStockSummary } from "../_components/product-stock-summary";
import { ProductCodesSection } from "../_components/product-codes-section";
import { CopyTextButton } from "../_components/copy-text-button";
import { ProductGroupPicker } from "./_components/product-group-picker";
import { InventoryProductGroupsService } from "@/server/services/inventory-product-groups.service";
import { InventoryReservationsService } from "@/server/services/inventory-reservations.service";
import { InventoryBlocksService } from "@/server/services/inventory-blocks.service";
import { ItemStockActions } from "@/components/warehouse/stock-commitments";
import { StockByLocationTable } from "@/components/warehouse/stock-by-location-table";
import { WarehouseStockSection } from "@/components/warehouse/warehouse-stock-section";
import { WarehouseStockService } from "@/server/services/warehouse-stock.service";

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
    tDetail,
    tCrmSuppliers,
    tStock,
    tWarehouseStock,
    tCommit,
    tCard,
    tCodes,
  ] = await Promise.all([
    getLocale(),
    loadDashboardContextV2(),
    params,
    getTranslations("warehouseInventory.common"),
    getTranslations("warehouseInventory.list"),
    getTranslations("warehouseInventory.detail"),
    getTranslations("warehouseInventory.create.crmSuppliers"),
    getTranslations("warehouseInventory.detail.stockByLocation"),
    getTranslations("warehouseInventory.detail.warehouseStock"),
    getTranslations("modules.warehouse.stockCommitments"),
    getTranslations("warehouseInventory.card"),
    getTranslations("warehouseInventory.productCodes"),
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

  const supabase = await createClient();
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

  const [
    productResult,
    customFieldsResult,
    crmSuppliersResult,
    handlingResult,
    stockBundle,
    groupsResult,
  ] = await Promise.all([
    InventoryProductsService.getProductDetail(supabase, orgId, productId, activeBranchId),
    InventoryProductsService.listCustomFields(supabase, orgId),
    canReadCrmParties
      ? WarehouseItemSuppliersService.listByItem(supabase, orgId, productId)
      : Promise.resolve({ success: true as const, data: [] }),
    activeBranchId
      ? InventoryReceivingService.getProductSettings(supabase, activeBranchId, normalizedProductId)
      : Promise.resolve(null),
    stockPromise,
    InventoryProductGroupsService.list(supabase, orgId),
  ]);
  const rulePlacement =
    activeBranchId && handlingResult?.success
      ? await loadRulePlacement(supabase, orgId, activeBranchId, normalizedProductId)
      : null;
  const productGroups = groupsResult.success ? groupsResult.data : [];
  if (!productResult.success || !productResult.data) notFound();
  const product = productResult.data;
  const customFields = customFieldsResult.success ? customFieldsResult.data : [];
  const crmSuppliers = crmSuppliersResult.success ? crmSuppliersResult.data : [];
  const productCustomFieldRows = customFields
    .filter((field) => field.entity_type === "product")
    .map((field) => ({ field, value: product.custom_field_values[field.id] }))
    .filter((row) => row.value);
  const hasVisibleVariants = product.variant_count > 1;
  const handling = handlingResult?.success ? handlingResult.data : null;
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
    ? product.variants.map((variant) => {
        const stock = warehouseStockById.get(variant.id);
        return stock
          ? {
              variantId: variant.id,
              sku: variant.sku ?? null,
              rows: stock.rows,
              withoutWarehouse: stock.withoutWarehouse,
            }
          : null;
      })
    : [];
  const pl = locale === "pl";
  const statusLabels: Record<string, string> = {
    active: pl ? "Aktywny" : "Active",
    archived: pl ? "Archiwalny" : "Archived",
    discontinued: pl ? "Wycofany" : "Discontinued",
  };
  const typeLabels: Record<string, string> = {
    stocked: pl ? "Magazynowy" : "Stocked",
    consumable: pl ? "Eksploatacyjny" : "Consumable",
    service: pl ? "Usługa" : "Service",
    serialized: pl ? "Numerowany" : "Serialized",
    lot_tracked: pl ? "Śledzony partiami" : "Lot tracked",
    bundle: pl ? "Zestaw" : "Bundle",
  };

  const galleryImages = productGalleryImages(product.images, product.name);
  if (galleryImages.length === 0 && product.thumbnail_url) {
    galleryImages.push({ id: "thumbnail", url: product.thumbnail_url, alt: product.name });
  }
  const defaultVariant =
    product.variants.find((variant) => variant.is_default) ?? product.variants[0] ?? null;
  const groupLabel = (() => {
    const group = productGroups.find((item) => item.id === product.group_id);
    if (!group) return null;
    const parent = group.parent_id
      ? productGroups.find((item) => item.id === group.parent_id)
      : null;
    return parent ? `${parent.name} / ${group.name}` : group.name;
  })();
  const hasDimensions = !!(
    product.length_value ||
    product.width_value ||
    product.height_value ||
    product.weight_value
  );
  const dimensionsSummary = [
    product.length_value || product.width_value || product.height_value
      ? `${product.length_value ?? "–"} × ${product.width_value ?? "–"} × ${product.height_value ?? "–"} ${product.dimension_unit ?? ""}`.trim()
      : null,
    product.weight_value ? `${product.weight_value} ${product.weight_unit ?? ""}`.trim() : null,
  ]
    .filter(Boolean)
    .join(" · ");
  const hasAccounting = !!(
    product.sales_account_code ||
    product.purchase_account_code ||
    product.tax_code ||
    product.tax_rate_percent != null
  );
  const salesPrice = defaultVariant?.sales_price ?? null;
  const purchasePrice = defaultVariant?.purchase_price ?? null;
  const currency = defaultVariant?.price_currency ?? "PLN";
  const money = (value: number) =>
    new Intl.NumberFormat(pl ? "pl-PL" : "en-GB", { style: "currency", currency }).format(value);
  const branchName = context.app.activeBranch?.name ?? "";

  return (
    <div className="mx-auto grid w-full max-w-[1400px] gap-6 p-4 md:p-6">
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

      <header className="grid items-start gap-5 sm:grid-cols-[176px_minmax(0,1fr)] lg:grid-cols-[176px_minmax(0,1fr)_auto]">
        <ProductGallery
          images={galleryImages}
          name={product.name}
          add={
            canManage ? (
              <Link
                href={{
                  pathname: "/dashboard/warehouse/items/[productId]/edit",
                  params: { productId: product.id },
                }}
                className="rounded-md"
              >
                <GalleryAddContent />
              </Link>
            ) : undefined
          }
        />
        <div className="min-w-0 pt-1">
          <div className="flex items-center gap-1 text-muted-foreground">
            <span className="font-mono text-[13px]">
              {hasVisibleVariants
                ? tc("variantsCount", { count: product.variant_count })
                : product.sku}
            </span>
            {!hasVisibleVariants && product.sku ? (
              <CopyTextButton
                value={product.sku}
                label={tCard("copySku")}
                copiedText={tCard("skuCopied")}
              />
            ) : null}
          </div>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-balance md:text-[28px] md:leading-tight">
            {product.name}
          </h1>
          <div className="mt-3 flex flex-wrap items-center gap-1.5">
            <Badge
              variant="secondary"
              className={cn(
                "gap-1.5 rounded-full font-normal",
                product.status === "active" &&
                  "bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300"
              )}
            >
              {product.status === "active" ? (
                <span className="size-1.5 rounded-full bg-current" aria-hidden />
              ) : null}
              {statusLabels[product.status] ?? product.status}
            </Badge>
            <Badge variant="secondary" className="rounded-full font-normal">
              {typeLabels[product.product_type] ?? product.product_type.replace("_", " ")}
            </Badge>
            {product.brand_name ? (
              <Badge variant="secondary" className="rounded-full font-normal">
                {product.brand_name}
              </Badge>
            ) : null}
            {groupLabel ? (
              <Badge variant="secondary" className="rounded-full font-normal">
                {groupLabel}
              </Badge>
            ) : null}
            <span className="px-1 text-sm text-muted-foreground">{product.unit_code}</span>
          </div>
        </div>
        {canManage ? (
          <div className="flex gap-2 sm:col-span-2 lg:col-span-1 lg:justify-end">
            <Button asChild variant="outline">
              <Link
                href={{
                  pathname: "/dashboard/warehouse/items/[productId]/edit",
                  params: { productId: product.id },
                }}
              >
                <Edit className="mr-2 h-4 w-4" />
                {tCard("edit")}
              </Link>
            </Button>
          </div>
        ) : null}
      </header>

      {activeBranchId && handling && (
        <ProductHandlingCard
          productId={product.id}
          branchId={activeBranchId}
          branchName={branchName}
          handlingMode={handling.handlingMode}
          defaultLocationId={handling.defaultLocationId}
          canManage={canManage}
          rulePlacement={rulePlacement}
        />
      )}

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="grid min-w-0 gap-6">
          {canReadStock ? (
            <section
              className="grid gap-4 rounded-lg border p-4 md:p-5"
              data-testid="stock-by-location"
            >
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
              <ProductStockSummary
                onHand={product.on_hand_quantity}
                available={product.available_quantity}
                reserved={product.reserved_total_quantity}
                blocked={product.blocked_quantity}
                unit={product.unit_code}
                labels={{
                  onHand: tCard("onHand"),
                  available: tCard("available"),
                  reserved: tCard("reserved"),
                  blocked: tCard("blocked"),
                }}
              />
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
              )}
            </section>
          ) : null}

          <WarehouseStockSection
            variants={warehouseStock.filter((v): v is NonNullable<typeof v> => v !== null)}
            showSku={hasVisibleVariants}
            labels={{
              title: tWarehouseStock("title"),
              hint: tWarehouseStock("hint"),
              unit: tWarehouseStock("unit"),
              warehouse: tWarehouseStock("warehouse"),
              quantity: tWarehouseStock("quantity"),
              without: tWarehouseStock("without"),
              withoutHint: tWarehouseStock("withoutHint"),
            }}
          />

          {hasVisibleVariants ? (
            <section className="grid gap-4 rounded-lg border p-4 md:p-5">
              <h2 className="text-base font-semibold">{tCard("variants")}</h2>
              <div className="overflow-hidden rounded-md border">
                {product.variants.map((variant) => (
                  <VariantProfileRow
                    key={variant.id}
                    variant={variant}
                    images={product.images.filter((image) => image.variant_id === variant.id)}
                    customFields={customFields}
                    unitCode={product.unit_code}
                    labels={{
                      onHand: tList("onHand"),
                      available: tList("available"),
                      reorder: tDetail("reorderPoint"),
                      status: tc("status"),
                      barcode: tc("barcode"),
                      purchase: tDetail("purchase"),
                      sales: tDetail("sales"),
                      attributes: tc("attributes"),
                      notSet: tc("notSet"),
                      availableSuffix: (quantity: number | string) =>
                        tc("availableSuffix", { quantity, unit: product.unit_code }),
                      noAttributes: tc("noAttributes"),
                    }}
                  />
                ))}
              </div>
            </section>
          ) : null}

          {canReadCrmParties ? (
            <CrmSuppliersDetailSection
              suppliers={crmSuppliers}
              title={tCrmSuppliers("title")}
              empty={tCrmSuppliers("empty")}
              primary={tCrmSuppliers("primary")}
              noSku={tCrmSuppliers("noSku")}
              leadTime={(count) => tCrmSuppliers("leadTimeValue", { count })}
              moq={(value) => tCrmSuppliers("moqValue", { value })}
              price={(value, currency) => tCrmSuppliers("priceValue", { value, currency })}
            />
          ) : null}

          <section className="rounded-lg border p-4 md:p-5">
            <h2 className="mb-3 text-base font-semibold">{tCard("description")}</h2>
            <InventoryRichTextDisplay value={product.description} emptyText={tc("noDescription")} />
          </section>
        </div>

        <aside className="divide-y rounded-lg border lg:sticky lg:top-4">
          <AsideSection title={tCard("details")}>
            <dl>
              <Prop label={tCard("type")}>
                {typeLabels[product.product_type] ?? product.product_type.replace("_", " ")}
              </Prop>
              <Prop label={tCard("unit")}>{product.unit_code}</Prop>
              {product.brand_name ? <Prop label={tCard("brand")}>{product.brand_name}</Prop> : null}
              {product.manufacturer_name ? (
                <Prop label={tCard("manufacturer")}>{product.manufacturer_name}</Prop>
              ) : null}
              {productGroups.length > 0 || product.group_id ? (
                <Prop label={tCard("group")}>
                  <ProductGroupPicker
                    productId={product.id}
                    groupId={product.group_id}
                    groups={productGroups}
                    canManage={canManage}
                  />
                </Prop>
              ) : null}
              {product.tags.length > 0 ? (
                <Prop label={tCard("tags")}>
                  <span className="flex flex-wrap gap-1">
                    {product.tags.map((tag) => (
                      <Badge key={tag} variant="secondary" className="rounded-md font-normal">
                        {tag}
                      </Badge>
                    ))}
                  </span>
                </Prop>
              ) : null}
              <Prop label={tCard("returnable")}>
                {product.returnable ? tCard("yes") : tCard("no")}
              </Prop>
            </dl>
          </AsideSection>

          {!hasVisibleVariants && (salesPrice != null || purchasePrice != null) ? (
            <AsideSection title={tCard("prices")}>
              <dl>
                {salesPrice != null ? (
                  <Prop label={tCard("salesPrice")}>{money(salesPrice)}</Prop>
                ) : null}
                {salesPrice != null && product.tax_rate_percent != null ? (
                  <Prop label={tCard("vat")}>
                    {product.tax_rate_percent}% ·{" "}
                    {money(salesPrice * (1 + product.tax_rate_percent / 100))}
                  </Prop>
                ) : null}
                {purchasePrice != null ? (
                  <Prop label={tCard("purchasePrice")}>{money(purchasePrice)}</Prop>
                ) : null}
              </dl>
            </AsideSection>
          ) : null}

          <AsideSection title={tCodes("title")}>
            <ProductCodesSection
              productId={product.id}
              sku={product.sku}
              variants={product.variants}
              codes={product.codes}
              canManage={canManage}
            />
          </AsideSection>

          <Fold title={tCard("unitConversions")} summary={String(product.unit_conversions.length)}>
            {product.unit_conversions.length > 0 ? (
              <ul className="grid gap-1.5 text-sm">
                {product.unit_conversions.map((conversion) => (
                  <li key={conversion.id}>
                    1 {conversion.from_unit_code || conversion.from_unit_id} = {conversion.factor}{" "}
                    {conversion.to_unit_code || conversion.to_unit_id}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">{tDetail("noProductConversions")}</p>
            )}
          </Fold>

          {hasDimensions ? (
            <Fold title={tCard("dimensions")} summary={dimensionsSummary}>
              <dl>
                {product.length_value || product.width_value || product.height_value ? (
                  <Prop label={tCard("size")}>
                    {product.length_value ?? "–"} × {product.width_value ?? "–"} ×{" "}
                    {product.height_value ?? "–"} {product.dimension_unit ?? ""}
                  </Prop>
                ) : null}
                {product.weight_value ? (
                  <Prop label={tCard("weight")}>
                    {product.weight_value} {product.weight_unit ?? ""}
                  </Prop>
                ) : null}
              </dl>
            </Fold>
          ) : null}

          {productCustomFieldRows.length > 0 ? (
            <Fold title={tCard("customFields")} summary={String(productCustomFieldRows.length)}>
              <dl>
                {productCustomFieldRows.map(({ field, value }) => (
                  <Prop key={field.id} label={field.name}>
                    {value}
                  </Prop>
                ))}
              </dl>
            </Fold>
          ) : null}

          {hasAccounting ? (
            <Fold title={tCard("accounting")}>
              <dl>
                <Prop label={tDetail("salesAccount")}>
                  {product.sales_account_code ?? tc("notSet")}
                </Prop>
                <Prop label={tDetail("purchaseAccount")}>
                  {product.purchase_account_code ?? tc("notSet")}
                </Prop>
                <Prop label={tDetail("taxCode")}>{product.tax_code ?? tc("notSet")}</Prop>
                <Prop label={tDetail("taxRate")}>
                  {product.tax_rate_percent == null ? tc("notSet") : `${product.tax_rate_percent}%`}
                </Prop>
              </dl>
            </Fold>
          ) : null}
        </aside>
      </div>
    </div>
  );
}

function AsideSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="px-4 py-4 md:px-5">
      <h2 className="mb-2 text-sm font-semibold">{title}</h2>
      {children}
    </section>
  );
}

function Fold({
  title,
  summary,
  children,
}: {
  title: string;
  summary?: string;
  children: React.ReactNode;
}) {
  return (
    <details className="group px-4 md:px-5">
      <summary className="flex cursor-pointer list-none items-center gap-3 py-3.5 text-sm font-semibold [&::-webkit-details-marker]:hidden">
        <span className="flex-1">{title}</span>
        {summary ? (
          <span className="truncate text-xs font-normal text-muted-foreground">{summary}</span>
        ) : null}
        <ChevronDown className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" />
      </summary>
      <div className="pb-4">{children}</div>
    </details>
  );
}

function Prop({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[minmax(6.5rem,0.8fr)_minmax(0,1.2fr)] items-baseline gap-3 py-1.5 text-sm">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  );
}

function CrmSuppliersDetailSection({
  suppliers,
  title,
  empty,
  primary,
  noSku,
  leadTime,
  moq,
  price,
}: {
  suppliers: WarehouseItemSupplierRow[];
  title: string;
  empty: string;
  primary: string;
  noSku: string;
  leadTime: (count: number) => string;
  moq: (value: number) => string;
  price: (value: number, currency: string) => string;
}) {
  return (
    <section className="rounded-md border p-4">
      <h2 className="text-lg font-medium">{title}</h2>
      <div className="mt-3 space-y-2">
        {suppliers.length === 0 ? (
          <p className="text-sm text-muted-foreground">{empty}</p>
        ) : (
          suppliers.map((supplier) => (
            <div key={supplier.id} className="rounded-md border p-3 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">
                  {supplier.counterparty_number ? `${supplier.counterparty_number} - ` : ""}
                  {supplier.supplier_name ?? supplier.party_id}
                </span>
                {supplier.is_primary ? <Badge>{primary}</Badge> : null}
              </div>
              <p className="mt-1 text-xs text-muted-foreground">{supplier.supplier_sku ?? noSku}</p>
              <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
                {supplier.lead_time_days !== null ? (
                  <span>{leadTime(supplier.lead_time_days)}</span>
                ) : null}
                {supplier.minimum_order_quantity !== null ? (
                  <span>{moq(supplier.minimum_order_quantity)}</span>
                ) : null}
                {supplier.purchase_price !== null ? (
                  <span>{price(supplier.purchase_price, supplier.currency_code ?? "")}</span>
                ) : null}
              </div>
            </div>
          ))
        )}
      </div>
    </section>
  );
}

function Info({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div>
      <p className="text-xs font-semibold uppercase text-muted-foreground">{label}</p>
      <div className="mt-1 text-sm">{value}</div>
    </div>
  );
}

function VariantProfileRow({
  variant,
  images,
  customFields,
  unitCode,
  labels,
}: {
  variant: InventoryProductVariantListRow;
  images: InventoryProductImageRow[];
  customFields: InventoryCustomFieldDefinition[];
  unitCode: string;
  labels: {
    onHand: string;
    available: string;
    reorder: string;
    status: string;
    barcode: string;
    purchase: string;
    sales: string;
    attributes: string;
    notSet: string;
    availableSuffix: (quantity: number | string) => string;
    noAttributes: string;
  };
}) {
  const customFieldRows = customFields
    .filter((field) => field.entity_type === "variant")
    .map((field) => ({ field, value: variant.custom_field_values[field.id] }))
    .filter((row) => row.value);
  return (
    <details className="group border-b last:border-b-0">
      <summary className="grid cursor-pointer list-none grid-cols-[48px_1fr_auto] items-center gap-3 px-4 py-3 text-sm hover:bg-muted/40">
        <VariantThumb src={variant.thumbnail_url} />
        <span className="min-w-0">
          <span className="block truncate font-medium">{variant.name}</span>
          <span className="block truncate text-xs text-muted-foreground">{variant.sku}</span>
          <VariantOptions variant={variant} className="mt-1" emptyLabel={labels.noAttributes} />
        </span>
        <span className="text-right text-xs text-muted-foreground">
          {labels.availableSuffix(variant.available_quantity)}
        </span>
      </summary>
      <div className="grid gap-4 border-t bg-muted/20 p-4 md:grid-cols-[220px_minmax(0,1fr)]">
        <VariantGallery images={images} fallback={variant.thumbnail_url} />
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Info label={labels.onHand} value={`${variant.on_hand_quantity} ${unitCode}`} />
          <Info label={labels.available} value={`${variant.available_quantity} ${unitCode}`} />
          <Info label={labels.reorder} value={variant.reorder_point ?? labels.notSet} />
          <Info label={labels.status} value={variant.status} />
          <Info label={labels.barcode} value={variant.barcode ?? labels.notSet} />
          <Info
            label={labels.purchase}
            value={formatVariantPrice(variant, "purchase_price", labels.notSet)}
          />
          <Info
            label={labels.sales}
            value={formatVariantPrice(variant, "sales_price", labels.notSet)}
          />
          <Info
            label={labels.attributes}
            value={
              variant.option_values.length > 0
                ? variant.option_values
                    .map((option) => `${option.option_group_name}: ${option.value}`)
                    .join(", ")
                : labels.notSet
            }
          />
          {customFieldRows.map(({ field, value }) => (
            <Info key={field.id} label={field.name} value={value} />
          ))}
        </div>
      </div>
    </details>
  );
}

function VariantThumb({ src }: { src: string | null }) {
  return (
    <span className="grid h-10 w-10 shrink-0 place-items-center overflow-hidden rounded border bg-muted">
      {src ? (
        <InventoryImage
          src={src}
          variant="thumb"
          width={40}
          height={40}
          className="h-full w-full object-cover"
        />
      ) : (
        <PackagePlus className="h-4 w-4 text-muted-foreground" />
      )}
    </span>
  );
}

function VariantOptions({
  variant,
  className,
  emptyLabel,
}: {
  variant: InventoryProductVariantListRow;
  className?: string;
  emptyLabel: string;
}) {
  if (variant.option_values.length === 0) {
    return <span className={cn("text-xs text-muted-foreground", className)}>{emptyLabel}</span>;
  }

  return (
    <span className={cn("flex flex-wrap gap-1", className)}>
      {variant.option_values.map((option) => (
        <span
          key={`${variant.id}-${option.option_group_id}`}
          className="rounded border bg-background px-1.5 py-0.5 text-[11px] text-muted-foreground"
        >
          {option.option_group_name}: <span className="text-foreground">{option.value}</span>
        </span>
      ))}
    </span>
  );
}

function VariantGallery({
  images,
  fallback,
}: {
  images: InventoryProductImageRow[];
  fallback: string | null;
}) {
  const urls = images
    .map((image) => image.public_url ?? image.storage_path)
    .filter((url): url is string => Boolean(url));
  const primary = urls[0] ?? fallback;

  return (
    <div className="grid gap-2">
      <div className="grid aspect-square max-h-56 place-items-center overflow-hidden rounded-md border bg-background">
        {primary ? (
          <InventoryImage
            src={primary}
            variant="card"
            width={220}
            height={220}
            className="h-full w-full object-cover"
          />
        ) : (
          <PackagePlus className="h-8 w-8 text-muted-foreground" />
        )}
      </div>
      {urls.length > 1 ? (
        <div className="flex flex-wrap gap-1.5">
          {urls.slice(0, 8).map((url) => (
            <InventoryImage
              key={url}
              src={url}
              variant="thumb"
              width={36}
              height={36}
              className="h-9 w-9 rounded border object-cover"
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}

function formatVariantPrice(
  variant: InventoryProductVariantListRow,
  key: "purchase_price" | "sales_price",
  emptyLabel: string
) {
  const value = variant[key];
  if (value == null) return emptyLabel;
  return `${value} ${variant.price_currency ?? ""}`.trim();
}

/**
 * The fixed place a location rule gives this product in the branch: a rule
 * for the product itself, else for its group or main group. Null when there
 * is none or it cannot be read (the card then simply shows no hint).
 */
async function loadRulePlacement(
  supabase: Awaited<ReturnType<typeof createClient>>,
  orgId: string,
  branchId: string,
  productId: string
): Promise<RulePlacement | null> {
  const placements = await LocationFixedAssignmentsService.placementsForProducts(
    supabase,
    orgId,
    branchId,
    [productId]
  );
  const placement = placements.success ? placements.data[productId] : undefined;
  if (!placement) return null;
  const [locationResult, groupResult] = await Promise.all([
    supabase
      .from("warehouse_locations")
      .select("code, name")
      .eq("organization_id", orgId)
      .eq("id", placement.locationId)
      .is("deleted_at", null)
      .maybeSingle(),
    placement.groupId
      ? supabase
          .from("inventory_product_groups")
          .select("name")
          .eq("organization_id", orgId)
          .eq("id", placement.groupId)
          .maybeSingle()
      : Promise.resolve({ data: null, error: null }),
  ]);
  const location = locationResult.data as { code: string | null; name: string | null } | null;
  if (locationResult.error || !location) return null;
  const label =
    location.code && location.name
      ? `${location.code} · ${location.name}`
      : (location.code ?? location.name ?? "—");
  return {
    location: label,
    via: placement.via,
    groupName: (groupResult.data as { name: string } | null)?.name ?? null,
  };
}
