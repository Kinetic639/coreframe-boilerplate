import type { ProductBranchSettings } from "@/server/services/inventory-receiving.service";
import type { RulePlacement } from "@/server/loaders/product-rule-placement";
import type { WarehouseItemSupplierRow } from "@/server/services/warehouse-item-suppliers.service";
import { getJson } from "./inventory-product-query";

// The card's own reads besides the product: GETs, not server actions, so they
// run beside each other and the card instead of one after another in the
// action queue, and are dropped when the panel moves on to another product.

export type ProductHandlingData = ProductBranchSettings & {
  branchId: string;
  rulePlacement: RulePlacement | null;
};

export function fetchProductHandling(
  productId: string,
  scope: { organizationId: string | null; branchId: string | null },
  signal?: AbortSignal
) {
  if (!scope.organizationId || !scope.branchId) {
    return Promise.reject(new Error("no_branch"));
  }
  const query = new URLSearchParams({
    organizationId: scope.organizationId,
    branchId: scope.branchId,
  });
  return getJson<ProductHandlingData>(
    `/api/warehouse/products/${encodeURIComponent(productId)}/handling?${query}`,
    signal
  );
}

export function fetchProductSuppliers(
  productId: string,
  organizationId: string | null,
  signal?: AbortSignal
) {
  if (!organizationId) return Promise.reject(new Error("no_organization"));
  const query = new URLSearchParams({ organizationId });
  return getJson<WarehouseItemSupplierRow[]>(
    `/api/warehouse/products/${encodeURIComponent(productId)}/suppliers?${query}`,
    signal
  );
}
