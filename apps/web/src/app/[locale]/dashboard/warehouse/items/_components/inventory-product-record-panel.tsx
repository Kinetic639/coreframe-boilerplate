"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Maximize2, Pencil, X } from "lucide-react";
import { ItemStockPanel } from "@/components/warehouse/item-stock-panel";
import type {
  InventoryCustomFieldDefinition,
  InventoryProductListRow,
} from "@/lib/warehouse/inventory-types";
import { cn } from "@/lib/utils";
import { InventoryRichTextDisplay } from "./inventory-rich-text";
import { productDetailQuery, type ProductsScope } from "./inventory-product-query";
import type { ProductState } from "./inventory-products-state";
import { ProductStatus, ProductThumbnail } from "./inventory-products-table";
import { useState } from "react";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import type { InventoryProductDetail } from "@/lib/warehouse/inventory-types";
import {
  GalleryAddContent,
  GalleryThumbnails,
  ProductGallery,
  productGalleryImages,
} from "./product-gallery";
import { ProductStockSummary } from "./product-stock-summary";
import { ProductCodesSection } from "./product-codes-section";
import { CopyTextButton } from "./copy-text-button";

function DetailProperty({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[minmax(8rem,0.8fr)_minmax(0,1.2fr)] gap-4 border-b py-2.5 text-sm last:border-b-0">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words font-medium">{children}</dd>
    </div>
  );
}

/**
 * While the card comes: what the list's row already knows (name, SKU,
 * quantities) at once, the rest as placeholders.
 */
function PanelLoading({
  labels,
  row,
}: {
  labels: Record<string, string>;
  row: InventoryProductListRow | null;
}) {
  if (row) {
    return (
      <div className="flex flex-1 flex-col" aria-label={labels.preview} aria-busy="true">
        <div className="flex items-start gap-4 px-5 py-5">
          <ProductThumbnail src={row.thumbnail_url} size={64} />
          <div className="min-w-0 pt-0.5">
            <h2 id="inventory-product-panel-title" className="text-xl font-semibold tracking-tight">
              {row.name}
            </h2>
            <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <span className="font-mono">{row.sku || labels.noSku}</span>
              <ProductStatus value={row.status} label={labels[row.status] ?? row.status} />
            </div>
          </div>
        </div>
        <dl className="grid grid-cols-3 border-y bg-border">
          {[
            [labels.onHand, row.on_hand_quantity],
            [labels.available, row.available_quantity],
            [labels.reserved, row.reserved_total_quantity],
          ].map(([label, value]) => (
            <div key={label} className="min-w-0 bg-background px-4 py-3.5">
              <dt className="truncate text-[11px] text-muted-foreground">{label}</dt>
              <dd className="mt-1 text-xl font-semibold tabular-nums">
                {value}{" "}
                <small className="text-xs font-normal text-muted-foreground">{row.unit_code}</small>
              </dd>
            </div>
          ))}
        </dl>
        <div className="space-y-3 p-5">
          {[0, 1, 2, 3].map((key) => (
            <div key={key} className="h-4 animate-pulse rounded bg-muted" />
          ))}
        </div>
      </div>
    );
  }
  return (
    <div className="flex flex-1 flex-col" aria-label={labels.preview} aria-busy="true">
      <div className="flex gap-4 p-5">
        <div className="size-16 animate-pulse rounded-lg bg-muted" />
        <div className="flex-1 space-y-2 pt-1">
          <div className="h-5 w-2/3 animate-pulse rounded bg-muted" />
          <div className="h-3 w-1/3 animate-pulse rounded bg-muted" />
        </div>
      </div>
      <div className="grid grid-cols-3 gap-px border-y bg-border">
        {[0, 1, 2].map((key) => (
          <div key={key} className="space-y-2 bg-background p-4">
            <div className="h-3 w-16 animate-pulse rounded bg-muted" />
            <div className="h-7 w-20 animate-pulse rounded bg-muted" />
          </div>
        ))}
      </div>
    </div>
  );
}

