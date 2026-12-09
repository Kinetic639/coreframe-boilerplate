"use client";

import type React from "react";
import { Fragment, useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { ChevronDown, CopyPlus, Maximize2, PackagePlus, Pencil } from "lucide-react";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { Link as AppLink } from "@/i18n/navigation";
import { InventoryImage } from "@/components/warehouse/inventory-image";
import { useAppStoreV2 } from "@/lib/stores/v2/app-store";
import type { WarehouseItemSupplierRow } from "@/server/services/warehouse-item-suppliers.service";
import type {
  InventoryCustomFieldDefinition,
  InventoryProductDetail,
  InventoryProductImageRow,
  InventoryProductVariantListRow,
} from "@/lib/warehouse/inventory-types";
import { cn } from "@/lib/utils";
import {
  kindFromProductType,
  priceSummary,
  trackingFromProductType,
} from "../new/_components/product-form-utils";
import { CopyTextButton } from "./copy-text-button";
import { fetchProductSuppliers } from "./product-card-reads";
import { hasInventoryRichText, InventoryRichTextDisplay } from "./inventory-rich-text";
import { ProductStatus } from "./inventory-products-table";
import { CardSection, Prop } from "./product-card-layout";
import { ProductCodesSection } from "./product-codes-section";
import {
  GalleryAddContent,
  GalleryThumbnails,
  ProductGallery,
  productGalleryImages,
} from "./product-gallery";
import { ProductHandling } from "./product-handling";
import { QuickEditProp } from "./product-quick-edit";
import { ProductStockSummary } from "./product-stock-summary";
import { ProductAvailability } from "./product-availability";

export type ProductCardTab = "info" | "variants" | "stock" | "availability" | "suppliers";

/**
 * The one product card: the list's preview panel and the product's own page
 * show the same header, the same stock summary and the same tabs with the
 * same fields, the page only wider. Fields in daily use come first; empty
 * ones are left out and listed in one "Brakuje" line that leads to the form.
 */
export function ProductCard({
  detail,
  customFields,
  layout,
  headingId,
  tab: controlledTab,
  onTabChange,
  canManage,
  canReadStock,
  canReadSuppliers,
  branchName,
  editHref,
  fullHref,
  stock,
  groupControl,
}: {
  detail: InventoryProductDetail;
  customFields: InventoryCustomFieldDefinition[];
  layout: "panel" | "page";
  headingId: string;
  /** The open tab when the address keeps it (the panel); the page keeps its own. */
  tab?: ProductCardTab;
  onTabChange?: (tab: ProductCardTab) => void;
  canManage: boolean;
  canReadStock: boolean;
  canReadSuppliers: boolean;
  branchName: string | null;
  editHref: string;
  /** The full card, for the panel's button to it. */
  fullHref?: string;
  /** What the Stany tab shows: stock per location of the active branch. */
  stock: React.ReactNode;
  /** Changes the group in place (the page); otherwise the group's name. */
  groupControl?: React.ReactNode;
}) {
  const t = useTranslations("warehouseInventory.card");
  const [ownTab, setOwnTab] = useState<ProductCardTab>("info");
  const hasVariants = detail.variant_count > 1;
  const organizationId = useAppStoreV2((state) => state.activeOrgId);
  const suppliers = useQuery({
    queryKey: ["inventory-product-suppliers", detail.id],
    queryFn: ({ signal }) => fetchProductSuppliers(detail.id, organizationId, signal),
    enabled: canReadSuppliers,
    staleTime: 60 * 1000,
  });

  const tabs: { key: ProductCardTab; label: string }[] = [
    { key: "info", label: t("tabs.overview") },
    ...(hasVariants
      ? [{ key: "variants" as const, label: `${t("tabs.variants")} (${detail.variants.length})` }]
      : []),
    ...(canReadStock
      ? [
          { key: "stock" as const, label: t("tabs.stock") },
          { key: "availability" as const, label: t("tabs.availability") },
        ]
      : []),
    ...(canReadSuppliers
      ? [
          {
            key: "suppliers" as const,
            label: suppliers.data
              ? `${t("tabs.suppliers")} (${suppliers.data.length})`
              : t("tabs.suppliers"),
          },
        ]
      : []),
  ];
  const wanted = controlledTab ?? ownTab;
  const activeTab = tabs.some((item) => item.key === wanted) ? wanted : "info";
  const selectTab = (next: ProductCardTab) => {
    setOwnTab(next);
    onTabChange?.(next);
  };

  return (
    <TooltipProvider delayDuration={300}>
      <div className="@container">
        <CardTop
          detail={detail}
          layout={layout}
          headingId={headingId}
          canManage={canManage}
          editHref={editHref}
          fullHref={fullHref}
        />

        <div className={cn(layout === "panel" ? "px-5 py-4" : "py-5")}>
          <ProductStockSummary
            className="rounded-lg border bg-card p-4 shadow-surface-raised"
            onHand={detail.on_hand_quantity}
            available={detail.available_quantity}
            reserved={detail.reserved_total_quantity}
            blocked={detail.blocked_quantity}
            unit={detail.unit_code}
            labels={{
              onHand: t("onHand"),
              available: t("available"),
              reserved: t("reserved"),
              blocked: t("blocked"),
            }}
          />
        </div>

        <nav
          className={cn("flex gap-6 overflow-x-auto border-b", layout === "panel" && "px-5")}
          aria-label={t("sections")}
          role="tablist"
        >
          {tabs.map((item) => (
            <button
              key={item.key}
              type="button"
              role="tab"
              aria-selected={activeTab === item.key}
              onClick={() => selectTab(item.key)}
              className={cn(
                "shrink-0 border-b-2 px-0 py-3 text-sm",
                activeTab === item.key
                  ? "border-primary font-medium text-foreground"
                  : "border-transparent text-muted-foreground hover:text-foreground"
              )}
            >
              {item.label}
            </button>
          ))}
        </nav>

        <div className={cn(layout === "panel" ? "p-5" : "py-5")} role="tabpanel">
          {activeTab === "info" ? (
            <Overview
              detail={detail}
              customFields={customFields}
              canManage={canManage}
              canReadStock={canReadStock}
              branchName={branchName}
              groupControl={groupControl}
              editHref={editHref}
            />
          ) : null}
          {activeTab === "variants" ? (
            <VariantList detail={detail} customFields={customFields} />
          ) : null}
          {activeTab === "stock" ? stock : null}
          {activeTab === "availability" ? (
            <ProductAvailability productId={detail.id} unit={detail.unit_code ?? ""} />
          ) : null}
          {activeTab === "suppliers" ? (
            <SupplierList
              loading={suppliers.isPending}
              failed={suppliers.isError}
              suppliers={suppliers.data ?? []}
            />
          ) : null}
        </div>
      </div>
    </TooltipProvider>
  );
}

function useMoney(currency: string | null | undefined) {
  const locale = useLocale();
  return (value: number) =>
    new Intl.NumberFormat(locale === "pl" ? "pl-PL" : "en-GB", {
      style: "currency",
      currency: currency || "PLN",
    }).format(value);
}

/**
 * The photo on the left; SKU, name, badges and the key prices on the right,
 * as tall as the photo. Below them the thumbnails and the actions.
 */
function CardTop({
  detail,
  layout,
  headingId,
  canManage,
  editHref,
  fullHref,
}: {
  detail: InventoryProductDetail;
  layout: "panel" | "page";
  headingId: string;
  canManage: boolean;
  editHref: string;
  fullHref?: string;
}) {
  const t = useTranslations("warehouseInventory.card");
  const tc = useTranslations("warehouseInventory.common");
  const tf = useTranslations("warehouseInventory.productForm");
  const [imageIndex, setImageIndex] = useState(0);
  const [galleryOpen, setGalleryOpen] = useState(false);
  const images = productGalleryImages(detail.images, detail.name);
  if (images.length === 0 && detail.thumbnail_url) {
    images.push({ id: "thumbnail", url: detail.thumbnail_url, alt: detail.name });
  }
  const variant = defaultVariantOf(detail);
  const single = detail.variant_count <= 1;
  const money = useMoney(variant?.price_currency);
  const Heading = layout === "page" ? "h1" : "h2";

  const salesPrices = detail.variants
    .map((item) => item.sales_price)
    .filter((value): value is number => value != null);
  const facts: [string, string][] = single
    ? ([
        variant?.sales_price != null ? [t("salesNet"), money(variant.sales_price)] : null,
        variant?.sales_price != null && detail.tax_rate_percent != null
          ? [
              t("grossWithRate", { rate: detail.tax_rate_percent }),
              money(variant.sales_price * (1 + detail.tax_rate_percent / 100)),
            ]
          : null,
        variant?.purchase_price != null ? [t("purchaseNet"), money(variant.purchase_price)] : null,
        variant?.barcode ? [t("ean"), variant.barcode] : null,
      ].filter(Boolean) as [string, string][])
    : salesPrices.length > 0
      ? [
          [
            t("priceRange"),
            Math.min(...salesPrices) === Math.max(...salesPrices)
              ? money(salesPrices[0])
              : `${money(Math.min(...salesPrices))} – ${money(Math.max(...salesPrices))}`,
          ],
        ]
      : [];

  const editLink = canManage ? (
    <Link
      href={editHref}
      className="inline-flex h-8 items-center gap-1.5 rounded-md border px-3 text-xs font-medium hover:bg-muted"
    >
      <Pencil className="size-3.5" />
      {t("edit")}
    </Link>
  ) : null;
  // "Duplikuj": the add form, filled in from this product, SKU and EAN empty.
  const duplicateLink = canManage ? (
    <AppLink
      href={{ pathname: "/dashboard/warehouse/items/new", query: { z: detail.id } }}
      className="inline-flex h-8 items-center gap-1.5 rounded-md border px-3 text-xs font-medium hover:bg-muted"
    >
      <CopyPlus className="size-3.5" aria-hidden />
      {t("duplicate")}
    </AppLink>
  ) : null;

  return (
    <>
      <div
        className={cn(
          "grid gap-4",
          layout === "panel" ? "px-5 pt-5" : "",
          layout === "page"
            ? "sm:grid-cols-[200px_minmax(0,1fr)]"
            : "sm:grid-cols-[168px_minmax(0,1fr)]"
        )}
      >
        <ProductGallery
          images={images}
          name={detail.name}
          showThumbnails={false}
          index={imageIndex}
          onIndexChange={setImageIndex}
          open={galleryOpen}
          onOpenChange={setGalleryOpen}
          className={layout === "page" ? "w-[200px]" : "w-[168px]"}
        />
        <div
          className={cn(
            "flex min-w-0 flex-col gap-3",
            layout === "page" ? "sm:min-h-[200px]" : "sm:min-h-[168px]"
          )}
        >
          <div className="min-w-0">
            <div className="flex items-center gap-1 text-muted-foreground">
              <span className="truncate font-mono text-[13px]">
                {single
                  ? detail.sku || tc("noSku")
                  : tc("variantsCount", { count: detail.variant_count })}
              </span>
              {single && detail.sku ? (
                <CopyTextButton
                  value={detail.sku}
                  label={t("copySku")}
                  copiedText={t("skuCopied")}
                />
              ) : null}
            </div>
            <Heading
              id={headingId}
              className={cn(
                "mt-0.5 line-clamp-2 font-semibold tracking-tight text-balance",
                layout === "page" ? "text-2xl md:text-[28px] md:leading-tight" : "text-2xl"
              )}
            >
              {detail.name}
            </Heading>
            <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
              <ProductStatus value={detail.status} label={statusLabel(tc, detail.status)} />
              <Chip>{tf(`kind.${kindFromProductType(detail.product_type)}`)}</Chip>
            </div>
          </div>
          {facts.length > 0 ? (
            <dl
              className={cn(
                "mt-auto grid grid-cols-2 gap-x-4 gap-y-2 rounded-lg border bg-muted/20 px-3 py-2.5",
                single && "@xl:grid-cols-4"
              )}
            >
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

      <div
        className={cn(
          "grid items-start gap-3 pt-3",
          layout === "panel" ? "px-5" : "",
          layout === "page"
            ? "sm:grid-cols-[200px_minmax(0,1fr)]"
            : "sm:grid-cols-[168px_minmax(0,1fr)]"
        )}
      >
        <GalleryThumbnails
          images={images}
          index={imageIndex}
          onSelect={(position) => {
            setImageIndex(position);
            setGalleryOpen(true);
          }}
          add={
            canManage ? (
              <Link href={editHref} className="rounded-md">
                <GalleryAddContent />
              </Link>
            ) : undefined
          }
        />
        <div className="flex flex-wrap items-center gap-2 sm:col-start-2">
          {editLink}
          {duplicateLink}
          {fullHref ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <Link
                  href={fullHref}
                  aria-label={t("fullCard")}
                  className="ml-auto inline-grid size-8 place-items-center rounded-md border text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  <Maximize2 className="size-4" />
                </Link>
              </TooltipTrigger>
              <TooltipContent>{t("fullCard")}</TooltipContent>
            </Tooltip>
          ) : null}
        </div>
      </div>
    </>
  );
}

function Chip({ children }: { children: React.ReactNode }) {
  return (
    <span className="rounded-full bg-muted px-2 py-0.5 text-muted-foreground">{children}</span>
  );
}

function statusLabel(tc: ReturnType<typeof useTranslations>, status: string) {
  return ["active", "archived", "discontinued"].includes(status) ? tc(status) : status;
}

function defaultVariantOf(detail: InventoryProductDetail) {
  return (
    detail.variants.find((variant) => variant.id === detail.default_variant_id) ??
    detail.variants.find((variant) => variant.is_default) ??
    detail.variants[0] ??
    null
  );
}

/**
 * What the product is used for every day first (details, prices, the branch,
 * codes), the rarely needed data folded under "Pozostałe dane", empty fields
 * left out and named in one "Brakuje" line that opens the form at them.
 */
function Overview({
  detail,
  customFields,
  canManage,
  canReadStock,
  branchName,
  groupControl,
  editHref,
}: {
  detail: InventoryProductDetail;
  customFields: InventoryCustomFieldDefinition[];
  canManage: boolean;
  canReadStock: boolean;
  branchName: string | null;
  groupControl?: React.ReactNode;
  editHref: string;
}) {
  const t = useTranslations("warehouseInventory.card");
  const tc = useTranslations("warehouseInventory.common");
  const tf = useTranslations("warehouseInventory.productForm");
  const locale = useLocale();
  const single = detail.variant_count <= 1;
  const variant = defaultVariantOf(detail);
  const money = useMoney(variant?.price_currency);
  const kind = kindFromProductType(detail.product_type);
  const service = kind === "service";
  const tracking = trackingFromProductType(detail.product_type);
  const prices = priceSummary(
    variant?.purchase_price ?? null,
    variant?.sales_price ?? null,
    detail.tax_rate_percent
  );
  const percent = (value: number | null) =>
    value == null ? null : `${value.toLocaleString("pl-PL", { maximumFractionDigits: 1 })}%`;
  const productFields = customFields.filter((field) => field.entity_type === "product");
  const filledFields = productFields.filter(
    (field) => formatFieldValue(detail.custom_field_values[field.id], tc) != null
  );
  const size = [detail.length_value, detail.width_value, detail.height_value];
  const hasSize = size.some((value) => value != null);
  const num = (value: number) => value.toLocaleString(locale === "pl" ? "pl-PL" : "en-GB");
  const unit = (value: number | null, suffix: string | null) =>
    value == null ? null : `${num(value)} ${suffix ?? ""}`.trim();
  const currency = variant?.price_currency || "PLN";
  // A product without variants has its prices, EAN and reorder point changed
  // right here; with variants they belong to each variant.
  const quick = canManage && single && variant != null;

  const hasDimensions = hasSize || detail.weight_value != null;
  const hasAccounting = Boolean(
    detail.sales_account_code || detail.purchase_account_code || detail.tax_code
  );
  const hasConversions = detail.unit_conversions.length > 0;
  const hasDescription = hasInventoryRichText(detail.description);

  const missing: { label: string; section: string }[] = [];
  if (detail.images.length === 0 && !detail.thumbnail_url) {
    missing.push({ label: t("missing.photo"), section: "photos" });
  }
  if (single && !quick) {
    if (variant?.sales_price == null)
      missing.push({ label: t("missing.salesPrice"), section: "prices" });
    if (variant?.purchase_price == null)
      missing.push({ label: t("missing.purchasePrice"), section: "prices" });
    if (!variant?.barcode && !service) missing.push({ label: t("missing.ean"), section: "codes" });
  }
  if (detail.tax_rate_percent == null) missing.push({ label: t("missing.vat"), section: "prices" });
  if (!service && !hasDimensions) {
    missing.push({ label: t("missing.dimensions"), section: "dimensions" });
  }
  if (!hasDescription) missing.push({ label: t("missing.description"), section: "description" });
  const fillHref = (section: string) => `${editHref}#section-${section}`;

  const others: { key: string; title: string; body: React.ReactNode }[] = [];
  if (hasDimensions) {
    others.push({
      key: "dimensions",
      title: t("dimensions"),
      body: (
        <dl>
          <Prop label={t("size")}>
            {hasSize
              ? `${size.map((value) => (value == null ? "–" : num(value))).join(" × ")} ${detail.dimension_unit ?? ""}`.trim()
              : null}
          </Prop>
          <Prop label={t("weight")}>{unit(detail.weight_value, detail.weight_unit)}</Prop>
        </dl>
      ),
    });
  }
  if (hasConversions) {
    others.push({
      key: "units",
      title: t("unitConversions"),
      body: (
        <dl>
          <Prop label={t("baseUnit")}>{detail.unit_code}</Prop>
          {detail.unit_conversions.map((conversion) => (
            <Prop
              key={conversion.id}
              label={t("conversion", {
                from: conversion.from_unit_code || conversion.from_unit_id,
              })}
            >
              {num(Number(conversion.factor))} {conversion.to_unit_code || conversion.to_unit_id}
            </Prop>
          ))}
        </dl>
      ),
    });
  }
  if (hasAccounting) {
    others.push({
      key: "accounting",
      title: t("accounting"),
      body: (
        <dl>
          <Prop label={t("salesAccount")}>{detail.sales_account_code}</Prop>
          <Prop label={t("purchaseAccount")}>{detail.purchase_account_code}</Prop>
          <Prop label={t("taxCode")}>{detail.tax_code}</Prop>
        </dl>
      ),
    });
  }

  return (
    <div className="grid gap-4">
      {canManage && missing.length > 0 ? (
        <div className="flex flex-wrap items-baseline gap-x-1.5 gap-y-1 rounded-lg border border-dashed px-4 py-2.5 text-sm">
          <span className="text-muted-foreground">{t("missing.title")}</span>
          {missing.map((item, index) => (
            <Fragment key={item.label}>
              <Link
                href={fillHref(item.section)}
                className="underline decoration-muted-foreground/40 underline-offset-2 hover:decoration-foreground"
              >
                {item.label}
              </Link>
              {index < missing.length - 1 ? <span aria-hidden>,</span> : null}
            </Fragment>
          ))}
          <Link
            href={fillHref(missing[0].section)}
            className="ml-auto pl-2 font-medium text-primary hover:underline"
          >
            {t("missing.fill")}
          </Link>
        </div>
      ) : null}

      <div className="grid items-start gap-4 @3xl:grid-cols-2">
        <div className="grid min-w-0 gap-4">
          <CardSection title={t("details")}>
            <dl>
              <Prop label={t("type")}>{tf(`kind.${kind}`)}</Prop>
              {tracking !== "none" ? (
                <Prop label={t("tracking")}>{tf(`tracking.${tracking}`)}</Prop>
              ) : null}
              <Prop label={t("status")}>{statusLabel(tc, detail.status)}</Prop>
              <Prop label={t("unit")}>{detail.unit_code}</Prop>
              <Prop label={t("group")}>{groupControl ?? detail.group_path}</Prop>
              <Prop label={t("brand")}>{detail.brand_name}</Prop>
              <Prop label={t("manufacturer")}>{detail.manufacturer_name}</Prop>
              <Prop label={t("tags")}>
                {detail.tags.length > 0 ? (
                  <span className="flex flex-wrap gap-1">
                    {detail.tags.map((tag) => (
                      <span key={tag} className="rounded-md bg-muted px-1.5 py-0.5 text-xs">
                        {tag}
                      </span>
                    ))}
                  </span>
                ) : null}
              </Prop>
              <Prop label={t("returnable")}>{detail.returnable ? t("yes") : t("no")}</Prop>
            </dl>
          </CardSection>

          <CardSection title={tf("sections.prices")}>
            {single ? (
              <dl>
                {quick ? (
                  <>
                    <QuickEditProp
                      label={t("salesPrice")}
                      field="sales_price"
                      productId={detail.id}
                      variantId={variant.id}
                      value={variant.sales_price}
                      display={variant.sales_price != null ? money(variant.sales_price) : null}
                      suffix={currency}
                    />
                    <QuickEditProp
                      label={t("purchasePrice")}
                      field="purchase_price"
                      productId={detail.id}
                      variantId={variant.id}
                      value={variant.purchase_price}
                      display={
                        variant.purchase_price != null ? money(variant.purchase_price) : null
                      }
                      suffix={currency}
                    />
                  </>
                ) : (
                  <>
                    <Prop label={t("salesPrice")}>
                      {variant?.sales_price != null ? money(variant.sales_price) : null}
                    </Prop>
                    <Prop label={t("purchasePrice")}>
                      {variant?.purchase_price != null ? money(variant.purchase_price) : null}
                    </Prop>
                  </>
                )}
                <Prop label={t("vatRate")}>
                  {detail.tax_rate_percent != null ? `${detail.tax_rate_percent}%` : null}
                </Prop>
                <Prop label={t("gross")}>{prices.gross != null ? money(prices.gross) : null}</Prop>
                <Prop label={t("margin")}>{percent(prices.margin)}</Prop>
                <Prop label={t("markup")}>{percent(prices.markup)}</Prop>
                <Prop label={t("profit")}>
                  {prices.profit != null ? money(prices.profit) : null}
                </Prop>
              </dl>
            ) : (
              <>
                <dl>
                  <Prop label={t("vatRate")}>
                    {detail.tax_rate_percent != null ? `${detail.tax_rate_percent}%` : null}
                  </Prop>
                </dl>
                <p className="pt-2 text-sm text-muted-foreground">{t("pricesInVariants")}</p>
              </>
            )}
          </CardSection>
        </div>

        <div className="grid min-w-0 gap-4">
          {canReadStock ? (
            <CardSection
              title={branchName ? t("branch", { branch: branchName }) : t("branchNoName")}
            >
              <dl>
                {quick ? (
                  <QuickEditProp
                    label={t("reorderPoint")}
                    field="reorder_point"
                    productId={detail.id}
                    variantId={variant.id}
                    value={variant.reorder_point}
                    display={
                      variant.reorder_point != null
                        ? `${num(variant.reorder_point)} ${detail.unit_code}`
                        : null
                    }
                    suffix={detail.unit_code}
                  />
                ) : (
                  <Prop label={t("reorderPoint")}>
                    {single ? (
                      variant?.reorder_point != null ? (
                        `${num(variant.reorder_point)} ${detail.unit_code}`
                      ) : null
                    ) : (
                      <span className="text-muted-foreground">{t("reorderInVariants")}</span>
                    )}
                  </Prop>
                )}
              </dl>
              <ProductHandling productId={detail.id} canManage={canManage} />
            </CardSection>
          ) : null}

          <CardSection title={tf("sections.codes")}>
            <ProductCodesSection
              productId={detail.id}
              sku={detail.sku}
              variants={detail.variants}
              codes={detail.codes ?? []}
              canManage={canManage}
              eanRow={
                quick ? (
                  <QuickEditProp
                    layout="code"
                    label={t("ean")}
                    field="barcode"
                    productId={detail.id}
                    variantId={variant.id}
                    value={variant.barcode}
                    display={variant.barcode}
                  />
                ) : undefined
              }
            />
          </CardSection>

          {filledFields.length > 0 ? (
            <CardSection title={tf("sections.fields")}>
              <dl>
                {filledFields.map((field) => (
                  <Prop key={field.id} label={field.name}>
                    {formatFieldValue(detail.custom_field_values[field.id], tc)}
                  </Prop>
                ))}
              </dl>
            </CardSection>
          ) : null}
        </div>
      </div>

      {hasDescription ? (
        <CardSection title={t("description")}>
          <div className="pt-1 text-sm">
            <InventoryRichTextDisplay value={detail.description} emptyText={t("noDescription")} />
          </div>
        </CardSection>
      ) : null}

      {others.length > 0 ? (
        <details className="group/others rounded-lg border bg-card shadow-surface-raised">
          <summary className="flex cursor-pointer list-none items-center gap-3 rounded-lg px-4 py-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
            <span className="text-sm font-semibold">{t("otherData")}</span>
            <span className="ml-auto truncate text-xs text-muted-foreground">
              {others.map((item) => item.title).join(", ")}
            </span>
            <ChevronDown
              className="size-4 shrink-0 text-muted-foreground transition-transform group-open/others:rotate-180 motion-reduce:transition-none"
              aria-hidden
            />
          </summary>
          <div className="grid items-start gap-x-6 gap-y-3 border-t px-4 py-3 @3xl:grid-cols-2">
            {others.map((item) => (
              <section key={item.key} className="min-w-0">
                <h3 className="mb-1 text-sm font-medium text-muted-foreground">{item.title}</h3>
                {item.body}
              </section>
            ))}
          </div>
        </details>
      ) : null}
    </div>
  );
}

/** A custom field's stored value as text: lists (multi select) joined, yes/no for checkboxes. */
function formatFieldValue(
  value: string | undefined,
  tc: ReturnType<typeof useTranslations>
): string | null {
  if (value == null || value === "") return null;
  if (value === "true" || value === "Yes") return tc("yes");
  if (value === "false" || value === "No") return tc("no");
  if (value.startsWith("[")) {
    try {
      const parsed = JSON.parse(value) as unknown;
      if (Array.isArray(parsed)) return parsed.length > 0 ? parsed.join(", ") : null;
    } catch {
      // not a list: shown as typed
    }
  }
  return value;
}

/** Each variant: a row with its options and quantity; opened, everything the form sets for it. */
function VariantList({
  detail,
  customFields,
}: {
  detail: InventoryProductDetail;
  customFields: InventoryCustomFieldDefinition[];
}) {
  const t = useTranslations("warehouseInventory.card");
  const tc = useTranslations("warehouseInventory.common");
  const tDetail = useTranslations("warehouseInventory.detail");
  const variantFields = customFields.filter((field) => field.entity_type === "variant");
  return (
    <div className="overflow-hidden rounded-lg border">
      {detail.variants.map((variant) => (
        <VariantRow
          key={variant.id}
          variant={variant}
          images={detail.images.filter((image) => image.variant_id === variant.id)}
          labels={{
            available: t("variantAvailable", {
              quantity: variant.available_quantity,
              unit: detail.unit_code,
            }),
            noAttributes: t("noAttributes"),
            details: t("variantDetails", { name: variant.name }),
          }}
          renderDetails={(money) => (
            <dl>
              <Prop label={tc("sku")}>{variant.sku}</Prop>
              <Prop label={t("ean")}>{variant.barcode}</Prop>
              <Prop label={tc("status")}>{statusLabel(tc, variant.status)}</Prop>
              <Prop label={t("purchaseNet")}>
                {variant.purchase_price != null ? money(variant.purchase_price) : null}
              </Prop>
              <Prop label={t("salesNet")}>
                {variant.sales_price != null ? money(variant.sales_price) : null}
              </Prop>
              <Prop
                label={
                  detail.tax_rate_percent != null
                    ? t("grossWithRate", { rate: detail.tax_rate_percent })
                    : t("gross")
                }
              >
                {variant.sales_price != null
                  ? money(variant.sales_price * (1 + (detail.tax_rate_percent ?? 0) / 100))
                  : null}
              </Prop>
              <Prop label={t("onHand")}>{`${variant.on_hand_quantity} ${detail.unit_code}`}</Prop>
              <Prop label={tDetail("reorderPoint")}>
                {variant.reorder_point != null
                  ? `${variant.reorder_point} ${detail.unit_code}`
                  : null}
              </Prop>
              {variantFields.map((field) => (
                <Prop key={field.id} label={field.name}>
                  {formatFieldValue(variant.custom_field_values[field.id], tc)}
                </Prop>
              ))}
            </dl>
          )}
        />
      ))}
    </div>
  );
}

function VariantRow({
  variant,
  images,
  labels,
  renderDetails,
}: {
  variant: InventoryProductVariantListRow;
  images: InventoryProductImageRow[];
  labels: { available: string; noAttributes: string; details: string };
  renderDetails: (money: (value: number) => string) => React.ReactNode;
}) {
  const money = useMoney(variant.price_currency);
  const urls = images
    .map((image) => image.public_url ?? image.storage_path)
    .filter((url): url is string => Boolean(url));
  const thumb = urls[0] ?? variant.thumbnail_url;
  return (
    <details className="group border-b last:border-b-0">
      <summary
        className="grid cursor-pointer list-none grid-cols-[40px_minmax(0,1fr)_auto_16px] items-center gap-3 px-4 py-3 text-sm hover:bg-muted/40 [&::-webkit-details-marker]:hidden"
        aria-label={labels.details}
      >
        <span className="grid size-10 shrink-0 place-items-center overflow-hidden rounded border bg-muted">
          {thumb ? (
            <InventoryImage
              src={thumb}
              variant="thumb"
              width={40}
              height={40}
              className="size-full object-cover"
            />
          ) : (
            <PackagePlus className="size-4 text-muted-foreground" />
          )}
        </span>
        <span className="min-w-0">
          <span className="block truncate font-medium">{variant.name}</span>
          <span className="block truncate font-mono text-xs text-muted-foreground">
            {variant.sku}
          </span>
          {variant.option_values.length > 0 ? (
            <span className="mt-1 flex flex-wrap gap-1">
              {variant.option_values.map((option) => (
                <span
                  key={option.option_group_id}
                  className="rounded border bg-background px-1.5 py-0.5 text-[11px] text-muted-foreground"
                >
                  {option.option_group_name}:{" "}
                  <span className="text-foreground">{option.value}</span>
                </span>
              ))}
            </span>
          ) : (
            <span className="mt-1 block text-xs text-muted-foreground">{labels.noAttributes}</span>
          )}
        </span>
        <span className="text-right text-xs whitespace-nowrap text-muted-foreground tabular-nums">
          {labels.available}
        </span>
        <ChevronDown className="size-4 text-muted-foreground transition-transform group-open:rotate-180" />
      </summary>
      <div className="grid gap-4 border-t bg-muted/20 p-4 @xl:grid-cols-[140px_minmax(0,1fr)]">
        {urls.length > 0 ? (
          <div className="grid grid-cols-3 gap-1.5 self-start @xl:grid-cols-2">
            {urls.slice(0, 6).map((url) => (
              <InventoryImage
                key={url}
                src={url}
                variant="thumb"
                width={64}
                height={64}
                className="aspect-square w-full rounded border object-cover"
              />
            ))}
          </div>
        ) : (
          <div className="hidden @xl:block" />
        )}
        <div className="min-w-0">{renderDetails(money)}</div>
      </div>
    </details>
  );
}

type SupplierRow = WarehouseItemSupplierRow;

function SupplierList({
  loading,
  failed,
  suppliers,
}: {
  loading: boolean;
  failed: boolean;
  suppliers: SupplierRow[];
}) {
  const t = useTranslations("warehouseInventory.card");
  if (loading) {
    return (
      <div className="grid gap-2">
        {[0, 1].map((key) => (
          <div key={key} className="h-16 animate-pulse rounded-lg bg-muted" />
        ))}
      </div>
    );
  }
  if (failed) return <p className="text-sm text-destructive">{t("suppliersError")}</p>;
  if (suppliers.length === 0) {
    return <p className="text-sm text-muted-foreground">{t("noSuppliers")}</p>;
  }
  return (
    <ul className="grid gap-3 @3xl:grid-cols-2">
      {suppliers.map((supplier) => (
        <li key={supplier.id} className="rounded-lg border px-4 py-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium">
              {supplier.counterparty_number ? `${supplier.counterparty_number} · ` : ""}
              {supplier.supplier_name ?? supplier.party_id}
            </span>
            {supplier.is_primary ? (
              <span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs text-primary">
                {t("primarySupplier")}
              </span>
            ) : null}
          </div>
          <dl className="mt-1">
            <Prop label={t("supplierSku")}>{supplier.supplier_sku}</Prop>
            <Prop label={t("supplierPrice")}>
              {supplier.purchase_price != null
                ? `${supplier.purchase_price} ${supplier.currency_code ?? ""}`.trim()
                : null}
            </Prop>
            <Prop label={t("leadTime")}>
              {supplier.lead_time_days != null
                ? t("leadTimeValue", { count: supplier.lead_time_days })
                : null}
            </Prop>
            <Prop label={t("moq")}>{supplier.minimum_order_quantity}</Prop>
          </dl>
        </li>
      ))}
    </ul>
  );
}
