"use client";

import { useQuery } from "@tanstack/react-query";
import { X } from "lucide-react";
import { ItemStockPanel } from "@/components/warehouse/item-stock-panel";
import type {
  InventoryCustomFieldDefinition,
  InventoryProductListRow,
} from "@/lib/warehouse/inventory-types";
import { productDetailQuery, type ProductsScope } from "./inventory-product-query";
import type { ProductState } from "./inventory-products-state";
import { ProductStatus, ProductThumbnail } from "./inventory-products-table";
import { ProductCard } from "./product-card";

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
  canReadSuppliers,
  branchName,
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
  canReadSuppliers: boolean;
  branchName: string | null;
  fullPath: string;
  editPath: string;
  onClose: () => void;
  onTabChange: (tab: ProductState["tab"]) => void;
}) {
  const productId = selectionId.split("::")[0];
  const query = useQuery(productDetailQuery(scope, productId));
  const detail = query.data;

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
          <ProductCard
            detail={detail}
            customFields={customFields}
            layout="panel"
            headingId="inventory-product-panel-title"
            tab={tab}
            onTabChange={onTabChange}
            canManage={canManageProducts}
            canReadStock={canReadStock}
            canReadSuppliers={canReadSuppliers}
            branchName={branchName}
            editHref={editPath}
            fullHref={fullPath}
            stock={<ItemStockPanel productId={detail.id} showSku={detail.variant_count > 1} />}
          />
        </div>
      ) : null}
    </aside>
  );
}
