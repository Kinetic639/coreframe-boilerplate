import { InventoryImage } from "@/components/warehouse/inventory-image";
import type React from "react";
import { notFound } from "next/navigation";
import { ArrowLeft, Edit, PackagePlus } from "lucide-react";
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
import { ProductHandlingCard } from "./_components/product-handling-card";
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
    tGroups,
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
    getTranslations("warehouseInventory.productGroups"),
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
  const productGroups = groupsResult.success ? groupsResult.data : [];
  if (!productResult.success || !productResult.data) notFound();
  const product = productResult.data;
  const customFields = customFieldsResult.success ? customFieldsResult.data : [];
  const crmSuppliers = crmSuppliersResult.success ? crmSuppliersResult.data : [];
  const productCustomFieldRows = customFields
    .filter((field) => field.entity_type === "product")
    .map((field) => ({ field, value: product.custom_field_values[field.id] }))
    .filter((row) => row.value);
  const productImages = product.images.filter((image) => !image.variant_id);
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

  return (
    <div className="mx-auto grid w-full max-w-7xl gap-6 p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="mb-2 flex items-center gap-2">
            <Button asChild type="button" variant="ghost" size="sm">
              <Link href="/dashboard/warehouse/items">
                <ArrowLeft className="mr-2 h-4 w-4" />
                {tc("products")}
              </Link>
            </Button>
          </div>
          <h1 className="text-2xl font-semibold">{product.name}</h1>
          <p className="text-sm text-muted-foreground">
            {hasVisibleVariants
              ? tc("variantsCount", { count: product.variant_count })
              : product.sku}
          </p>
        </div>
        {canManage ? (
          <Button asChild>
            <Link
              href={{
                pathname: "/dashboard/warehouse/items/[productId]/edit",
                params: { productId: product.id },
              }}
            >
              <Edit className="mr-2 h-4 w-4" />
              {tc("edit")}
            </Link>
          </Button>
        ) : null}
      </div>

      {activeBranchId && handling && (
        <ProductHandlingCard
          productId={product.id}
          branchId={activeBranchId}
          branchName={context.app.activeBranch?.name ?? ""}
          handlingMode={handling.handlingMode}
          defaultLocationId={handling.defaultLocationId}
          canManage={canManage}
        />
      )}

      <section className="grid items-start gap-4 lg:grid-cols-[minmax(220px,320px)_minmax(0,1fr)]">
        <div className="grid min-w-0 gap-3">
          <div className="grid aspect-square max-h-80 place-items-center overflow-hidden rounded-md border bg-muted/30">
            {product.thumbnail_url ? (
              <InventoryImage
                src={product.thumbnail_url}
                variant="card"
                width={320}
                height={320}
                eager
                className="h-full w-full rounded-md object-cover"
              />
            ) : (
              <PackagePlus className="h-10 w-10 text-muted-foreground" />
            )}
          </div>
          {productImages.length > 1 ? (
            <div className="flex flex-wrap gap-2">
              {productImages.map((image) => {
                const url = image.public_url ?? image.storage_path;
                return url ? (
                  <InventoryImage
                    key={image.id}
                    src={url}
                    variant="thumb"
                    width={56}
                    height={56}
                    className="h-14 w-14 rounded-md border object-cover"
                  />
                ) : null;
              })}
            </div>
          ) : null}
        </div>

        <div className="grid min-w-0 gap-4">
          <div className="grid gap-3 rounded-md border p-4 sm:grid-cols-3">
            <Info
              label={tc("status")}
              value={<Badge>{statusLabels[product.status] ?? product.status}</Badge>}
            />
            <Info
              label={tc("type")}
              value={typeLabels[product.product_type] ?? product.product_type.replace("_", " ")}
            />
            <Info label={tc("unit")} value={product.unit_code} />
            {productGroups.length > 0 || product.group_id ? (
              <Info
                label={tGroups("productGroup")}
                value={
                  <ProductGroupPicker
                    productId={product.id}
                    groupId={product.group_id}
                    groups={productGroups}
                    canManage={canManage}
                  />
                }
              />
            ) : null}
            <Info
              label={tList("onHand")}
              value={`${product.on_hand_quantity} ${product.unit_code}`}
            />
            <Info
              label={tList("available")}
              value={`${product.available_quantity} ${product.unit_code}`}
            />
            {hasVisibleVariants ? (
              <Info label={tc("variants")} value={product.variant_count} />
            ) : null}
          </div>

          <div className="grid gap-3 rounded-md border p-4 sm:grid-cols-2">
            <Info label={tDetail("brand")} value={product.brand_name ?? tc("notSet")} />
            <Info
              label={tDetail("manufacturer")}
              value={product.manufacturer_name ?? tc("notSet")}
            />
            <Info
              label={tDetail("salesAccount")}
              value={product.sales_account_code ?? tc("notSet")}
            />
            <Info
              label={tDetail("purchaseAccount")}
              value={product.purchase_account_code ?? tc("notSet")}
            />
            <Info label={tDetail("taxCode")} value={product.tax_code ?? tc("notSet")} />
            <Info
              label={tDetail("taxRate")}
              value={
                product.tax_rate_percent == null ? tc("notSet") : `${product.tax_rate_percent}%`
              }
            />
            <Info
              label={tDetail("dimensions")}
              value={
                product.length_value || product.width_value || product.height_value
                  ? `${product.length_value ?? "-"} x ${product.width_value ?? "-"} x ${product.height_value ?? "-"} ${product.dimension_unit ?? ""}`
                  : tc("notSet")
              }
            />
            <Info
              label={tDetail("weight")}
              value={
                product.weight_value
                  ? `${product.weight_value} ${product.weight_unit ?? ""}`
                  : tc("notSet")
              }
            />
          </div>

          <div className="rounded-md border p-4">
            <p className="mb-2 text-xs font-semibold uppercase text-muted-foreground">
              {tc("description")}
            </p>
            <InventoryRichTextDisplay value={product.description} emptyText={tc("noDescription")} />
            {product.tags.length > 0 ? (
              <div className="mt-3 flex flex-wrap gap-1.5">
                {product.tags.map((tag) => (
                  <Badge key={tag} variant="secondary" className="rounded-md text-xs">
                    {tag}
                  </Badge>
                ))}
              </div>
            ) : null}
          </div>

          {productCustomFieldRows.length > 0 ? (
            <div className="grid gap-3 rounded-md border p-4 sm:grid-cols-2">
              {productCustomFieldRows.map(({ field, value }) => (
                <Info key={field.id} label={field.name} value={value} />
              ))}
            </div>
          ) : null}

          <div className="grid gap-4 md:grid-cols-2">
            <DescriptionCard
              title={tDetail("salesDescription")}
              value={product.sales_description}
              emptyText={tc("notSet")}
            />
            <DescriptionCard
              title={tDetail("purchaseDescription")}
              value={product.purchase_description}
              emptyText={tc("notSet")}
            />
          </div>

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
        </div>
      </section>

      {hasVisibleVariants ? (
        <section className="grid gap-4 rounded-md border p-4">
          <h2 className="text-lg font-medium">{tc("variants")}</h2>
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

      {canReadStock ? (
        <section className="grid gap-3 rounded-md border p-4" data-testid="stock-by-location">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-lg font-medium">{tStock("title")}</h2>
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

      <section className="grid gap-4 rounded-md border p-4">
        <h2 className="text-lg font-medium">{tDetail("unitConversions")}</h2>
        {product.unit_conversions.length > 0 ? (
          <div className="grid gap-2">
            {product.unit_conversions.map((conversion) => (
              <div key={conversion.id} className="rounded-md bg-muted/30 px-3 py-2 text-sm">
                1 {conversion.from_unit_code || conversion.from_unit_id} = {conversion.factor}{" "}
                {conversion.to_unit_code || conversion.to_unit_id}
                <span className="ml-2 text-xs text-muted-foreground">
                  {conversion.rounding_mode.replace("_", " ")}
                </span>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">{tDetail("noProductConversions")}</p>
        )}
      </section>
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

function DescriptionCard({
  title,
  value,
  emptyText,
}: {
  title: string;
  value: string | null;
  emptyText: string;
}) {
  return (
    <div className="rounded-md border p-4">
      <p className="mb-2 text-xs font-semibold uppercase text-muted-foreground">{title}</p>
      <InventoryRichTextDisplay value={value} emptyText={emptyText} />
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