export function ProductRecordPanel({
  selectionId,
  row,
  scope,
  tab,
  labels,
  customFields,
  canManageProducts,
  canReadStock,
  fullPath,
  editPath,
  onClose,
  onTabChange,
}: {
  selectionId: string;
  /** The list's row of this product, shown while its card comes. */
  row: InventoryProductListRow | null;
  scope: ProductsScope;
  tab: ProductState["tab"];
  labels: Record<string, string>;
  customFields: InventoryCustomFieldDefinition[];
  canManageProducts: boolean;
  canReadStock: boolean;
  fullPath: string;
  editPath: string;
  onClose: () => void;
  onTabChange: (tab: ProductState["tab"]) => void;
}) {
  const productId = selectionId.split("::")[0];
  const query = useQuery(productDetailQuery(scope, productId));
  const detail = query.data;
  const activeTab = tab === "stock" && !canReadStock ? "info" : tab;
  const tabs = [
    { key: "info" as const, label: labels.info },
    {
      key: "variants" as const,
      label: `${labels.variants}${detail ? ` (${detail.variants.length})` : ""}`,
    },
    ...(canReadStock ? [{ key: "stock" as const, label: labels.stock }] : []),
  ];

  return (
    <aside
      aria-labelledby="inventory-product-panel-title"
      className="dt-list-panel fixed inset-y-0 right-0 z-[var(--z-modal)] flex w-full max-w-xl flex-col overflow-hidden border-l bg-background shadow-2xl xl:static xl:z-auto xl:min-w-0 xl:flex-1 xl:max-w-none xl:shadow-none"
    >
      <header className="flex h-12 shrink-0 items-center gap-2 border-b px-4">
        <button
          type="button"
          onClick={onClose}
          className="inline-flex items-center gap-2 rounded-md px-2 py-1.5 text-sm text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <X className="size-4" />
          <span>{labels.title}</span>
        </button>
        <span className="text-muted-foreground/50">/</span>
        <span className="text-sm text-muted-foreground">{labels.preview}</span>
      </header>

      {query.isPending ? <PanelLoading labels={labels} row={row} /> : null}
      {query.isError ? (
        <div className="grid flex-1 place-items-center p-8 text-center text-sm">
          <div>
            <p className="text-destructive">{query.error.message}</p>
            <button className="mt-3 underline" type="button" onClick={() => query.refetch()}>
              {labels.retry}
            </button>
          </div>
        </div>
      ) : null}
      {detail ? (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <PanelTop
            detail={detail}
            labels={labels}
            canManageProducts={canManageProducts}
            fullPath={fullPath}
            editPath={editPath}
          />

          <nav className="flex gap-6 border-b px-5" aria-label={labels.sections}>
            {tabs.map((tab) => (
              <button
                key={tab.key}
                type="button"
                onClick={() => onTabChange(tab.key)}
                className={cn(
                  "border-b-2 px-0 py-3 text-sm",
                  activeTab === tab.key
                    ? "border-primary font-medium text-foreground"
                    : "border-transparent text-muted-foreground hover:text-foreground"
                )}
              >
                {tab.label}
              </button>
            ))}
          </nav>

          {activeTab === "info" ? (
            <div className="surface-stack grid items-start gap-4 p-5 2xl:grid-cols-2">
              <section>
                <h3 className="mb-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                  {labels.info}
                </h3>
                <dl>
                  <DetailProperty label={labels.sku}>{detail.sku || "—"}</DetailProperty>
                  <DetailProperty label={labels.type}>
                    {labels[detail.product_type] ?? detail.product_type}
                  </DetailProperty>
                  <DetailProperty label={labels.unit}>{detail.unit_code}</DetailProperty>
                  <DetailProperty label={labels.brand}>{detail.brand_name || "—"}</DetailProperty>
                  <DetailProperty label={labels.manufacturer}>
                    {detail.manufacturer_name || "—"}
                  </DetailProperty>
                  <DetailProperty label={labels.returnable}>
                    {detail.returnable ? labels.yes : labels.no}
                  </DetailProperty>
                  {customFields
                    .filter((field) => detail.custom_field_values[field.id])
                    .map((field) => (
                      <DetailProperty key={field.id} label={field.name}>
                        {detail.custom_field_values[field.id]}
                      </DetailProperty>
                    ))}
                </dl>
              </section>
              <section>
                <h3 className="mb-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                  {labels.description}
                </h3>
                <div className="text-sm text-muted-foreground">
                  <InventoryRichTextDisplay value={detail.description} emptyText="—" />
                </div>
              </section>
              <section>
                <h3 className="mb-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                  {labels.codes}
                </h3>
                <ProductCodesSection
                  productId={detail.id}
                  sku={detail.sku}
                  variants={detail.variants}
                  codes={detail.codes ?? []}
                  canManage={canManageProducts}
                />
              </section>
            </div>
          ) : null}

          {activeTab === "variants" ? (
            <div className="divide-y">
              {detail.variants.map((variant) => (
                <div
                  key={variant.id}
                  className="grid grid-cols-[1fr_auto_auto] items-center gap-4 px-5 py-3 text-sm"
                >
                  <div className="min-w-0">
                    <strong className="block truncate font-medium">{variant.name}</strong>
                    <span className="font-mono text-xs text-muted-foreground">{variant.sku}</span>
                  </div>
                  <ProductStatus
                    value={variant.status}
                    label={labels[variant.status] ?? variant.status}
                  />
                  <span className="tabular-nums">
                    {variant.available_quantity} {detail.unit_code}
                  </span>
                </div>
              ))}
            </div>
          ) : null}

          {activeTab === "stock" && canReadStock ? (
            <div className="space-y-4 p-5">
              <ItemStockPanel productId={detail.id} showSku={detail.variant_count > 1} />
            </div>
          ) : null}
        </div>
      ) : null}
    </aside>
  );
}

/**
 * The panel's top: the photo on the left; SKU, name, badges and prices on the
 * right, exactly as tall as the photo. Below them the thumbnails and the
 * actions share one row, the full card behind an icon button.
 */
function PanelTop({
  detail,
  labels,
  canManageProducts,
  fullPath,
  editPath,
}: {
  detail: InventoryProductDetail;
  labels: Record<string, string>;
  canManageProducts: boolean;
  fullPath: string;
  editPath: string;
}) {
  const [imageIndex, setImageIndex] = useState(0);
  const images = productGalleryImages(detail.images, detail.name);
  if (images.length === 0 && detail.thumbnail_url) {
    images.push({ id: "thumbnail", url: detail.thumbnail_url, alt: detail.name });
  }
  const variant = detail.variants.find((item) => item.is_default) ?? detail.variants[0] ?? null;
  const single = detail.variant_count <= 1;
  const currency = variant?.price_currency ?? "PLN";
  const money = (value: number) =>
    new Intl.NumberFormat(labels.numberLocale || "pl-PL", { style: "currency", currency }).format(
      value
    );
  const facts = single
    ? [
        variant?.sales_price != null ? [labels.salesNet, money(variant.sales_price)] : null,
        variant?.sales_price != null && detail.tax_rate_percent != null
          ? [
              `${labels.gross} (${detail.tax_rate_percent}%)`,
              money(variant.sales_price * (1 + detail.tax_rate_percent / 100)),
            ]
          : null,
        variant?.purchase_price != null
          ? [labels.purchaseNet, money(variant.purchase_price)]
          : null,
        variant?.barcode ? [labels.ean, variant.barcode] : null,
      ].filter((fact): fact is string[] => fact !== null)
    : [];

  return (
    <TooltipProvider delayDuration={300}>
      <div className="grid gap-4 px-5 pt-5 sm:grid-cols-[168px_minmax(0,1fr)]">
        <ProductGallery
          images={images}
          name={detail.name}
          showThumbnails={false}
          index={imageIndex}
          onIndexChange={setImageIndex}
          className="w-[168px]"
        />
        <div className="flex min-w-0 flex-col gap-3 sm:h-[168px]">
          <div className="min-w-0">
            <div className="flex items-center gap-1 text-muted-foreground">
              <span className="truncate font-mono text-[13px]">
                {single ? detail.sku || labels.noSku : labels.variantsCount}
              </span>
              {single && detail.sku ? (
                <CopyTextButton
                  value={detail.sku}
                  label={labels.copySku}
                  copiedText={labels.skuCopied}
                />
              ) : null}
            </div>
            <h2
              id="inventory-product-panel-title"
              className="mt-0.5 line-clamp-2 text-2xl font-semibold tracking-tight"
            >
              {detail.name}
            </h2>
            <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
              <ProductStatus value={detail.status} label={labels[detail.status] ?? detail.status} />
              <span className="rounded-full bg-muted px-2 py-0.5 text-muted-foreground">
                {labels[detail.product_type] ?? detail.product_type}
              </span>
              {detail.brand_name ? (
                <span className="rounded-full bg-muted px-2 py-0.5 text-muted-foreground">
                  {detail.brand_name}
                </span>
              ) : null}
            </div>
          </div>
          {facts.length > 0 ? (
            <dl className="mt-auto grid grid-cols-2 gap-x-4 gap-y-2 rounded-lg border bg-surface-inset px-3 py-2.5 md:grid-cols-4">
              {facts.map(([label, value]) => (
                <div key={label} className="min-w-0">
                  <dt className="truncate text-[11px] text-muted-foreground">{label}</dt>
                  <dd className="truncate text-sm font-semibold tabular-nums">{value}</dd>
                </div>
              ))}
            </dl>
          ) : null}
        </div>
      </div>

      <div className="grid items-start gap-3 px-5 pt-3 sm:grid-cols-[168px_minmax(0,1fr)]">
        <GalleryThumbnails
          images={images}
          index={imageIndex}
          onSelect={setImageIndex}
          add={
            canManageProducts ? (
              <Link href={editPath} className="rounded-md">
                <GalleryAddContent />
              </Link>
            ) : undefined
          }
        />
        <div className="flex flex-wrap items-center gap-2 sm:col-start-2">
          {canManageProducts ? (
            <Link
              href={editPath}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border px-3 text-xs font-medium hover:bg-muted"
            >
              <Pencil className="size-3.5" />
              {labels.edit}
            </Link>
          ) : null}
          <Tooltip>
            <TooltipTrigger asChild>
              <Link
                href={fullPath}
                aria-label={labels.fullCard}
                className="ml-auto inline-grid size-8 place-items-center rounded-md border text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <Maximize2 className="size-4" />
              </Link>
            </TooltipTrigger>
            <TooltipContent>{labels.fullCard}</TooltipContent>
          </Tooltip>
        </div>
      </div>

      <div className="px-5 py-4">
        <ProductStockSummary
          className="rounded-lg border p-4"
          onHand={detail.on_hand_quantity}
          available={detail.available_quantity}
          reserved={detail.reserved_total_quantity}
          blocked={detail.blocked_quantity}
          unit={detail.unit_code}
          labels={{
            onHand: labels.onHand,
            available: labels.available,
            reserved: labels.reserved,
            blocked: labels.blocked,
          }}
        />
      </div>
    </TooltipProvider>
  );
}
