import { InventoryProductGroupsService } from "./inventory-product-groups.service";
import { WarehouseStockService } from "./warehouse-stock.service";
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import type { DataViewListParams, PaginatedResult } from "@/lib/data-view/types";
import type {
  CreateEnhancedInventoryProductInput,
  CreateInventoryProductInput,
  CreateInventoryUnitInput,
  CreateLotInput,
  CreateOptionGroupInput,
  CreateOptionValueInput,
  CreateSerialInput,
  EnhancedAttributeInput,
  EnhancedCustomFieldValueInput,
  EnhancedVariantInput,
  GenerateVariantInput,
  InventoryCustomFieldDefinition,
  InventoryMasterDataRow,
  InventoryProductDetail,
  InventoryProductImageRow,
  InventoryProductListRow,
  InventoryProductUnitConversionRow,
  InventoryProductVariantListRow,
  InventorySkuCollision,
  InventorySkuTemplateRow,
  InventoryTagRow,
  InventoryTaxRateRow,
  InventoryUnitConversionRow,
  InventoryUnitRow,
  InventoryVariantOption,
  InventoryVariantCodeRow,
  InventoryVariantOptionValue,
  UpdateInventoryProductInput,
} from "@/lib/warehouse/inventory-types";
export type {
  CreateEnhancedInventoryProductInput,
  CreateInventoryProductInput,
  CreateInventoryUnitInput,
  CreateLotInput,
  CreateOptionGroupInput,
  CreateOptionValueInput,
  CreateSerialInput,
  EnhancedAttributeInput,
  EnhancedCustomFieldValueInput,
  EnhancedVariantInput,
  GenerateVariantInput,
  InventoryCustomFieldDefinition,
  InventoryMasterDataRow,
  InventoryProductDetail,
  InventoryProductImageRow,
  InventoryProductListRow,
  InventoryProductUnitConversionRow,
  InventoryProductVariantListRow,
  InventorySkuCollision,
  InventorySkuTemplateRow,
  InventoryTagRow,
  InventoryTaxRateRow,
  InventoryUnitConversionRow,
  InventoryUnitRow,
  InventoryVariantCodeRow,
  InventoryVariantOption,
  InventoryVariantOptionValue,
  UpdateInventoryProductInput,
} from "@/lib/warehouse/inventory-types";

export type ImportProductResult = {
  key: string;
  product_id: string;
  variant_id: string;
  sku: string;
  product_name: string;
  unit_id: string;
  existing: boolean;
};

export type ServiceResult<T> = { success: true; data: T } | { success: false; error: string };

/** A6 simplification pass: moved from inventory-enterprise.service.ts
 *  alongside the 7 catalog methods below (they use it for identical
 *  error-shaping behavior); that file keeps its own copy since ~25
 *  other, non-catalog methods there still depend on it. */
function errorMessage(error: { message?: string } | null | undefined) {
  return error?.message ?? "Unexpected database error";
}

type ProductRow = {
  id: string;
  name: string;
  description: string | null;
  product_type: string;
  status: string;
  base_unit_id: string;
  default_variant_id: string | null;
  returnable: boolean;
  brand_name: string | null;
  manufacturer_name: string | null;
  length_value: number | null;
  width_value: number | null;
  height_value: number | null;
  dimension_unit: string | null;
  weight_value: number | null;
  weight_unit: string | null;
  sales_description: string | null;
  purchase_description: string | null;
  preferred_supplier_id: string | null;
  sales_account_code: string | null;
  purchase_account_code: string | null;
  tax_code: string | null;
  tax_rate_percent: number | null;
  updated_at: string;
};

type VariantRow = {
  id: string;
  product_id: string;
  sku: string;
  name: string;
  status: string;
  is_default: boolean;
  barcode: string | null;
  purchase_price: number | null;
  sales_price: number | null;
  price_currency: string | null;
  default_supplier_id: string | null;
};

type BalanceRow = {
  variant_id: string;
  location_id?: string | null;
  on_hand_quantity: number;
  available_quantity: number | null;
  reserved_quantity?: number | null;
  allocated_quantity?: number | null;
  blocked?: number | null;
};

type VariantLocationStock = {
  location_id: string;
  location_name: string;
  location_code: string | null;
  on_hand_quantity: number;
  available_quantity: number;
};

type ProductListIndexRow = {
  product_id: string;
  variant_id: string;
};

const PRODUCT_COLUMNS =
  "id, name, description, product_type, status, base_unit_id, default_variant_id, returnable, brand_name, manufacturer_name, length_value, width_value, height_value, dimension_unit, weight_value, weight_unit, sales_description, purchase_description, preferred_supplier_id, sales_account_code, purchase_account_code, tax_code, tax_rate_percent, updated_at" as const;
const VARIANT_COLUMNS =
  "id, product_id, sku, name, status, is_default, barcode, purchase_price, sales_price, price_currency, default_supplier_id" as const;
const UNIT_COLUMNS = "id, code, name" as const;

const STOCK_SORT_FIELDS = new Set([
  "on_hand_quantity",
  "available_quantity",
  "reserved_total_quantity",
  "blocked_quantity",
]);

const QUANTITY_RANGE_KEYS = ["on_hand", "available", "reserved", "blocked"] as const;

/**
 * The list's column filters, from its params: name contains, the last
 * change between two days (to: the whole day included) and the quantity
 * ranges (`on_hand_min`, `available_max`, ...), as the database takes them.
 */
export function productColumnFilters(filters: DataViewListParams["filters"]) {
  const text = (value: unknown) =>
    typeof value === "string" && value.trim() ? value.trim() : null;
  const day = (value: unknown) =>
    typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null;
  const number = (value: unknown) => {
    if (typeof value !== "string" || !value.trim()) return null;
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  };
  const ranges: Record<string, { min?: number; max?: number }> = {};
  for (const key of QUANTITY_RANGE_KEYS) {
    const min = number(filters[`${key}_min`]);
    const max = number(filters[`${key}_max`]);
    if (min !== null || max !== null) {
      ranges[key] = { ...(min !== null ? { min } : {}), ...(max !== null ? { max } : {}) };
    }
  }
  const updatedTo = day(filters.updated_to);
  let updatedToExclusive: string | null = null;
  if (updatedTo) {
    const next = new Date(`${updatedTo}T00:00:00Z`);
    next.setUTCDate(next.getUTCDate() + 1);
    updatedToExclusive = next.toISOString();
  }
  const updatedFrom = day(filters.updated_from);
  return {
    name: text(filters.name),
    updatedFrom: updatedFrom ? `${updatedFrom}T00:00:00Z` : null,
    updatedTo: updatedToExclusive,
    ranges: Object.keys(ranges).length ? ranges : null,
  };
}

function applyProductSort(query: any, sort: DataViewListParams["sort"]) {
  const sortMap: Record<string, string> = {
    name: "name",
    sku: "updated_at",
    product_type: "product_type",
    status: "status",
    on_hand_quantity: "updated_at",
    available_quantity: "updated_at",
    updated_at: "updated_at",
  };
  const field = sort?.field ? sortMap[sort.field] : "updated_at";
  const ascending = sort?.direction === "asc";
  return query.order(field ?? "updated_at", { ascending }).order("id", { ascending: true });
}

function toNumber(value: number | string | null | undefined): number {
  if (value == null) return 0;
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : 0;
}

function toNullableNumber(value: number | string | null | undefined): number | null {
  if (value == null || value === "") return null;
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

function intersectProductIds(current: string[] | null, next: string[]): string[] {
  if (current === null) return next;
  const allowed = new Set(next);
  return current.filter((id) => allowed.has(id));
}

function formatCustomFieldDisplayValue(row: {
  value_text?: string | null;
  value_number?: number | string | null;
  value_date?: string | null;
  value_boolean?: boolean | null;
  value_json?: unknown;
}): string {
  if (row.value_text) return row.value_text;
  if (row.value_number != null) return String(row.value_number);
  if (row.value_date) return row.value_date;
  if (row.value_boolean != null) return row.value_boolean ? "Yes" : "No";
  if (Array.isArray(row.value_json)) return row.value_json.map(String).join(", ");
  if (row.value_json && typeof row.value_json === "object") return JSON.stringify(row.value_json);
  if (row.value_json != null) return String(row.value_json);
  return "";
}

/**
 * ILIKE pattern for a free-text search that is safe inside a PostgREST
 * `or=(...)` filter: the characters that delimit or-filters and wildcards
 * are neutralised so a part number like "5H0-807-221" or "N 123" still
 * matches, and nothing the user types can change the filter structure.
 */
function searchPattern(search: string) {
  return `%${search.replace(/[,()*%\\]/g, " ").trim()}%`;
}

function serviceError(result: ServiceResult<unknown>) {
  return (result as { success: false; error: string }).error;
}

/** The rows the list and the card are built from, besides the products themselves. */
type EnrichRows = {
  variants: VariantRow[];
  units: InventoryUnitRow[];
  images: Array<{
    product_id: string;
    variant_id: string | null;
    public_url: string | null;
    storage_path: string | null;
    is_primary?: boolean | null;
    sort_order?: number | null;
  }>;
  tags: Array<{ product_id: string; inventory_tags: { name: string } | null }>;
  balances: BalanceRow[];
  reorder: Array<{ variant_id: string; reorder_point: number | string }>;
  option_links: Array<{ variant_id: string; option_group_id: string; option_value_id: string }>;
  custom_values: Array<{
    product_id: string | null;
    variant_id: string | null;
    field_id: string;
    value_text: string | null;
    value_number: number | string | null;
    value_date: string | null;
    value_boolean: boolean | null;
    value_json: unknown;
  }>;
  option_groups: Array<{ id: string; name: string; display_order: number }>;
  option_values: Array<{ id: string; value: string; display_order: number }>;
};

/** What inventory_product_card() returns (see 20261212090000_inventory_products_view.sql). */
type ProductCardJson = {
  product: (ProductRow & { group_id: string | null }) | null;
  enrich?: Partial<EnrichRows>;
  images?: InventoryProductImageRow[];
  conversions?: Array<InventoryProductUnitConversionRow & { factor: number | string }>;
  codes?: InventoryVariantCodeRow[];
  group_path?: string | null;
};

/**
 * Set once the database says a view RPC is not there (the migration is not
 * applied yet): the separate reads are used from then on in this process.
 */
const viewRpcMissing = { enrich: false, card: false };

/** For tests: forget that a view RPC was missing. */
export function resetProductsViewRpcState(): void {
  viewRpcMissing.enrich = false;
  viewRpcMissing.card = false;
}

function isMissingFunction(error: { code?: string } | null | undefined): boolean {
  // PGRST202: not in the schema cache; 42883: no such function.
  return error?.code === "PGRST202" || error?.code === "42883";
}

function enrichRowsFromJson(json: Partial<EnrichRows> | null | undefined): EnrichRows {
  return {
    variants: json?.variants ?? [],
    units: json?.units ?? [],
    images: json?.images ?? [],
    tags: json?.tags ?? [],
    balances: json?.balances ?? [],
    reorder: json?.reorder ?? [],
    option_links: json?.option_links ?? [],
    custom_values: json?.custom_values ?? [],
    option_groups: json?.option_groups ?? [],
    option_values: json?.option_values ?? [],
  };
}

/** The ids a list filter names (an array of uuids, or one). */
function filterIds(value: unknown): string[] {
  const list = Array.isArray(value) ? value : typeof value === "string" && value ? [value] : [];
  return list.filter(
    (id): id is string =>
      typeof id === "string" &&
      /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(id)
  );
}

/**
 * Stock of the chosen magazyny (filter "Jednostka" / "Magazyn", 2026-12-09)
 * in the list's balance shape: on hand is what those magazyny hold, reserved
 * what is reserved there, available the difference; blocked stock is not
 * known per magazyn.
 */
async function readWarehouseBalances(
  supabase: SupabaseClient,
  orgId: string,
  variantIds: string[],
  warehouseIds: string[]
): Promise<ServiceResult<BalanceRow[]>> {
  if (variantIds.length === 0 || warehouseIds.length === 0) return { success: true, data: [] };
  const [stock, reserved] = await Promise.all([
    supabase
      .from("inventory_warehouse_stock")
      .select("variant_id, quantity")
      .eq("organization_id", orgId)
      .in("warehouse_id", warehouseIds)
      .in("variant_id", variantIds),
    supabase
      .from("inventory_reservation_lines")
      .select(
        "variant_id, reserved_quantity, released_quantity, fulfilled_quantity, inventory_reservations!inner(status, deleted_at)"
      )
      .eq("organization_id", orgId)
      .in("warehouse_id", warehouseIds)
      .in("variant_id", variantIds)
      .neq("inventory_reservations.status", "cancelled")
      .is("inventory_reservations.deleted_at", null),
  ]);
  if (stock.error) return { success: false, error: stock.error.message };
  if (reserved.error) return { success: false, error: reserved.error.message };
  const onHand = new Map<string, number>();
  for (const row of (stock.data ?? []) as Array<{ variant_id: string; quantity: number | string }>)
    onHand.set(row.variant_id, (onHand.get(row.variant_id) ?? 0) + toNumber(row.quantity));
  const held = new Map<string, number>();
  for (const row of (reserved.data ?? []) as unknown as Array<{
    variant_id: string;
    reserved_quantity: number | string;
    released_quantity: number | string;
    fulfilled_quantity: number | string;
  }>) {
    const open =
      toNumber(row.reserved_quantity) -
      toNumber(row.released_quantity) -
      toNumber(row.fulfilled_quantity);
    if (open > 0) held.set(row.variant_id, (held.get(row.variant_id) ?? 0) + open);
  }
  return {
    success: true,
    data: [...new Set([...onHand.keys(), ...held.keys()])].map((variantId) => {
      const quantity = onHand.get(variantId) ?? 0;
      const reservedQuantity = held.get(variantId) ?? 0;
      return {
        variant_id: variantId,
        on_hand_quantity: quantity,
        available_quantity: quantity - reservedQuantity,
        reserved_quantity: reservedQuantity,
        allocated_quantity: 0,
        blocked: 0,
      };
    }),
  };
}

/** Products with stock or an open reservation in the chosen magazyny. */
async function productIdsInWarehouses(
  supabase: SupabaseClient,
  orgId: string,
  warehouseIds: string[]
): Promise<ServiceResult<string[]>> {
  const [stock, reserved] = await Promise.all([
    supabase
      .from("inventory_warehouse_stock")
      .select("variant_id")
      .eq("organization_id", orgId)
      .in("warehouse_id", warehouseIds)
      .neq("quantity", 0)
      .limit(5000),
    supabase
      .from("inventory_reservation_lines")
      .select(
        "variant_id, reserved_quantity, released_quantity, fulfilled_quantity, inventory_reservations!inner(status, deleted_at)"
      )
      .eq("organization_id", orgId)
      .in("warehouse_id", warehouseIds)
      .neq("inventory_reservations.status", "cancelled")
      .is("inventory_reservations.deleted_at", null)
      .limit(5000),
  ]);
  if (stock.error) return { success: false, error: stock.error.message };
  if (reserved.error) return { success: false, error: reserved.error.message };
  const variantIds = new Set<string>(
    ((stock.data ?? []) as Array<{ variant_id: string }>).map((row) => row.variant_id)
  );
  for (const row of (reserved.data ?? []) as unknown as Array<{
    variant_id: string;
    reserved_quantity: number | string;
    released_quantity: number | string;
    fulfilled_quantity: number | string;
  }>) {
    if (
      toNumber(row.reserved_quantity) -
        toNumber(row.released_quantity) -
        toNumber(row.fulfilled_quantity) >
      0
    )
      variantIds.add(row.variant_id);
  }
  if (variantIds.size === 0) return { success: true, data: [] };
  const { data, error } = await supabase
    .from("inventory_variants")
    .select("product_id")
    .eq("organization_id", orgId)
    .in("id", [...variantIds]);
  if (error) return { success: false, error: error.message };
  return {
    success: true,
    data: [...new Set(((data ?? []) as Array<{ product_id: string }>).map((v) => v.product_id))],
  };
}

/**
 * The list's extra rows in one request (inventory_products_enrich), or the
 * ten separate reads while the function is missing or fails.
 */
async function readEnrichRows(
  supabase: SupabaseClient,
  orgId: string,
  productIds: string[],
  unitIds: string[],
  branchId: string | null
): Promise<ServiceResult<EnrichRows>> {
  if (!viewRpcMissing.enrich) {
    const { data, error } = await (supabase as any).rpc("inventory_products_enrich", {
      p_org_id: orgId,
      p_product_ids: productIds,
      p_branch_id: branchId,
    });
    if (!error && data) return { success: true, data: enrichRowsFromJson(data) };
    if (isMissingFunction(error)) viewRpcMissing.enrich = true;
  }
  return InventoryProductsService.readEnrichRowsSeparately(
    supabase,
    orgId,
    productIds,
    unitIds,
    branchId
  );
}

/** The card: a list row plus the product's own fields and side rows. */
function toProductDetail(
  product: ProductRow,
  row: InventoryProductListRow,
  side: {
    images: InventoryProductImageRow[];
    unitConversions: InventoryProductUnitConversionRow[];
    codes: InventoryVariantCodeRow[];
    groupId: string | null;
    groupPath: string | null;
  }
): InventoryProductDetail {
  return {
    ...row,
    description: product.description,
    base_unit_id: product.base_unit_id,
    default_variant_id: product.default_variant_id,
    returnable: product.returnable,
    brand_name: product.brand_name,
    manufacturer_name: product.manufacturer_name,
    length_value: toNullableNumber(product.length_value),
    width_value: toNullableNumber(product.width_value),
    height_value: toNullableNumber(product.height_value),
    dimension_unit: product.dimension_unit,
    weight_value: toNullableNumber(product.weight_value),
    weight_unit: product.weight_unit,
    sales_description: product.sales_description,
    purchase_description: product.purchase_description,
    preferred_supplier_id: product.preferred_supplier_id,
    sales_account_code: product.sales_account_code,
    purchase_account_code: product.purchase_account_code,
    tax_code: product.tax_code,
    tax_rate_percent: toNullableNumber(product.tax_rate_percent),
    images: side.images,
    unit_conversions: side.unitConversions,
    codes: side.codes,
    group_id: side.groupId,
    group_path: side.groupPath,
    tags: row.tags,
    variants: row.variants,
  };
}

export class InventoryProductsService {
  static async listProducts(
    supabase: SupabaseClient,
    orgId: string,
    params: DataViewListParams,
    branchId?: string | null
  ): Promise<ServiceResult<PaginatedResult<InventoryProductListRow>>> {
    const groupVariants = params.filters.__group_variants !== false;
    const isVariantFilter = params.filters.is_variant;
    // Filter "Jednostka" / "Magazyn": the list counts the stock of those
    // magazyny instead of the branch, and shows only what is in them.
    const scope = await WarehouseStockService.resolveScope(
      supabase,
      orgId,
      branchId ?? null,
      filterIds(params.filters.warehouse_units),
      filterIds(params.filters.warehouses)
    );
    if (!scope.success) return { success: false, error: serviceError(scope) };
    const warehouseIds = scope.data;
    if (warehouseIds && warehouseIds.length === 0) {
      return {
        success: true,
        data: { rows: [], totalCount: 0, page: params.page, pageSize: params.pageSize },
      };
    }
    let query = supabase
      .from("inventory_products")
      .select(PRODUCT_COLUMNS, { count: "exact" })
      .eq("organization_id", orgId)
      .is("deleted_at", null);
    // Tag / custom-field filters resolve while the part-number search runs.
    const filteredProductIdsPromise = InventoryProductsService.resolveProductListFilterProductIds(
      supabase,
      orgId,
      params.filters
    );

    if (params.search) {
      // Zone 6: match the product name OR any of its variants' part number
      // (SKU) / barcode -- a warehouse search is usually by part number.
      const pattern = searchPattern(params.search);
      const { data: variantHits, error: variantHitsError } = await supabase
        .from("inventory_variants")
        .select("product_id")
        .eq("organization_id", orgId)
        .is("deleted_at", null)
        .or(`sku.ilike.${pattern},barcode.ilike.${pattern}`)
        .limit(500);
      // Otherwise a part-number search would quietly fall back to names only.
      if (variantHitsError) return { success: false, error: variantHitsError.message };
      const ids = [
        ...new Set(((variantHits ?? []) as Array<{ product_id: string }>).map((v) => v.product_id)),
      ];
      query =
        ids.length > 0
          ? query.or(`name.ilike.${pattern},id.in.(${ids.join(",")})`)
          : query.ilike("name", pattern);
    }

    const status = params.filters.status;
    if (typeof status === "string" && status) {
      query = query.eq("status", status);
    } else if (Array.isArray(status) && status.length) {
      query = query.in("status", status);
    }

    const productType = params.filters.product_type;
    if (typeof productType === "string" && productType) {
      query = query.eq("product_type", productType);
    } else if (Array.isArray(productType) && productType.length) {
      query = query.in("product_type", productType);
    }

    const columnFilters = productColumnFilters(params.filters);
    if (columnFilters.name) query = query.ilike("name", searchPattern(columnFilters.name));
    if (columnFilters.updatedFrom) query = query.gte("updated_at", columnFilters.updatedFrom);
    if (columnFilters.updatedTo) query = query.lt("updated_at", columnFilters.updatedTo);

    const filteredProductIds = await filteredProductIdsPromise;
    if (!filteredProductIds.success)
      return { success: false, error: serviceError(filteredProductIds) };
    if (filteredProductIds.data) {
      if (filteredProductIds.data.length === 0) {
        return {
          success: true,
          data: {
            rows: [],
            totalCount: 0,
            page: params.page,
            pageSize: params.pageSize,
          },
        };
      }
      query = query.in("id", filteredProductIds.data);
    }

    const from = (params.page - 1) * params.pageSize;
    const to = from + params.pageSize - 1;
    const shouldFlattenVariants = !groupVariants;
    if (shouldFlattenVariants) {
      let onlyIds = filteredProductIds.data;
      if (warehouseIds) {
        const inWarehouses = await productIdsInWarehouses(supabase, orgId, warehouseIds);
        if (!inWarehouses.success) return { success: false, error: serviceError(inWarehouses) };
        onlyIds = intersectProductIds(onlyIds, inWarehouses.data);
        if (onlyIds.length === 0) {
          return {
            success: true,
            data: { rows: [], totalCount: 0, page: params.page, pageSize: params.pageSize },
          };
        }
      }
      return InventoryProductsService.listUngroupedProductRows(
        supabase,
        orgId,
        params,
        branchId ?? null,
        onlyIds,
        from,
        to,
        typeof isVariantFilter === "boolean" ? isVariantFilter : null,
        warehouseIds
      );
    }

    // Stock sorts and the stock filter need the per-product sums of the
    // balances: the database orders and pages them.
    const stockFilter = Array.isArray(params.filters.stock)
      ? params.filters.stock.join(",")
      : typeof params.filters.stock === "string" && params.filters.stock
        ? params.filters.stock
        : null;
    if (
      STOCK_SORT_FIELDS.has(params.sort?.field ?? "") ||
      stockFilter ||
      columnFilters.ranges ||
      warehouseIds
    ) {
      return InventoryProductsService.listProductsByStock(
        supabase,
        orgId,
        params,
        branchId ?? null,
        filteredProductIds.data,
        stockFilter,
        warehouseIds
      );
    }

    const sortedQuery = applyProductSort(query, params.sort);
    const { data, error, count } = await sortedQuery.range(from, to);

    if (error) return { success: false, error: error.message };

    const products = (data ?? []) as ProductRow[];
    const rows = await InventoryProductsService.enrichProducts(supabase, orgId, products, branchId);
    if (!rows.success)
      return { success: false, error: (rows as { success: false; error: string }).error };

    return {
      success: true,
      data: {
        rows: rows.data,
        totalCount: count ?? rows.data.length,
        page: params.page,
        pageSize: params.pageSize,
      },
    };
  }

  /** One page in stock order (or with a stock filter): ids from the database, then rows. */
  private static async listProductsByStock(
    supabase: SupabaseClient,
    orgId: string,
    params: DataViewListParams,
    branchId: string | null,
    onlyIds: string[] | null,
    stockFilter: string | null,
    warehouseIds: string[] | null = null
  ): Promise<ServiceResult<PaginatedResult<InventoryProductListRow>>> {
    const list = (value: unknown) =>
      Array.isArray(value) && value.length
        ? (value as string[])
        : typeof value === "string" && value
          ? [value]
          : null;
    const columns = productColumnFilters(params.filters);
    // v3 sums the chosen magazyny; without that filter v2 is enough.
    const { data: page, error } = await (supabase as any).rpc(
      warehouseIds ? "inventory_product_page_by_stock_v3" : "inventory_product_page_by_stock_v2",
      {
        ...(warehouseIds ? { p_warehouse_ids: warehouseIds } : {}),
        p_org_id: orgId,
        p_branch_id: branchId,
        p_sort_field: params.sort?.field ?? null,
        p_ascending: params.sort?.direction === "asc",
        p_search: params.search ? searchPattern(params.search) : null,
        p_name: columns.name ? searchPattern(columns.name) : null,
        p_statuses: list(params.filters.status),
        p_types: list(params.filters.product_type),
        p_only_ids: onlyIds,
        p_stock: stockFilter,
        p_ranges: columns.ranges,
        p_updated_from: columns.updatedFrom,
        p_updated_to: columns.updatedTo,
        p_limit: params.pageSize,
        p_offset: (params.page - 1) * params.pageSize,
      }
    );
    if (error) return { success: false, error: error.message };
    const ordered = (page ?? []) as Array<{ product_id: string; total_count: number }>;
    const totalCount = Number(ordered[0]?.total_count ?? 0);
    if (ordered.length === 0) {
      return {
        success: true,
        data: { rows: [], totalCount, page: params.page, pageSize: params.pageSize },
      };
    }

    const ids = ordered.map((row) => row.product_id);
    const { data, error: productsError } = await supabase
      .from("inventory_products")
      .select(PRODUCT_COLUMNS)
      .eq("organization_id", orgId)
      .in("id", ids)
      .is("deleted_at", null);
    if (productsError) return { success: false, error: productsError.message };
    const rows = await InventoryProductsService.enrichProducts(
      supabase,
      orgId,
      (data ?? []) as ProductRow[],
      branchId,
      warehouseIds
    );
    if (!rows.success) return { success: false, error: serviceError(rows) };
    const position = new Map(ids.map((id, index) => [id, index]));
    return {
      success: true,
      data: {
        rows: [...rows.data].sort((a, b) => (position.get(a.id) ?? 0) - (position.get(b.id) ?? 0)),
        totalCount,
        page: params.page,
        pageSize: params.pageSize,
      },
    };
  }

  private static async listUngroupedProductRows(
    supabase: SupabaseClient,
    orgId: string,
    params: DataViewListParams,
    branchId: string | null,
    filteredProductIds: string[] | null,
    from: number,
    to: number,
    isVariantFilter: boolean | null,
    warehouseIds: string[] | null = null
  ): Promise<ServiceResult<PaginatedResult<InventoryProductListRow>>> {
    const client = supabase as any;
    let indexQuery = client
      .from("inventory_product_list_rows_v1")
      .select("product_id, variant_id", { count: "exact" })
      .eq("organization_id", orgId);

    if (params.search) {
      const pattern = searchPattern(params.search);
      indexQuery = indexQuery.or(
        `product_name.ilike.${pattern},variant_name.ilike.${pattern},variant_sku.ilike.${pattern}`
      );
    }

    const status = params.filters.status;
    if (typeof status === "string" && status) {
      indexQuery = indexQuery.eq("status", status);
    } else if (Array.isArray(status) && status.length) {
      indexQuery = indexQuery.in("status", status);
    }

    const productType = params.filters.product_type;
    if (typeof productType === "string" && productType) {
      indexQuery = indexQuery.eq("product_type", productType);
    } else if (Array.isArray(productType) && productType.length) {
      indexQuery = indexQuery.in("product_type", productType);
    }

    if (filteredProductIds) {
      indexQuery = indexQuery.in("product_id", filteredProductIds);
    }

    if (isVariantFilter !== null) {
      indexQuery = indexQuery.eq("is_variant_row", isVariantFilter);
    }
    const columnFilters = productColumnFilters(params.filters);
    if (columnFilters.name) {
      indexQuery = indexQuery.ilike("product_name", searchPattern(columnFilters.name));
    }
    if (columnFilters.updatedFrom)
      indexQuery = indexQuery.gte("updated_at", columnFilters.updatedFrom);
    if (columnFilters.updatedTo) indexQuery = indexQuery.lt("updated_at", columnFilters.updatedTo);

    const sortMap: Record<string, string> = {
      name: "variant_name",
      sku: "variant_sku",
      product_type: "product_type",
      status: "status",
      updated_at: "updated_at",
      on_hand_quantity: "updated_at",
      available_quantity: "updated_at",
    };
    const sortField = params.sort?.field ? sortMap[params.sort.field] : "updated_at";
    const sortAscending = params.sort?.direction === "asc";
    const {
      data: indexRowsData,
      error: indexError,
      count,
    } = await indexQuery
      .order(sortField ?? "updated_at", { ascending: sortAscending })
      .order("variant_id", { ascending: true })
      .range(from, to);

    if (indexError) return { success: false, error: indexError.message };
    const indexRows = (indexRowsData ?? []) as ProductListIndexRow[];
    if (indexRows.length === 0) {
      return {
        success: true,
        data: {
          rows: [],
          totalCount: count ?? 0,
          page: params.page,
          pageSize: params.pageSize,
        },
      };
    }

    const productIds = [...new Set(indexRows.map((row) => row.product_id))];
    const { data: productsData, error: productsError } = await supabase
      .from("inventory_products")
      .select(PRODUCT_COLUMNS)
      .eq("organization_id", orgId)
      .in("id", productIds)
      .is("deleted_at", null);
    if (productsError) return { success: false, error: productsError.message };

    const enriched = await InventoryProductsService.enrichProducts(
      supabase,
      orgId,
      (productsData ?? []) as ProductRow[],
      branchId,
      warehouseIds
    );
    if (!enriched.success) return { success: false, error: serviceError(enriched) };

    const flattened = InventoryProductsService.flattenProductRows(enriched.data);
    const rowsByVariantId = new Map<string, InventoryProductListRow>();
    for (const row of flattened) {
      const variantId = row.variant_id ?? row.variants[0]?.id;
      if (variantId) rowsByVariantId.set(variantId, row);
    }

    return {
      success: true,
      data: {
        rows: indexRows.flatMap((row) => {
          const item = rowsByVariantId.get(row.variant_id);
          return item ? [item] : [];
        }),
        totalCount: count ?? indexRows.length,
        page: params.page,
        pageSize: params.pageSize,
      },
    };
  }

  static async getProductDetail(
    supabase: SupabaseClient,
    orgId: string,
    productId: string,
    branchId?: string | null
  ): Promise<ServiceResult<InventoryProductDetail | null>> {
    const normalizedProductId = productId.includes("::") ? productId.split("::")[0] : productId;
    // The whole card in one request (inventory_product_card); the separate
    // reads below while the function is missing or fails.
    if (!viewRpcMissing.card) {
      const { data: card, error: cardError } = await (supabase as any).rpc(
        "inventory_product_card",
        { p_org_id: orgId, p_product_id: normalizedProductId, p_branch_id: branchId ?? null }
      );
      if (!cardError && card) {
        const json = card as ProductCardJson;
        if (!json.product) return { success: true, data: null };
        const product = json.product;
        const [row] = InventoryProductsService.buildEnrichedProducts(
          [product],
          enrichRowsFromJson(json.enrich)
        );
        return {
          success: true,
          data: toProductDetail(product, row, {
            images: (json.images ?? []).map((image) => ({
              ...image,
              file_size: toNullableNumber(image.file_size),
              sort_order: toNumber(image.sort_order),
              is_primary: Boolean(image.is_primary),
            })),
            unitConversions: (json.conversions ?? []).map((conversion) => ({
              ...conversion,
              factor: toNumber(conversion.factor),
            })),
            codes: json.codes ?? [],
            groupId: product.group_id ?? null,
            groupPath: json.group_path ?? null,
          }),
        };
      }
      if (isMissingFunction(cardError)) viewRpcMissing.card = true;
    }
    // The card's images and unit conversions need only the id: they are read
    // alongside the product instead of after it.
    const sidePromise = Promise.all([
      InventoryProductsService.listProductImages(supabase, orgId, normalizedProductId),
      InventoryProductsService.listProductUnitConversions(supabase, orgId, normalizedProductId),
      InventoryProductsService.listProductCodes(supabase, orgId, normalizedProductId),
      InventoryProductGroupsService.getProductGroupId(supabase, orgId, normalizedProductId).then(
        async (groupId) => ({
          groupId,
          groupPath: await InventoryProductGroupsService.getGroupPath(supabase, orgId, groupId),
        })
      ),
    ]);
    const { data, error } = await supabase
      .from("inventory_products")
      .select(PRODUCT_COLUMNS)
      .eq("organization_id", orgId)
      .eq("id", normalizedProductId)
      .is("deleted_at", null)
      .maybeSingle();

    if (error) return { success: false, error: error.message };
    if (!data) return { success: true, data: null };

    const [enriched, [images, unitConversions, codes, group]] = await Promise.all([
      InventoryProductsService.enrichProducts(supabase, orgId, [data as ProductRow], branchId),
      sidePromise,
    ]);
    if (!enriched.success)
      return { success: false, error: (enriched as { success: false; error: string }).error };

    return {
      success: true,
      data: toProductDetail(data as ProductRow, enriched.data[0], {
        images,
        unitConversions,
        codes,
        groupId: group.groupId,
        groupPath: group.groupPath,
      }),
    };
  }

  static async createProduct(
    supabase: SupabaseClient,
    orgId: string,
    input: CreateInventoryProductInput,
    userId: string
  ): Promise<ServiceResult<{ product_id: string; variant_id: string; sku: string }>> {
    const { data, error } = await supabase.rpc("inventory_create_product_with_default_variant", {
      p_organization_id: orgId,
      p_name: input.name,
      p_product_type: input.product_type,
      p_base_unit_id: input.base_unit_id,
      p_sku: input.sku ?? null,
      p_description: input.description ?? null,
      p_actor_user_id: userId,
    });

    if (error) return { success: false, error: error.message };
    const created = data as { product_id: string; variant_id: string; sku: string };

    const { error: metadataError } = await supabase
      .from("inventory_products")
      .update({
        returnable: input.returnable ?? true,
        brand_name: input.brand_name?.trim() || null,
        manufacturer_name: input.manufacturer_name?.trim() || null,
        length_value: input.length_value ?? null,
        width_value: input.width_value ?? null,
        height_value: input.height_value ?? null,
        dimension_unit: input.dimension_unit?.trim() || null,
        weight_value: input.weight_value ?? null,
        weight_unit: input.weight_unit?.trim() || null,
        sales_description: input.sales_description ?? null,
        purchase_description: input.purchase_description ?? null,
        preferred_supplier_id: input.preferred_supplier_id ?? null,
        sales_account_code: input.sales_account_code?.trim() || null,
        purchase_account_code: input.purchase_account_code?.trim() || null,
        tax_code: input.tax_code?.trim() || null,
        tax_rate_percent: input.tax_rate_percent ?? null,
        updated_by: userId,
      })
      .eq("organization_id", orgId)
      .eq("id", created.product_id);

    if (metadataError) return { success: false, error: metadataError.message };
    return { success: true, data: created };
  }

  static async createEnhancedProduct(
    supabase: SupabaseClient,
    orgId: string,
    input: CreateEnhancedInventoryProductInput,
    userId: string
  ): Promise<ServiceResult<{ product_id: string; variant_ids: string[]; sku: string }>> {
    const variants = (input.variants ?? []).filter((variant) => variant.name.trim().length > 0);
    const skus = variants.length
      ? variants.map((variant) => variant.sku)
      : ([input.sku].filter(Boolean) as string[]);
    const collisions = await InventoryProductsService.checkSkuCollisions(supabase, orgId, skus);
    if (!collisions.success) return { success: false, error: serviceError(collisions) };
    if (collisions.data.length > 0) {
      return {
        success: false,
        error: `SKU already exists: ${collisions.data.map((collision) => collision.sku).join(", ")}`,
      };
    }

    const { data, error } = await supabase.rpc("inventory_create_enhanced_product", {
      p_organization_id: orgId,
      p_product: {
        name: input.name,
        product_type: input.product_type,
        base_unit_id: input.base_unit_id,
        sku: input.sku ?? null,
        description: input.description ?? null,
        returnable: input.returnable ?? true,
        brand_name: input.brand_name ?? null,
        manufacturer_name: input.manufacturer_name ?? null,
        length_value: input.length_value ?? null,
        width_value: input.width_value ?? null,
        height_value: input.height_value ?? null,
        dimension_unit: input.dimension_unit ?? null,
        weight_value: input.weight_value ?? null,
        weight_unit: input.weight_unit ?? null,
        sales_description: input.sales_description ?? null,
        purchase_description: input.purchase_description ?? null,
        preferred_supplier_id: input.preferred_supplier_id ?? null,
        sales_account_code: input.sales_account_code ?? null,
        purchase_account_code: input.purchase_account_code ?? null,
        tax_code: input.tax_code ?? null,
        tax_rate_percent: input.tax_rate_percent ?? null,
      },
      p_attributes: input.attributes ?? [],
      p_variants: variants,
      p_tags: input.tags ?? [],
      p_custom_fields: input.custom_fields ?? [],
      p_unit_conversions: input.unit_conversions ?? [],
      p_branch_id: input.branch_id ?? null,
      p_actor_user_id: userId,
    });

    if (error) return { success: false, error: error.message };
    const created = data as { product_id: string; variant_ids: string[]; sku: string };
    const createdVariantIds = Array.isArray(created.variant_ids) ? created.variant_ids : [];

    // inventory_create_enhanced_product does not accept default_supplier_id
    // (it wasn't part of that RPC's payload contract) — apply it with a
    // follow-up plain UPDATE per variant that set one, matched positionally
    // to the variants input array, mirroring the accounting-fields/opening-
    // stock follow-up pattern already used in this method rather than
    // modifying the RPC itself.
    if (variants.length > 0) {
      for (let i = 0; i < variants.length; i++) {
        const variantId = createdVariantIds[i];
        const defaultSupplierId = variants[i].default_supplier_id;
        if (!variantId || defaultSupplierId === undefined) continue;
        const { error: supplierError } = await supabase
          .from("inventory_variants")
          .update({ default_supplier_id: defaultSupplierId, updated_by: userId })
          .eq("organization_id", orgId)
          .eq("id", variantId);
        if (supplierError) {
          await InventoryProductsService.cleanupFailedEnhancedProductCreate(
            supabase,
            orgId,
            created.product_id,
            userId
          );
          return { success: false, error: supplierError.message };
        }
      }
    }

    if (
      input.sales_account_code ||
      input.purchase_account_code ||
      input.tax_code ||
      input.tax_rate_percent != null
    ) {
      const { error: accountingError } = await supabase
        .from("inventory_products")
        .update({
          sales_account_code: input.sales_account_code?.trim() || null,
          purchase_account_code: input.purchase_account_code?.trim() || null,
          tax_code: input.tax_code?.trim() || null,
          tax_rate_percent: input.tax_rate_percent ?? null,
          updated_by: userId,
        })
        .eq("organization_id", orgId)
        .eq("id", created.product_id);
      if (accountingError) {
        await InventoryProductsService.cleanupFailedEnhancedProductCreate(
          supabase,
          orgId,
          created.product_id,
          userId
        );
        return { success: false, error: accountingError.message };
      }
    }

    if (input.track_inventory && input.branch_id && input.opening_location_id) {
      const variantsWithIds = variants.length
        ? variants.map((variant, index) => ({ variant, id: createdVariantIds[index] }))
        : [
            {
              variant: { sku: created.sku, name: input.name } as EnhancedVariantInput,
              id: createdVariantIds[0],
            },
          ];
      const openingResult = await InventoryProductsService.createOpeningStockMovement(
        supabase,
        orgId,
        input.branch_id,
        input.opening_location_id,
        input.base_unit_id,
        created.product_id,
        variantsWithIds.filter((row): row is { id: string; variant: EnhancedVariantInput } =>
          Boolean(row.id)
        ),
        userId
      );
      if (!openingResult.success) {
        await InventoryProductsService.cleanupFailedEnhancedProductCreate(
          supabase,
          orgId,
          created.product_id,
          userId
        );
        return { success: false, error: serviceError(openingResult) };
      }
    }

    return {
      success: true,
      data: { product_id: created.product_id, variant_ids: createdVariantIds, sku: created.sku },
    };
  }

  /**
   * Creates the parts a quick import (svwms matcher → PZ) does not find in the
   * catalog, all in one call and one transaction. A SKU that already exists
   * (same fingerprint) comes back as that variant with existing: true instead
   * of failing. Returns null when the RPC is not deployed yet, so the caller
   * can fall back to creating the parts one by one.
   */
  static async createImportProducts(
    supabase: SupabaseClient,
    orgId: string,
    products: Array<{ key: string; sku: string; name: string; unit_id: string }>,
    userId: string
  ): Promise<ServiceResult<ImportProductResult[] | null>> {
    const { data, error } = await supabase.rpc("inventory_create_import_products", {
      p_organization_id: orgId,
      p_products: products,
      p_actor_user_id: userId,
    });
    if (error) {
      if (error.code === "PGRST202" || error.code === "42883") return { success: true, data: null };
      return { success: false, error: error.message };
    }
    return { success: true, data: (Array.isArray(data) ? data : []) as ImportProductResult[] };
  }

  static async updateProduct(
    supabase: SupabaseClient,
    orgId: string,
    input: UpdateInventoryProductInput,
    userId: string
  ): Promise<ServiceResult<{ id: string }>> {
    const { data, error } = await supabase
      .from("inventory_products")
      .update({
        name: input.name,
        description: input.description,
        product_type: input.product_type,
        base_unit_id: input.base_unit_id,
        status: input.status,
        returnable: input.returnable,
        brand_name: input.brand_name?.trim() || null,
        manufacturer_name: input.manufacturer_name?.trim() || null,
        length_value: input.length_value ?? null,
        width_value: input.width_value ?? null,
        height_value: input.height_value ?? null,
        dimension_unit: input.dimension_unit?.trim() || null,
        weight_value: input.weight_value ?? null,
        weight_unit: input.weight_unit?.trim() || null,
        sales_description: input.sales_description ?? null,
        purchase_description: input.purchase_description ?? null,
        preferred_supplier_id: input.preferred_supplier_id ?? null,
        sales_account_code: input.sales_account_code?.trim() || null,
        purchase_account_code: input.purchase_account_code?.trim() || null,
        tax_code: input.tax_code?.trim() || null,
        tax_rate_percent: input.tax_rate_percent ?? null,
        updated_by: userId,
      })
      .eq("organization_id", orgId)
      .eq("id", input.id)
      .is("deleted_at", null)
      .select("id")
      .single();

    if (error) return { success: false, error: error.message };

    // Tags and unit conversions do not depend on each other. The edit form
    // reloads the card itself, so the full detail is not read back here.
    const [tagResult, unitConversionResult] = await Promise.all([
      input.tags
        ? InventoryProductsService.ensureTagsForProduct(
            supabase,
            orgId,
            input.id,
            input.tags,
            userId
          )
        : Promise.resolve({ success: true as const, data: undefined }),
      input.unit_conversions
        ? InventoryProductsService.replaceProductUnitConversions(
            supabase,
            orgId,
            input.id,
            input.unit_conversions,
            userId
          )
        : Promise.resolve({ success: true as const, data: undefined }),
    ]);
    if (!tagResult.success) return { success: false, error: serviceError(tagResult) };
    if (!unitConversionResult.success)
      return { success: false, error: serviceError(unitConversionResult) };

    return { success: true, data: { id: (data as { id: string }).id } };
  }

  static async replaceVariantOptions(
    supabase: SupabaseClient,
    orgId: string,
    variantId: string,
    options: Array<{ name: string; value: string }>,
    userId: string
  ): Promise<ServiceResult<{ variant_id: string }>> {
    const { data: variant, error: variantError } = await supabase
      .from("inventory_variants")
      .select("id")
      .eq("organization_id", orgId)
      .eq("id", variantId)
      .is("deleted_at", null)
      .maybeSingle();
    if (variantError) return { success: false, error: variantError.message };
    if (!variant) return { success: false, error: "Variant not found" };

    const attributes = options
      .map((option) => ({
        name: option.name.trim(),
        values: [option.value.trim()],
      }))
      .filter((option) => option.name && option.values[0]);

    const attributeValues = await InventoryProductsService.ensureAttributeValues(
      supabase,
      orgId,
      attributes,
      userId
    );
    if (!attributeValues.success) return { success: false, error: serviceError(attributeValues) };

    const optionValueIds = attributes
      .map((option) =>
        attributeValues.data.get(`${option.name.toLowerCase()}::${option.values[0].toLowerCase()}`)
      )
      .filter((id): id is string => Boolean(id));

    const { error: deleteError } = await supabase
      .from("inventory_variant_option_values")
      .delete()
      .eq("organization_id", orgId)
      .eq("variant_id", variantId);
    if (deleteError) return { success: false, error: deleteError.message };

    const optionResult = await InventoryProductsService.setVariantOptionValues(
      supabase,
      orgId,
      variantId,
      optionValueIds,
      userId
    );
    if (!optionResult.success) return optionResult;

    await supabase
      .from("inventory_variants")
      .update({ updated_by: userId })
      .eq("organization_id", orgId)
      .eq("id", variantId);

    return { success: true, data: { variant_id: variantId } };
  }

  static async archiveProduct(
    supabase: SupabaseClient,
    orgId: string,
    productId: string,
    userId: string
  ): Promise<ServiceResult<{ id: string }>> {
    const { data, error } = await supabase
      .from("inventory_products")
      .update({
        status: "archived",
        archived_at: new Date().toISOString(),
        archived_by: userId,
        updated_by: userId,
      })
      .eq("organization_id", orgId)
      .eq("id", productId)
      .is("deleted_at", null)
      .select("id")
      .single();

    if (error) return { success: false, error: error.message };
    return { success: true, data: data as { id: string } };
  }

  static async listUnits(
    supabase: SupabaseClient,
    orgId: string
  ): Promise<ServiceResult<InventoryUnitRow[]>> {
    const { data, error } = await supabase
      .from("inventory_units")
      .select(UNIT_COLUMNS)
      .eq("organization_id", orgId)
      .is("deleted_at", null)
      .order("code", { ascending: true });

    if (error) return { success: false, error: error.message };
    return { success: true, data: (data ?? []) as InventoryUnitRow[] };
  }

  static async createUnit(
    supabase: SupabaseClient,
    orgId: string,
    input: CreateInventoryUnitInput,
    userId: string
  ): Promise<ServiceResult<InventoryUnitRow>> {
    const { data, error } = await supabase
      .from("inventory_units")
      .insert({
        organization_id: orgId,
        code: input.code.trim().toUpperCase(),
        name: input.name.trim(),
        unit_kind: input.unit_kind,
        precision: input.precision ?? 0,
        created_by: userId,
        updated_by: userId,
      })
      .select(UNIT_COLUMNS)
      .single();

    if (error) return { success: false, error: error.message };
    return { success: true, data: data as InventoryUnitRow };
  }

  static async archiveUnit(
    supabase: SupabaseClient,
    orgId: string,
    unitId: string,
    userId: string
  ): Promise<ServiceResult<{ id: string }>> {
    const { error } = await supabase
      .from("inventory_units")
      .update({ deleted_at: new Date().toISOString(), updated_by: userId })
      .eq("organization_id", orgId)
      .eq("id", unitId)
      .is("deleted_at", null);

    if (error) return { success: false, error: error.message };
    const client = supabase as any;
    const { error: conversionError } = await client
      .from("inventory_unit_conversions")
      .update({ deleted_at: new Date().toISOString() })
      .eq("organization_id", orgId)
      .is("deleted_at", null)
      .or(`from_unit_id.eq.${unitId},to_unit_id.eq.${unitId}`);

    if (conversionError) return { success: false, error: conversionError.message };
    return { success: true, data: { id: unitId } };
  }

  static async listUnitConversions(
    supabase: SupabaseClient,
    orgId: string
  ): Promise<ServiceResult<InventoryUnitConversionRow[]>> {
    const client = supabase as any;
    const { data, error } = await client
      .from("inventory_unit_conversions")
      .select(
        "id, from_unit_id, to_unit_id, factor, from_unit:inventory_units!from_unit_id(code), to_unit:inventory_units!to_unit_id(code)"
      )
      .eq("organization_id", orgId)
      .is("deleted_at", null)
      .order("created_at", { ascending: true });

    if (error) return { success: false, error: error.message };
    return {
      success: true,
      data: (
        (data ?? []) as Array<{
          id: string;
          from_unit_id: string;
          to_unit_id: string;
          factor: number | string;
          from_unit?: { code?: string | null } | null;
          to_unit?: { code?: string | null } | null;
        }>
      ).map((row) => ({
        id: row.id,
        from_unit_id: row.from_unit_id,
        to_unit_id: row.to_unit_id,
        from_unit_code: row.from_unit?.code ?? "",
        to_unit_code: row.to_unit?.code ?? "",
        factor: toNumber(row.factor),
      })),
    };
  }

  static async archiveUnitConversion(
    supabase: SupabaseClient,
    orgId: string,
    conversionId: string,
    _userId: string
  ): Promise<ServiceResult<{ id: string }>> {
    const client = supabase as any;
    const { error } = await client
      .from("inventory_unit_conversions")
      .update({ deleted_at: new Date().toISOString() })
      .eq("organization_id", orgId)
      .eq("id", conversionId)
      .is("deleted_at", null);

    if (error) return { success: false, error: error.message };
    return { success: true, data: { id: conversionId } };
  }

  static async listTaxRates(
    supabase: SupabaseClient,
    orgId: string
  ): Promise<ServiceResult<InventoryTaxRateRow[]>> {
    const client = supabase as any;
    const { data, error } = await client
      .from("inventory_tax_rates")
      .select("id, name, code, rate_percent, is_default")
      .eq("organization_id", orgId)
      .is("deleted_at", null)
      .order("is_default", { ascending: false })
      .order("rate_percent", { ascending: true })
      .order("name", { ascending: true });

    if (error) return { success: false, error: error.message };
    return {
      success: true,
      data: ((data ?? []) as Array<InventoryTaxRateRow & { rate_percent: number | string }>).map(
        (row) => ({
          ...row,
          rate_percent: toNumber(row.rate_percent),
          is_default: Boolean(row.is_default),
        })
      ),
    };
  }

  static async createTaxRate(
    supabase: SupabaseClient,
    orgId: string,
    input: { name: string; code: string; rate_percent: number; is_default?: boolean },
    userId: string
  ): Promise<ServiceResult<InventoryTaxRateRow>> {
    const client = supabase as any;
    if (input.is_default) {
      const { error: clearError } = await client
        .from("inventory_tax_rates")
        .update({ is_default: false, updated_by: userId })
        .eq("organization_id", orgId)
        .is("deleted_at", null);
      if (clearError) return { success: false, error: clearError.message };
    }

    const { data, error } = await client
      .from("inventory_tax_rates")
      .insert({
        organization_id: orgId,
        name: input.name.trim(),
        code: input.code.trim().toUpperCase(),
        rate_percent: input.rate_percent,
        is_default: input.is_default ?? false,
        created_by: userId,
        updated_by: userId,
      })
      .select("id, name, code, rate_percent, is_default")
      .single();

    if (error) return { success: false, error: error.message };
    const row = data as InventoryTaxRateRow & { rate_percent: number | string };
    return {
      success: true,
      data: {
        ...row,
        rate_percent: toNumber(row.rate_percent),
        is_default: Boolean(row.is_default),
      },
    };
  }

  static async archiveTaxRate(
    supabase: SupabaseClient,
    orgId: string,
    taxRateId: string,
    userId: string
  ): Promise<ServiceResult<{ id: string }>> {
    const client = supabase as any;
    const { error } = await client
      .from("inventory_tax_rates")
      .update({ deleted_at: new Date().toISOString(), updated_by: userId })
      .eq("organization_id", orgId)
      .eq("id", taxRateId)
      .is("deleted_at", null);

    if (error) return { success: false, error: error.message };
    return { success: true, data: { id: taxRateId } };
  }

  static async listBrands(
    supabase: SupabaseClient,
    orgId: string
  ): Promise<ServiceResult<InventoryMasterDataRow[]>> {
    const client = supabase as any;
    const { data, error } = await client
      .from("inventory_brands")
      .select("id, name")
      .eq("organization_id", orgId)
      .eq("status", "active")
      .is("deleted_at", null)
      .order("name", { ascending: true });

    if (error) return { success: false, error: error.message };
    return { success: true, data: (data ?? []) as InventoryMasterDataRow[] };
  }

  static async createBrand(
    supabase: SupabaseClient,
    orgId: string,
    name: string,
    userId: string
  ): Promise<ServiceResult<InventoryMasterDataRow>> {
    const client = supabase as any;
    const { data, error } = await client
      .from("inventory_brands")
      .insert({
        organization_id: orgId,
        name: name.trim(),
        created_by: userId,
        updated_by: userId,
      })
      .select("id, name")
      .single();

    if (error) return { success: false, error: error.message };
    return { success: true, data: data as InventoryMasterDataRow };
  }

  static async listManufacturers(
    supabase: SupabaseClient,
    orgId: string
  ): Promise<ServiceResult<InventoryMasterDataRow[]>> {
    const client = supabase as any;
    const { data, error } = await client
      .from("inventory_manufacturers")
      .select("id, name")
      .eq("organization_id", orgId)
      .eq("status", "active")
      .is("deleted_at", null)
      .order("name", { ascending: true });

    if (error) return { success: false, error: error.message };
    return { success: true, data: (data ?? []) as InventoryMasterDataRow[] };
  }

  static async createManufacturer(
    supabase: SupabaseClient,
    orgId: string,
    name: string,
    userId: string
  ): Promise<ServiceResult<InventoryMasterDataRow>> {
    const client = supabase as any;
    const { data, error } = await client
      .from("inventory_manufacturers")
      .insert({
        organization_id: orgId,
        name: name.trim(),
        created_by: userId,
        updated_by: userId,
      })
      .select("id, name")
      .single();

    if (error) return { success: false, error: error.message };
    return { success: true, data: data as InventoryMasterDataRow };
  }

  static async listVariantOptions(
    supabase: SupabaseClient,
    orgId: string,
    branchId?: string | null
  ): Promise<ServiceResult<InventoryVariantOption[]>> {
    const { data: variantsData, error: variantsError } = await supabase
      .from("inventory_variants")
      .select("id, product_id, sku")
      .eq("organization_id", orgId)
      .eq("status", "active")
      .is("deleted_at", null)
      .order("sku", { ascending: true })
      .limit(500);

    if (variantsError) return { success: false, error: variantsError.message };
    const variants = (variantsData ?? []) as Array<{ id: string; product_id: string; sku: string }>;
    if (variants.length === 0) return { success: true, data: [] };

    const productIds = [...new Set(variants.map((v) => v.product_id))];
    const { data: productsData, error: productsError } = await supabase
      .from("inventory_products")
      .select("id, name, base_unit_id")
      .eq("organization_id", orgId)
      .eq("status", "active")
      .is("deleted_at", null)
      .in("id", productIds);

    if (productsError) return { success: false, error: productsError.message };
    const products = (productsData ?? []) as ProductRow[];
    const unitIds = [...new Set(products.map((p) => p.base_unit_id))];
    const { data: unitsData, error: unitsError } = unitIds.length
      ? await supabase
          .from("inventory_units")
          .select(UNIT_COLUMNS)
          .eq("organization_id", orgId)
          .in("id", unitIds)
      : { data: [], error: null };

    if (unitsError) return { success: false, error: unitsError.message };

    const productsById = new Map(products.map((p) => [p.id, p]));
    const unitsById = new Map(
      ((unitsData ?? []) as InventoryUnitRow[]).map((unit) => [unit.id, unit])
    );
    const stockByVariant = new Map<
      string,
      {
        on_hand_quantity: number;
        available_quantity: number;
        locations: VariantLocationStock[];
      }
    >();

    if (branchId) {
      const variantIds = variants.map((variant) => variant.id);
      const { data: balancesData, error: balancesError } = await supabase
        .from("inventory_balances")
        .select("variant_id, location_id, on_hand_quantity, available_quantity")
        .eq("organization_id", orgId)
        .eq("branch_id", branchId)
        .in("variant_id", variantIds);

      if (balancesError) return { success: false, error: balancesError.message };

      const balances = (balancesData ?? []) as BalanceRow[];
      const locationIds = [
        ...new Set(
          balances
            .map((balance) => balance.location_id)
            .filter((locationId): locationId is string => Boolean(locationId))
        ),
      ];
      const { data: locationsData, error: locationsError } = locationIds.length
        ? await supabase
            .from("warehouse_locations")
            .select("id, name, code")
            .eq("organization_id", orgId)
            .eq("branch_id", branchId)
            .in("id", locationIds)
        : { data: [], error: null };

      if (locationsError) return { success: false, error: locationsError.message };

      const locationsById = new Map(
        ((locationsData ?? []) as Array<{ id: string; name: string; code: string | null }>).map(
          (location) => [location.id, location]
        )
      );

      for (const balance of balances) {
        const current =
          stockByVariant.get(balance.variant_id) ??
          ({ on_hand_quantity: 0, available_quantity: 0, locations: [] } satisfies {
            on_hand_quantity: number;
            available_quantity: number;
            locations: VariantLocationStock[];
          });
        const onHand = toNumber(balance.on_hand_quantity);
        const available = toNumber(balance.available_quantity);
        current.on_hand_quantity += onHand;
        current.available_quantity += available;

        if (balance.location_id) {
          const location = locationsById.get(balance.location_id);
          current.locations.push({
            location_id: balance.location_id,
            location_name: location?.name ?? "",
            location_code: location?.code ?? null,
            on_hand_quantity: onHand,
            available_quantity: available,
          });
        }

        stockByVariant.set(balance.variant_id, current);
      }
    }

    return {
      success: true,
      data: variants
        .map((variant): InventoryVariantOption | null => {
          const product = productsById.get(variant.product_id);
          if (!product) return null;
          const unit = unitsById.get(product.base_unit_id);
          return {
            id: variant.id,
            sku: variant.sku,
            label: `${variant.sku} - ${product.name}`,
            product_name: product.name,
            unit_id: product.base_unit_id,
            unit_code: unit?.code ?? "",
            on_hand_quantity: stockByVariant.get(variant.id)?.on_hand_quantity ?? 0,
            available_quantity: stockByVariant.get(variant.id)?.available_quantity ?? 0,
            location_count: stockByVariant.get(variant.id)?.locations.length ?? 0,
            location_summaries: stockByVariant.get(variant.id)?.locations ?? [],
          };
        })
        .filter((row): row is InventoryVariantOption => row !== null),
    };
  }

  static async listOptionGroupsWithValues(
    supabase: SupabaseClient,
    orgId: string
  ): Promise<
    ServiceResult<Array<{ id: string; name: string; values: Array<{ id: string; value: string }> }>>
  > {
    const { data: groupsData, error: groupsError } = await supabase
      .from("inventory_option_groups")
      .select("id, name")
      .eq("organization_id", orgId)
      .is("deleted_at", null)
      .order("display_order", { ascending: true })
      .order("name", { ascending: true });
    if (groupsError) return { success: false, error: groupsError.message };

    const groups = (groupsData ?? []) as Array<{ id: string; name: string }>;
    const groupIds = groups.map((group) => group.id);
    const { data: valuesData, error: valuesError } = groupIds.length
      ? await supabase
          .from("inventory_option_values")
          .select("id, option_group_id, value")
          .eq("organization_id", orgId)
          .in("option_group_id", groupIds)
          .is("deleted_at", null)
          .order("display_order", { ascending: true })
          .order("value", { ascending: true })
      : { data: [], error: null };
    if (valuesError) return { success: false, error: valuesError.message };

    const valuesByGroup = new Map<string, Array<{ id: string; value: string }>>();
    for (const value of (valuesData ?? []) as Array<{
      id: string;
      option_group_id: string;
      value: string;
    }>) {
      const values = valuesByGroup.get(value.option_group_id) ?? [];
      values.push({ id: value.id, value: value.value });
      valuesByGroup.set(value.option_group_id, values);
    }

    return {
      success: true,
      data: groups.map((group) => ({
        ...group,
        values: valuesByGroup.get(group.id) ?? [],
      })),
    };
  }

  /**
   * A6 simplification pass: MOVED from InventoryEnterpriseService (the
   * architecture compression review's own "kitchen sink" finding) --
   * catalog-domain methods belong with the rest of product/variant CRUD.
   * Body unchanged from the original, byte-for-byte other than swapping
   * the shared `errorMessage` reference for this file's own local copy
   * (see its own doc comment above).
   */
  static async createOptionGroup(
    supabase: SupabaseClient,
    orgId: string,
    input: CreateOptionGroupInput
  ): Promise<ServiceResult<{ id: string }>> {
    const { data, error } = await supabase
      .from("inventory_option_groups")
      .insert({
        organization_id: orgId,
        name: input.name.trim(),
        display_order: input.display_order ?? 0,
        created_by: input.actor_user_id ?? null,
        updated_by: input.actor_user_id ?? null,
      })
      .select("id")
      .single();

    if (error) return { success: false, error: errorMessage(error) };
    return { success: true, data: data as { id: string } };
  }

  /** A6 simplification pass: MOVED from InventoryEnterpriseService, see
   *  createOptionGroup's own doc comment above. */
  static async createOptionValue(
    supabase: SupabaseClient,
    orgId: string,
    input: CreateOptionValueInput
  ): Promise<ServiceResult<{ id: string }>> {
    const { data, error } = await supabase
      .from("inventory_option_values")
      .insert({
        organization_id: orgId,
        option_group_id: input.option_group_id,
        value: input.value.trim(),
        display_order: input.display_order ?? 0,
        created_by: input.actor_user_id ?? null,
        updated_by: input.actor_user_id ?? null,
      })
      .select("id")
      .single();

    if (error) return { success: false, error: errorMessage(error) };
    return { success: true, data: data as { id: string } };
  }

  /** A6 simplification pass: MOVED from InventoryEnterpriseService, see
   *  createOptionGroup's own doc comment above. */
  static async generateVariants(
    supabase: SupabaseClient,
    orgId: string,
    input: GenerateVariantInput
  ): Promise<ServiceResult<{ variant_ids: string[] }>> {
    const { data: product, error: productError } = await supabase
      .from("inventory_products")
      .select("id")
      .eq("organization_id", orgId)
      .eq("id", input.product_id)
      .is("deleted_at", null)
      .single();
    if (productError || !product) return { success: false, error: errorMessage(productError) };

    const valueIds = [...new Set(input.variants.flatMap((variant) => variant.option_value_ids))];
    const { data: values, error: valuesError } = valueIds.length
      ? await supabase
          .from("inventory_option_values")
          .select("id, option_group_id")
          .eq("organization_id", orgId)
          .in("id", valueIds)
      : { data: [], error: null };
    if (valuesError) return { success: false, error: errorMessage(valuesError) };

    const valuesById = new Map(
      ((values ?? []) as Array<{ id: string; option_group_id: string }>).map((value) => [
        value.id,
        value,
      ])
    );

    const createdVariantIds: string[] = [];

    for (const variant of input.variants) {
      const optionRows = variant.option_value_ids.map((optionValueId) => {
        const optionValue = valuesById.get(optionValueId);
        if (!optionValue) return null;
        return optionValue;
      });
      if (optionRows.some((row) => row === null)) {
        return { success: false, error: "Generated variant contains an invalid option value" };
      }

      const validOptionRows = optionRows as Array<{ id: string; option_group_id: string }>;
      const uniqueGroupCount = new Set(validOptionRows.map((row) => row.option_group_id)).size;
      if (uniqueGroupCount !== validOptionRows.length) {
        return {
          success: false,
          error: "Each generated variant can use only one value per option group",
        };
      }

      const { data: created, error: createError } = await supabase
        .from("inventory_variants")
        .insert({
          organization_id: orgId,
          product_id: input.product_id,
          sku: variant.sku.trim(),
          name: variant.name.trim(),
          is_default: false,
          barcode: variant.barcode ?? null,
          purchase_price: variant.purchase_price ?? null,
          sales_price: variant.sales_price ?? null,
          price_currency: variant.price_currency ?? null,
          created_by: input.actor_user_id ?? null,
          updated_by: input.actor_user_id ?? null,
        })
        .select("id")
        .single();

      if (createError) return { success: false, error: errorMessage(createError) };
      const variantId = (created as { id: string }).id;
      createdVariantIds.push(variantId);

      if (validOptionRows.length > 0) {
        const { error: optionInsertError } = await supabase
          .from("inventory_variant_option_values")
          .insert(
            validOptionRows.map((row) => ({
              organization_id: orgId,
              variant_id: variantId,
              option_group_id: row.option_group_id,
              option_value_id: row.id,
            }))
          );

        if (optionInsertError) return { success: false, error: errorMessage(optionInsertError) };
      }
    }

    return { success: true, data: { variant_ids: createdVariantIds } };
  }

  /** A6 simplification pass: MOVED from InventoryEnterpriseService, see
   *  createOptionGroup's own doc comment above. */
  static async updateVariantPricing(
    supabase: SupabaseClient,
    orgId: string,
    variantId: string,
    input: {
      purchase_price?: number | null;
      sales_price?: number | null;
      price_currency?: string | null;
      actor_user_id?: string | null;
    }
  ): Promise<ServiceResult<{ id: string }>> {
    const { data, error } = await supabase
      .from("inventory_variants")
      .update({
        purchase_price: input.purchase_price,
        sales_price: input.sales_price,
        price_currency: input.price_currency,
        updated_by: input.actor_user_id ?? null,
      })
      .eq("organization_id", orgId)
      .eq("id", variantId)
      .select("id")
      .single();

    if (error) return { success: false, error: errorMessage(error) };
    return { success: true, data: data as { id: string } };
  }

  /** A6 simplification pass: MOVED from InventoryEnterpriseService, see
   *  createOptionGroup's own doc comment above. */
  /**
   * One field of a variant, changed on the product card: a price or the EAN on
   * the variant itself, or the reorder point of the active branch (its own
   * rule, created on first use and set aside when cleared).
   */
  static async quickEditVariant(
    supabase: SupabaseClient,
    orgId: string,
    input: {
      product_id: string;
      variant_id: string;
      branch_id: string | null;
      field: "sales_price" | "purchase_price" | "barcode" | "reorder_point";
      value: string | number | null;
      actor_user_id?: string | null;
    }
  ): Promise<ServiceResult<{ id: string }>> {
    const client = supabase as any;
    if (input.field !== "reorder_point") {
      const { data, error } = await client
        .from("inventory_variants")
        .update({ [input.field]: input.value, updated_by: input.actor_user_id ?? null })
        .eq("organization_id", orgId)
        .eq("product_id", input.product_id)
        .eq("id", input.variant_id)
        .is("deleted_at", null)
        .select("id")
        .maybeSingle();
      if (error) return { success: false, error: errorMessage(error) };
      if (!data) return { success: false, error: "Variant not found" };
      return { success: true, data: { id: (data as { id: string }).id } };
    }

    if (!input.branch_id) return { success: false, error: "Choose a branch first" };
    const { data: variant, error: variantError } = await client
      .from("inventory_variants")
      .select("id")
      .eq("organization_id", orgId)
      .eq("product_id", input.product_id)
      .eq("id", input.variant_id)
      .is("deleted_at", null)
      .maybeSingle();
    if (variantError) return { success: false, error: errorMessage(variantError) };
    if (!variant) return { success: false, error: "Variant not found" };

    const { data: rule, error: ruleError } = await client
      .from("inventory_reorder_rules")
      .select("id")
      .eq("organization_id", orgId)
      .eq("branch_id", input.branch_id)
      .eq("variant_id", input.variant_id)
      .is("location_id", null)
      .is("deleted_at", null)
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle();
    if (ruleError) return { success: false, error: errorMessage(ruleError) };

    if (input.value == null) {
      if (!rule) return { success: true, data: { id: input.variant_id } };
      const { error } = await client
        .from("inventory_reorder_rules")
        .update({ deleted_at: new Date().toISOString(), updated_by: input.actor_user_id ?? null })
        .eq("id", (rule as { id: string }).id);
      if (error) return { success: false, error: errorMessage(error) };
      return { success: true, data: { id: input.variant_id } };
    }

    if (rule) {
      const { error } = await client
        .from("inventory_reorder_rules")
        .update({
          reorder_point: input.value,
          is_active: true,
          updated_by: input.actor_user_id ?? null,
        })
        .eq("id", (rule as { id: string }).id);
      if (error) return { success: false, error: errorMessage(error) };
    } else {
      const { error } = await client.from("inventory_reorder_rules").insert({
        organization_id: orgId,
        branch_id: input.branch_id,
        variant_id: input.variant_id,
        reorder_point: input.value,
        is_active: true,
        created_by: input.actor_user_id ?? null,
        updated_by: input.actor_user_id ?? null,
      });
      if (error) return { success: false, error: errorMessage(error) };
    }
    return { success: true, data: { id: input.variant_id } };
  }

  static async updateVariantDetails(
    supabase: SupabaseClient,
    orgId: string,
    variantId: string,
    input: {
      sku: string;
      name: string;
      status?: "active" | "archived" | "discontinued";
      barcode?: string | null;
      purchase_price?: number | null;
      sales_price?: number | null;
      price_currency?: string | null;
      reorder_point?: number | null;
      preferred_supplier_id?: string | null;
      /** Source of truth for audit-by-supplier scoping — lives directly on
       * inventory_variants (unlike preferred_supplier_id, which is stored on
       * the separate inventory_reorder_rules table below). See
       * apps/web/docs/stock-audit-implementation-plan.md §10. */
      default_supplier_id?: string | null;
      actor_user_id?: string | null;
    }
  ): Promise<ServiceResult<{ id: string }>> {
    const updates: Record<string, unknown> = {
      sku: input.sku.trim(),
      name: input.name.trim(),
      status: input.status,
      barcode: input.barcode?.trim() || null,
      purchase_price: input.purchase_price,
      sales_price: input.sales_price,
      price_currency: input.price_currency,
      updated_by: input.actor_user_id ?? null,
    };
    if (input.default_supplier_id !== undefined) {
      updates.default_supplier_id = input.default_supplier_id;
    }

    const { data, error } = await supabase
      .from("inventory_variants")
      .update(updates)
      .eq("organization_id", orgId)
      .eq("id", variantId)
      .select("id")
      .single();
    if (error) return { success: false, error: errorMessage(error) };

    if (input.reorder_point != null || input.preferred_supplier_id !== undefined) {
      const client = supabase as any;
      const { data: existingRule, error: existingError } = await client
        .from("inventory_reorder_rules")
        .select("id")
        .eq("organization_id", orgId)
        .eq("variant_id", variantId)
        .is("deleted_at", null)
        .order("created_at", { ascending: true })
        .limit(1)
        .maybeSingle();
      if (existingError) return { success: false, error: errorMessage(existingError) };

      if (existingRule) {
        const { error: reorderError } = await client
          .from("inventory_reorder_rules")
          .update({
            reorder_point: input.reorder_point ?? 0,
            preferred_supplier_id: input.preferred_supplier_id ?? null,
            updated_by: input.actor_user_id ?? null,
          })
          .eq("id", (existingRule as { id: string }).id);
        if (reorderError) return { success: false, error: errorMessage(reorderError) };
      }
    }

    return { success: true, data: data as { id: string } };
  }

  /** A6 simplification pass: MOVED from InventoryEnterpriseService, see
   *  createOptionGroup's own doc comment above. */
  static async createLot(
    supabase: SupabaseClient,
    orgId: string,
    input: CreateLotInput
  ): Promise<ServiceResult<{ id: string }>> {
    const { data, error } = await supabase
      .from("inventory_lots")
      .insert({
        organization_id: orgId,
        product_id: input.product_id,
        variant_id: input.variant_id,
        lot_number: input.lot_number.trim(),
        manufactured_at: input.manufactured_at ?? null,
        expires_at: input.expires_at ?? null,
        supplier_reference: input.supplier_reference ?? null,
        created_by: input.actor_user_id ?? null,
        updated_by: input.actor_user_id ?? null,
      })
      .select("id")
      .single();

    if (error) return { success: false, error: errorMessage(error) };
    return { success: true, data: data as { id: string } };
  }

  /** A6 simplification pass: MOVED from InventoryEnterpriseService, see
   *  createOptionGroup's own doc comment above. */
  static async createSerial(
    supabase: SupabaseClient,
    orgId: string,
    input: CreateSerialInput
  ): Promise<ServiceResult<{ id: string }>> {
    const { data, error } = await supabase
      .from("inventory_serials")
      .insert({
        organization_id: orgId,
        product_id: input.product_id,
        variant_id: input.variant_id,
        serial_number: input.serial_number.trim(),
        lot_id: input.lot_id ?? null,
        current_branch_id: input.current_branch_id ?? null,
        current_location_id: input.current_location_id ?? null,
        created_by: input.actor_user_id ?? null,
        updated_by: input.actor_user_id ?? null,
      })
      .select("id")
      .single();

    if (error) return { success: false, error: errorMessage(error) };
    return { success: true, data: data as { id: string } };
  }

  static async listTags(
    supabase: SupabaseClient,
    orgId: string
  ): Promise<ServiceResult<InventoryTagRow[]>> {
    const client = supabase as any;
    const { data, error } = await client
      .from("inventory_tags")
      .select("id, name, color")
      .eq("organization_id", orgId)
      .is("deleted_at", null)
      .order("name", { ascending: true });

    if (error) return { success: false, error: error.message };
    return {
      success: true,
      data: (data ?? []) as InventoryTagRow[],
    };
  }

  static async createTag(
    supabase: SupabaseClient,
    orgId: string,
    input: { name: string; color?: string | null },
    userId: string
  ): Promise<ServiceResult<InventoryTagRow>> {
    const client = supabase as any;
    const { data, error } = await client
      .from("inventory_tags")
      .insert({
        organization_id: orgId,
        name: input.name.trim(),
        color: input.color?.trim() || null,
        created_by: userId,
      })
      .select("id, name, color")
      .single();

    if (error) return { success: false, error: error.message };
    return { success: true, data: data as InventoryTagRow };
  }

  static async archiveTag(
    supabase: SupabaseClient,
    orgId: string,
    tagId: string
  ): Promise<ServiceResult<{ id: string }>> {
    const client = supabase as any;
    const { error: linkError } = await client
      .from("inventory_product_tags")
      .delete()
      .eq("organization_id", orgId)
      .eq("tag_id", tagId);

    if (linkError) return { success: false, error: linkError.message };

    const { error } = await client
      .from("inventory_tags")
      .update({ deleted_at: new Date().toISOString() })
      .eq("organization_id", orgId)
      .eq("id", tagId)
      .is("deleted_at", null);

    if (error) return { success: false, error: error.message };
    return { success: true, data: { id: tagId } };
  }

  static async listCustomFields(
    supabase: SupabaseClient,
    orgId: string,
    entityTypes: Array<"product" | "variant"> = ["product", "variant"]
  ): Promise<ServiceResult<InventoryCustomFieldDefinition[]>> {
    const client = supabase as any;
    const { data, error } = await client
      .from("inventory_custom_fields")
      .select(
        "id, entity_type, name, field_key, field_type, is_required, is_filterable, options, display_order, section_name, help_text, placeholder"
      )
      .eq("organization_id", orgId)
      .in("entity_type", entityTypes)
      .is("deleted_at", null)
      .order("section_name", { ascending: true })
      .order("display_order", { ascending: true })
      .order("name", { ascending: true });

    if (error) return { success: false, error: error.message };
    return {
      success: true,
      data: ((data ?? []) as InventoryCustomFieldDefinition[]).map((field) => ({
        ...field,
        options: Array.isArray(field.options) ? field.options : [],
      })),
    };
  }

  static async addImageRecord(
    supabase: SupabaseClient,
    orgId: string,
    input: {
      product_id: string;
      variant_id?: string | null;
      storage_path?: string | null;
      public_url?: string | null;
      file_name?: string | null;
      content_type?: string | null;
      file_size?: number | null;
      is_primary?: boolean;
      sort_order?: number;
      actor_user_id?: string | null;
    }
  ): Promise<
    ServiceResult<{
      id: string;
      storage_path: string | null;
      public_url: string | null;
      file_name: string | null;
      content_type: string | null;
      file_size: number | null;
    }>
  > {
    const client = supabase as any;
    const target = await InventoryProductsService.verifyImageTarget(
      supabase,
      orgId,
      input.product_id,
      input.variant_id ?? null
    );
    if (!target.success) return { success: false, error: serviceError(target) };

    if (input.is_primary) {
      const primaryQuery = client
        .from("inventory_item_images")
        .update({ is_primary: false })
        .eq("organization_id", orgId)
        .eq("product_id", input.product_id)
        .is("deleted_at", null);
      const { error: primaryError } = input.variant_id
        ? await primaryQuery.eq("variant_id", input.variant_id)
        : await primaryQuery.is("variant_id", null);
      if (primaryError) return { success: false, error: primaryError.message };
    }

    const { data, error } = await client
      .from("inventory_item_images")
      .insert({
        organization_id: orgId,
        product_id: input.product_id,
        variant_id: input.variant_id ?? null,
        storage_path: input.storage_path ?? null,
        public_url: input.public_url ?? null,
        file_name: input.file_name ?? null,
        content_type: input.content_type ?? null,
        file_size: input.file_size ?? null,
        is_primary: input.is_primary ?? false,
        sort_order: input.sort_order ?? 0,
        created_by: input.actor_user_id ?? null,
      })
      .select("id, storage_path, public_url, file_name, content_type, file_size")
      .single();

    if (error) return { success: false, error: error.message };
    return {
      success: true,
      data: data as {
        id: string;
        storage_path: string | null;
        public_url: string | null;
        file_name: string | null;
        content_type: string | null;
        file_size: number | null;
      },
    };
  }

  static async assignExistingImageToVariant(
    supabase: SupabaseClient,
    orgId: string,
    input: {
      product_id: string;
      variant_id: string;
      image_id: string;
      is_primary?: boolean;
      sort_order?: number;
      actor_user_id?: string | null;
    }
  ): Promise<
    ServiceResult<{
      id: string;
      storage_path: string | null;
      public_url: string | null;
      file_name: string | null;
      content_type: string | null;
      file_size: number | null;
    }>
  > {
    const target = await InventoryProductsService.verifyImageTarget(
      supabase,
      orgId,
      input.product_id,
      input.variant_id
    );
    if (!target.success) return { success: false, error: serviceError(target) };

    const client = supabase as any;
    const { data: source, error } = await client
      .from("inventory_item_images")
      .select(
        "id, product_id, variant_id, storage_path, public_url, file_name, content_type, file_size"
      )
      .eq("organization_id", orgId)
      .eq("product_id", input.product_id)
      .eq("id", input.image_id)
      .is("deleted_at", null)
      .maybeSingle();

    if (error) return { success: false, error: error.message };
    if (!source) return { success: false, error: "Source image not found" };
    const sourceVariantId = (source as { variant_id?: string | null }).variant_id ?? null;
    if (sourceVariantId && sourceVariantId !== input.variant_id) {
      return { success: false, error: "Source image does not belong to this product gallery" };
    }

    return InventoryProductsService.addImageRecord(supabase, orgId, {
      product_id: input.product_id,
      variant_id: input.variant_id,
      storage_path: (source as { storage_path?: string | null }).storage_path ?? null,
      public_url: (source as { public_url?: string | null }).public_url ?? null,
      file_name: (source as { file_name?: string | null }).file_name ?? null,
      content_type: (source as { content_type?: string | null }).content_type ?? null,
      file_size: toNullableNumber(
        (source as { file_size?: string | number | null }).file_size ?? null
      ),
      is_primary: input.is_primary ?? false,
      sort_order: input.sort_order ?? 0,
      actor_user_id: input.actor_user_id ?? null,
    });
  }

  static async verifyImageTarget(
    supabase: SupabaseClient,
    orgId: string,
    productId: string,
    variantId?: string | null
  ): Promise<ServiceResult<{ product_id: string; variant_id: string | null }>> {
    const client = supabase as any;
    const { data: product, error: productError } = await client
      .from("inventory_products")
      .select("id")
      .eq("organization_id", orgId)
      .eq("id", productId)
      .is("deleted_at", null)
      .maybeSingle();

    if (productError) return { success: false, error: productError.message };
    if (!product) return { success: false, error: "Product not found" };
    if (!variantId) return { success: true, data: { product_id: productId, variant_id: null } };

    const { data: variant, error: variantError } = await client
      .from("inventory_variants")
      .select("id")
      .eq("organization_id", orgId)
      .eq("product_id", productId)
      .eq("id", variantId)
      .is("deleted_at", null)
      .maybeSingle();

    if (variantError) return { success: false, error: variantError.message };
    if (!variant) return { success: false, error: "Variant does not belong to this product" };
    return { success: true, data: { product_id: productId, variant_id: variantId } };
  }

  static async listProductImages(
    supabase: SupabaseClient,
    orgId: string,
    productId: string
  ): Promise<InventoryProductImageRow[]> {
    const client = supabase as any;
    const { data } = await client
      .from("inventory_item_images")
      .select(
        "id, product_id, variant_id, public_url, storage_path, file_name, content_type, file_size, sort_order, is_primary"
      )
      .eq("organization_id", orgId)
      .eq("product_id", productId)
      .is("deleted_at", null)
      .order("is_primary", { ascending: false })
      .order("sort_order", { ascending: true });

    return ((data ?? []) as InventoryProductImageRow[]).map((image) => ({
      ...image,
      file_size: toNullableNumber(image.file_size),
      sort_order: toNumber(image.sort_order),
      is_primary: Boolean(image.is_primary),
    }));
  }

  /** Other codes of all the product's variants, oldest first. */
  static async listProductCodes(
    supabase: SupabaseClient,
    orgId: string,
    productId: string
  ): Promise<InventoryVariantCodeRow[]> {
    const { data, error } = await (supabase as any)
      .from("inventory_variant_codes")
      .select("id, variant_id, code, note, created_at, inventory_variants!inner(product_id)")
      .eq("organization_id", orgId)
      .eq("inventory_variants.product_id", productId)
      .is("deleted_at", null)
      .order("created_at", { ascending: true });
    // Without the codes migration the card shows no other codes.
    if (error) return [];
    return ((data ?? []) as Array<InventoryVariantCodeRow & { inventory_variants?: unknown }>).map(
      ({ id, variant_id, code, note, created_at }) => ({ id, variant_id, code, note, created_at })
    );
  }

  /**
   * Adds another code to a variant. The database refuses a code that is
   * already a SKU or another code anywhere in the organization.
   */
  static async addVariantCode(
    supabase: SupabaseClient,
    orgId: string,
    input: { product_id: string; variant_id: string; code: string; note?: string | null },
    userId: string
  ): Promise<ServiceResult<InventoryVariantCodeRow>> {
    const client = supabase as any;
    const { data: variant, error: variantError } = await client
      .from("inventory_variants")
      .select("id")
      .eq("organization_id", orgId)
      .eq("product_id", input.product_id)
      .eq("id", input.variant_id)
      .is("deleted_at", null)
      .maybeSingle();
    if (variantError) return { success: false, error: variantError.message };
    if (!variant) return { success: false, error: "Wariant nie należy do tego produktu" };

    const { data, error } = await client
      .from("inventory_variant_codes")
      .insert({
        organization_id: orgId,
        variant_id: input.variant_id,
        code: input.code.trim(),
        note: input.note?.trim() || null,
        created_by: userId,
      })
      .select("id, variant_id, code, note, created_at")
      .single();
    if (error) {
      if (error.code === "23505") {
        const owner = await InventoryProductsService.checkSkuCollisions(supabase, orgId, [
          input.code,
        ]);
        const hit = owner.success ? owner.data[0] : null;
        return {
          success: false,
          error: hit
            ? `Kod ${input.code} ma już produkt ${hit.product_name} (${hit.sku})`
            : `Kod ${input.code} jest już używany`,
        };
      }
      return { success: false, error: error.message };
    }
    return { success: true, data: data as InventoryVariantCodeRow };
  }

  /** Removes another code (soft delete, kept for history). */
  static async removeVariantCode(
    supabase: SupabaseClient,
    orgId: string,
    input: { product_id: string; code_id: string },
    userId: string
  ): Promise<ServiceResult<{ id: string }>> {
    const client = supabase as any;
    const { data: row, error: readError } = await client
      .from("inventory_variant_codes")
      .select("id, inventory_variants!inner(product_id)")
      .eq("organization_id", orgId)
      .eq("id", input.code_id)
      .eq("inventory_variants.product_id", input.product_id)
      .is("deleted_at", null)
      .maybeSingle();
    if (readError) return { success: false, error: readError.message };
    if (!row) return { success: false, error: "Nie znaleziono kodu" };

    const { error } = await client
      .from("inventory_variant_codes")
      .update({ deleted_at: new Date().toISOString(), deleted_by: userId })
      .eq("organization_id", orgId)
      .eq("id", input.code_id);
    if (error) return { success: false, error: error.message };
    return { success: true, data: { id: input.code_id } };
  }

  static async listProductUnitConversions(
    supabase: SupabaseClient,
    orgId: string,
    productId: string
  ): Promise<InventoryProductUnitConversionRow[]> {
    const client = supabase as any;
    const { data } = await client
      .from("inventory_product_unit_conversions")
      .select(
        "id, product_id, from_unit_id, to_unit_id, factor, rounding_mode, from_unit:inventory_units!from_unit_id(code), to_unit:inventory_units!to_unit_id(code)"
      )
      .eq("organization_id", orgId)
      .eq("product_id", productId)
      .is("deleted_at", null)
      .order("created_at", { ascending: true });

    return (
      (data ?? []) as Array<
        InventoryProductUnitConversionRow & {
          factor: number | string;
          from_unit?: { code?: string | null } | null;
          to_unit?: { code?: string | null } | null;
        }
      >
    ).map((row) => ({
      ...row,
      from_unit_code: row.from_unit?.code ?? "",
      to_unit_code: row.to_unit?.code ?? "",
      factor: toNumber(row.factor),
    }));
  }

  static async replaceProductUnitConversions(
    supabase: SupabaseClient,
    orgId: string,
    productId: string,
    conversions: Array<{
      from_unit_id: string;
      to_unit_id: string;
      factor: number;
      rounding_mode?: "half_up" | "up" | "down";
    }>,
    userId: string
  ): Promise<ServiceResult<{ count: number }>> {
    const client = supabase as any;
    const { error: deleteError } = await client
      .from("inventory_product_unit_conversions")
      .update({ deleted_at: new Date().toISOString() })
      .eq("organization_id", orgId)
      .eq("product_id", productId)
      .is("deleted_at", null);

    if (deleteError) return { success: false, error: deleteError.message };

    const rows = conversions
      .filter(
        (conversion) => conversion.from_unit_id !== conversion.to_unit_id && conversion.factor > 0
      )
      .map((conversion) => ({
        organization_id: orgId,
        product_id: productId,
        from_unit_id: conversion.from_unit_id,
        to_unit_id: conversion.to_unit_id,
        factor: conversion.factor,
        rounding_mode: conversion.rounding_mode ?? "half_up",
        created_by: userId,
      }));

    if (rows.length === 0) return { success: true, data: { count: 0 } };

    const { error } = await client.from("inventory_product_unit_conversions").insert(rows);
    if (error) return { success: false, error: error.message };
    return { success: true, data: { count: rows.length } };
  }

  static async updateProductImages(
    supabase: SupabaseClient,
    orgId: string,
    productId: string,
    images: Array<{ id: string; sort_order?: number; is_primary?: boolean; deleted?: boolean }>
  ): Promise<ServiceResult<{ count: number }>> {
    const client = supabase as any;
    const primary = images.find((image) => image.is_primary && !image.deleted);
    if (primary) {
      const { error } = await client
        .from("inventory_item_images")
        .update({ is_primary: false })
        .eq("organization_id", orgId)
        .eq("product_id", productId)
        .is("variant_id", null)
        .is("deleted_at", null);
      if (error) return { success: false, error: error.message };
    }

    let count = 0;
    for (const image of images) {
      const patch: Record<string, unknown> = {};
      if (typeof image.sort_order === "number") patch.sort_order = image.sort_order;
      if (typeof image.is_primary === "boolean") patch.is_primary = image.is_primary;
      if (image.deleted) patch.deleted_at = new Date().toISOString();
      if (Object.keys(patch).length === 0) continue;

      const { error } = await client
        .from("inventory_item_images")
        .update(patch)
        .eq("organization_id", orgId)
        .eq("product_id", productId)
        .eq("id", image.id);
      if (error) return { success: false, error: error.message };
      count += 1;
    }

    return { success: true, data: { count } };
  }

  static async updateVariantImages(
    supabase: SupabaseClient,
    orgId: string,
    productId: string,
    variantId: string,
    images: Array<{ id: string; sort_order?: number; is_primary?: boolean; deleted?: boolean }>
  ): Promise<ServiceResult<{ count: number }>> {
    const client = supabase as any;
    const primary = images.find((image) => image.is_primary && !image.deleted);
    if (primary) {
      const { error } = await client
        .from("inventory_item_images")
        .update({ is_primary: false })
        .eq("organization_id", orgId)
        .eq("product_id", productId)
        .eq("variant_id", variantId)
        .is("deleted_at", null);
      if (error) return { success: false, error: error.message };
    }

    let count = 0;
    for (const image of images) {
      const patch: Record<string, unknown> = {};
      if (typeof image.sort_order === "number") patch.sort_order = image.sort_order;
      if (typeof image.is_primary === "boolean") patch.is_primary = image.is_primary;
      if (image.deleted) patch.deleted_at = new Date().toISOString();
      if (Object.keys(patch).length === 0) continue;

      const { error } = await client
        .from("inventory_item_images")
        .update(patch)
        .eq("organization_id", orgId)
        .eq("product_id", productId)
        .eq("variant_id", variantId)
        .eq("id", image.id);
      if (error) return { success: false, error: error.message };
      count += 1;
    }

    return { success: true, data: { count } };
  }

  static async checkSkuCollisions(
    supabase: SupabaseClient,
    orgId: string,
    skus: string[],
    excludeVariantIds: string[] = []
  ): Promise<ServiceResult<InventorySkuCollision[]>> {
    const normalized = [...new Set(skus.map((sku) => sku.trim()).filter(Boolean))];
    if (normalized.length === 0) return { success: true, data: [] };

    const client = supabase as any;
    const { data, error } = await client.rpc("inventory_find_sku_collisions", {
      p_organization_id: orgId,
      p_skus: normalized,
      p_exclude_variant_ids: excludeVariantIds,
    });
    if (error) return { success: false, error: error.message };
    const rows = (data ?? []) as Array<{
      sku: string;
      variant_id: string;
      product_id: string;
      variant_name: string;
      product_name: string;
    }>;

    return {
      success: true,
      data: rows.map((row) => ({
        sku: row.sku,
        variant_id: row.variant_id,
        product_id: row.product_id,
        variant_name: row.variant_name,
        product_name: row.product_name,
      })),
    };
  }

  static async listSkuTemplates(
    supabase: SupabaseClient,
    orgId: string
  ): Promise<ServiceResult<InventorySkuTemplateRow[]>> {
    const client = supabase as any;
    const { data, error } = await client
      .from("inventory_sku_templates")
      .select("id, name, description, rules, is_default")
      .eq("organization_id", orgId)
      .is("deleted_at", null)
      .order("is_default", { ascending: false })
      .order("name", { ascending: true });
    if (error) return { success: false, error: error.message };
    return {
      success: true,
      data: ((data ?? []) as InventorySkuTemplateRow[]).map((template) => ({
        ...template,
        rules: Array.isArray(template.rules) ? template.rules : [],
      })),
    };
  }

  static async createSkuTemplate(
    supabase: SupabaseClient,
    orgId: string,
    input: { name: string; description?: string | null; rules: unknown[]; is_default?: boolean },
    userId: string
  ): Promise<ServiceResult<InventorySkuTemplateRow>> {
    const client = supabase as any;
    if (input.is_default) {
      const { error: clearError } = await client
        .from("inventory_sku_templates")
        .update({ is_default: false, updated_by: userId })
        .eq("organization_id", orgId)
        .is("deleted_at", null);
      if (clearError) return { success: false, error: clearError.message };
    }
    const { data, error } = await client
      .from("inventory_sku_templates")
      .insert({
        organization_id: orgId,
        name: input.name.trim(),
        description: input.description?.trim() || null,
        rules: input.rules,
        is_default: input.is_default ?? false,
        created_by: userId,
        updated_by: userId,
      })
      .select("id, name, description, rules, is_default")
      .single();
    if (error) return { success: false, error: error.message };
    return { success: true, data: data as InventorySkuTemplateRow };
  }

  static async updateSkuTemplate(
    supabase: SupabaseClient,
    orgId: string,
    input: {
      id: string;
      name: string;
      description?: string | null;
      rules: unknown[];
      is_default?: boolean;
    },
    userId: string
  ): Promise<ServiceResult<InventorySkuTemplateRow>> {
    const client = supabase as any;
    if (input.is_default) {
      const { error: clearError } = await client
        .from("inventory_sku_templates")
        .update({ is_default: false, updated_by: userId })
        .eq("organization_id", orgId)
        .neq("id", input.id)
        .is("deleted_at", null);
      if (clearError) return { success: false, error: clearError.message };
    }
    const { data, error } = await client
      .from("inventory_sku_templates")
      .update({
        name: input.name.trim(),
        description: input.description?.trim() || null,
        rules: input.rules,
        is_default: input.is_default ?? false,
        updated_by: userId,
      })
      .eq("organization_id", orgId)
      .eq("id", input.id)
      .is("deleted_at", null)
      .select("id, name, description, rules, is_default")
      .single();
    if (error) return { success: false, error: error.message };
    return { success: true, data: data as InventorySkuTemplateRow };
  }

  static async archiveSkuTemplate(
    supabase: SupabaseClient,
    orgId: string,
    templateId: string,
    userId: string
  ): Promise<ServiceResult<{ id: string }>> {
    const client = supabase as any;
    const { data, error } = await client
      .from("inventory_sku_templates")
      .update({ deleted_at: new Date().toISOString(), updated_by: userId })
      .eq("organization_id", orgId)
      .eq("id", templateId)
      .is("deleted_at", null)
      .select("id")
      .single();
    if (error) return { success: false, error: error.message };
    return { success: true, data: data as { id: string } };
  }

  private static optionValueIdsForVariant(
    variant: EnhancedVariantInput,
    optionValueIdsByKey: Map<string, string>
  ) {
    if (variant.option_value_ids?.length) return variant.option_value_ids;
    return Object.entries(variant.options ?? {})
      .map(([attribute, value]) =>
        optionValueIdsByKey.get(`${attribute.toLowerCase()}::${value.toLowerCase()}`)
      )
      .filter((id): id is string => Boolean(id));
  }

  private static async ensureAttributeValues(
    supabase: SupabaseClient,
    orgId: string,
    attributes: EnhancedAttributeInput[],
    userId: string
  ): Promise<ServiceResult<Map<string, string>>> {
    const result = new Map<string, string>();

    for (const attribute of attributes) {
      const name = attribute.name.trim();
      if (!name) continue;

      const { data: groupsData, error: groupReadError } = await supabase
        .from("inventory_option_groups")
        .select("id, name")
        .eq("organization_id", orgId)
        .is("deleted_at", null);
      if (groupReadError) return { success: false, error: groupReadError.message };
      const existingGroup = ((groupsData ?? []) as Array<{ id: string; name: string }>).find(
        (group) => group.name.toLowerCase() === name.toLowerCase()
      );

      let groupId = existingGroup?.id;
      if (!groupId) {
        const { data: groupData, error: groupError } = await supabase
          .from("inventory_option_groups")
          .insert({
            organization_id: orgId,
            name,
            created_by: userId,
            updated_by: userId,
          })
          .select("id")
          .single();
        if (groupError) return { success: false, error: groupError.message };
        groupId = (groupData as { id: string }).id;
      }

      const { data: valuesData, error: valuesReadError } = await supabase
        .from("inventory_option_values")
        .select("id, value")
        .eq("organization_id", orgId)
        .eq("option_group_id", groupId)
        .is("deleted_at", null);
      if (valuesReadError) return { success: false, error: valuesReadError.message };

      for (const rawValue of attribute.values) {
        const value = rawValue.trim();
        if (!value) continue;
        const existingValue = ((valuesData ?? []) as Array<{ id: string; value: string }>).find(
          (row) => row.value.toLowerCase() === value.toLowerCase()
        );

        let valueId = existingValue?.id;
        if (!valueId) {
          const { data: valueData, error: valueError } = await supabase
            .from("inventory_option_values")
            .insert({
              organization_id: orgId,
              option_group_id: groupId,
              value,
              created_by: userId,
              updated_by: userId,
            })
            .select("id")
            .single();
          if (valueError) return { success: false, error: valueError.message };
          valueId = (valueData as { id: string }).id;
        }

        result.set(`${name.toLowerCase()}::${value.toLowerCase()}`, valueId);
      }
    }

    return { success: true, data: result };
  }

  private static async updateVariantForEnhancedCreate(
    supabase: SupabaseClient,
    orgId: string,
    variantId: string,
    variant: EnhancedVariantInput,
    userId: string
  ): Promise<ServiceResult<{ id: string }>> {
    const { data, error } = await supabase
      .from("inventory_variants")
      .update({
        sku: variant.sku.trim(),
        name: variant.name.trim(),
        barcode: variant.barcode?.trim() || null,
        purchase_price: variant.purchase_price ?? null,
        sales_price: variant.sales_price ?? null,
        price_currency: variant.price_currency ?? null,
        updated_by: userId,
      })
      .eq("organization_id", orgId)
      .eq("id", variantId)
      .select("id")
      .single();

    if (error) return { success: false, error: error.message };
    return { success: true, data: data as { id: string } };
  }

  private static async setVariantOptionValues(
    supabase: SupabaseClient,
    orgId: string,
    variantId: string,
    optionValueIds: string[],
    _userId: string
  ): Promise<ServiceResult<{ variant_id: string }>> {
    if (optionValueIds.length === 0) return { success: true, data: { variant_id: variantId } };

    const { data: values, error: valuesError } = await supabase
      .from("inventory_option_values")
      .select("id, option_group_id")
      .eq("organization_id", orgId)
      .in("id", optionValueIds);
    if (valuesError) return { success: false, error: valuesError.message };

    const rows = ((values ?? []) as Array<{ id: string; option_group_id: string }>).map(
      (value) => ({
        organization_id: orgId,
        variant_id: variantId,
        option_group_id: value.option_group_id,
        option_value_id: value.id,
      })
    );
    if (rows.length === 0) return { success: true, data: { variant_id: variantId } };

    const { error } = await supabase.from("inventory_variant_option_values").insert(rows);
    if (error) return { success: false, error: error.message };
    return { success: true, data: { variant_id: variantId } };
  }

  private static async writeVariantIdentifiers(
    supabase: SupabaseClient,
    orgId: string,
    productId: string,
    variants: Array<{ id: string; variant: EnhancedVariantInput }>,
    userId: string
  ): Promise<ServiceResult<{ count: number }>> {
    const rows = variants.flatMap(({ id, variant }) =>
      (
        [
          ["barcode", variant.barcode],
          ["upc", variant.upc],
          ["ean", variant.ean],
          ["isbn", variant.isbn],
          ["mpn", variant.mpn],
        ] as const
      )
        .filter(([, value]) => value && value.trim().length > 0)
        .map(([type, value]) => ({
          organization_id: orgId,
          product_id: productId,
          variant_id: id,
          identifier_type: type,
          identifier_value: value!.trim(),
          is_primary: type === "barcode",
          created_by: userId,
        }))
    );
    if (rows.length === 0) return { success: true, data: { count: 0 } };

    const client = supabase as any;
    const { error } = await client.from("inventory_product_identifiers").insert(rows);
    if (error) return { success: false, error: error.message };
    return { success: true, data: { count: rows.length } };
  }

  private static async writeReorderRules(
    supabase: SupabaseClient,
    orgId: string,
    branchId: string,
    preferredSupplierId: string | null,
    variants: Array<{ id: string; variant: EnhancedVariantInput }>,
    userId: string
  ): Promise<ServiceResult<{ count: number }>> {
    const rows = variants
      .filter(({ variant }) => variant.reorder_point != null && Number(variant.reorder_point) >= 0)
      .map(({ id, variant }) => ({
        organization_id: orgId,
        branch_id: branchId,
        variant_id: id,
        reorder_point: variant.reorder_point ?? 0,
        preferred_supplier_id: preferredSupplierId,
        created_by: userId,
        updated_by: userId,
      }));
    if (rows.length === 0) return { success: true, data: { count: 0 } };

    const client = supabase as any;
    const { error } = await client.from("inventory_reorder_rules").insert(rows);
    if (error) return { success: false, error: error.message };
    return { success: true, data: { count: rows.length } };
  }

  private static async createOpeningStockMovement(
    supabase: SupabaseClient,
    orgId: string,
    branchId: string,
    locationId: string,
    unitId: string,
    productId: string,
    variants: Array<{ id: string; variant: EnhancedVariantInput }>,
    userId: string
  ): Promise<ServiceResult<Record<string, unknown>>> {
    // IC-6A: opening stock is a destination-only physical increase with no
    // counterparty/source — movement type 401 ("Inventory Count Adjustment
    // (Increase)") is the only seeded, active, manually-postable type whose
    // own location requirements match this shape (destination required,
    // source not); there is no dedicated "opening balance" type in the
    // catalog and none is warranted for one narrow caller. Posted through
    // the canonical engine's single atomic entry point (`inventory_create_
    // and_finalize`) rather than the old two-call draft+post pattern, so a
    // network failure between steps can no longer leave an orphaned draft.
    //
    // `total_cost`/`currency` are dropped here: `inventory_create_draft`'s
    // own `p_lines` contract (`variant_id, unit_id, quantity, source_
    // location_id, destination_location_id, unit_cost, note`) has never
    // accepted either field — they were already-dead computed values under
    // the old broken code too (its own target RPC never existed to consume
    // them), not a loss of previously-working behavior.
    //
    // `reference_type`/`reference_id` (columns that exist on `inventory_
    // movement_headers` but that neither `inventory_create_draft` nor
    // `inventory_create_and_finalize` exposes a parameter for) are
    // preserved via the one available substitute, `p_external_reference`,
    // carrying the product id — the same traceability intent, adapted to
    // the current canonical surface rather than inventing new schema.
    const lines = variants
      .filter(
        ({ variant }) => variant.opening_quantity != null && Number(variant.opening_quantity) > 0
      )
      .map(({ id, variant }) => ({
        variant_id: id,
        destination_location_id: locationId,
        unit_id: unitId,
        quantity: variant.opening_quantity,
        unit_cost: variant.opening_unit_cost ?? variant.purchase_price ?? null,
        note: "Opening stock from product creation",
      }));
    if (lines.length === 0) return { success: true, data: { movement_id: null } };

    const { data: posted, error } = await supabase.rpc("inventory_create_and_finalize", {
      p_organization_id: orgId,
      p_branch_id: branchId,
      p_movement_type_code: "401",
      p_lines: lines,
      p_operation_date: null,
      p_document_date: null,
      p_counterparty_name: null,
      p_external_reference: productId,
      p_note: "Opening stock from product creation",
      p_idempotency_key: `product-opening-stock-${productId}`,
      p_actor_user_id: userId,
    });
    if (error) return { success: false, error: error.message };
    return { success: true, data: posted as Record<string, unknown> };
  }

  private static async cleanupFailedEnhancedProductCreate(
    supabase: SupabaseClient,
    orgId: string,
    productId: string,
    userId: string
  ) {
    const deletedAt = new Date().toISOString();

    await supabase
      .from("inventory_variants")
      .update({
        status: "archived",
        archived_at: deletedAt,
        archived_by: userId,
        deleted_at: deletedAt,
        updated_by: userId,
      })
      .eq("organization_id", orgId)
      .eq("product_id", productId);

    await supabase
      .from("inventory_products")
      .update({
        status: "archived",
        archived_at: deletedAt,
        archived_by: userId,
        deleted_at: deletedAt,
        updated_by: userId,
      })
      .eq("organization_id", orgId)
      .eq("id", productId);
  }

  private static async ensureTagsForProduct(
    supabase: SupabaseClient,
    orgId: string,
    productId: string,
    tags: string[],
    userId: string
  ): Promise<ServiceResult<{ count: number }>> {
    const names = [...new Set(tags.map((tag) => tag.trim()).filter(Boolean))];

    const client = supabase as any;
    const { error: clearError } = await client
      .from("inventory_product_tags")
      .delete()
      .eq("organization_id", orgId)
      .eq("product_id", productId);
    if (clearError) return { success: false, error: clearError.message };

    if (names.length === 0) return { success: true, data: { count: 0 } };

    const { data: existingData, error: existingError } = await client
      .from("inventory_tags")
      .select("id, name")
      .eq("organization_id", orgId)
      .is("deleted_at", null);
    if (existingError) return { success: false, error: existingError.message };

    const existingByName = new Map(
      ((existingData ?? []) as Array<{ id: string; name: string }>).map((tag) => [
        tag.name.toLowerCase(),
        tag.id,
      ])
    );
    const tagIds: string[] = [];

    for (const name of names) {
      let tagId = existingByName.get(name.toLowerCase());
      if (!tagId) {
        const { data: inserted, error: insertError } = await client
          .from("inventory_tags")
          .insert({ organization_id: orgId, name, created_by: userId })
          .select("id")
          .single();
        if (insertError) return { success: false, error: insertError.message };
        tagId = (inserted as { id: string }).id;
      }
      tagIds.push(tagId);
    }

    const { error: linkError } = await client.from("inventory_product_tags").upsert(
      tagIds.map((tagId) => ({
        organization_id: orgId,
        product_id: productId,
        tag_id: tagId,
        created_by: userId,
      })),
      { onConflict: "product_id,tag_id" }
    );
    if (linkError) return { success: false, error: linkError.message };
    return { success: true, data: { count: tagIds.length } };
  }

  private static async writeCustomFieldValues(
    supabase: SupabaseClient,
    orgId: string,
    productId: string,
    variants: Array<{ id: string; variant: EnhancedVariantInput }>,
    customFields: EnhancedCustomFieldValueInput[],
    userId: string
  ): Promise<ServiceResult<{ count: number }>> {
    const values = customFields.filter((field) => {
      const hasValue =
        field.value_text ||
        field.value_number != null ||
        field.value_date ||
        field.value_boolean != null ||
        field.value_json != null;
      return field.field_id && hasValue;
    });
    if (values.length === 0) return { success: true, data: { count: 0 } };

    const variantsBySku = new Map(variants.map((row) => [row.variant.sku.toLowerCase(), row.id]));
    const rows = values
      .map((field) => {
        const variantId =
          field.entity_type === "variant" && field.variant_sku
            ? variantsBySku.get(field.variant_sku.toLowerCase())
            : null;
        if (field.entity_type === "variant" && !variantId) return null;
        return {
          organization_id: orgId,
          field_id: field.field_id,
          product_id: field.entity_type === "product" ? productId : null,
          variant_id: field.entity_type === "variant" ? variantId : null,
          value_text: field.value_text ?? null,
          value_number: field.value_number ?? null,
          value_date: field.value_date ?? null,
          value_boolean: field.value_boolean ?? null,
          value_json: field.value_json ?? null,
          created_by: userId,
        };
      })
      .filter((row): row is Exclude<typeof row, null> => row !== null);
    if (rows.length === 0) return { success: true, data: { count: 0 } };

    const client = supabase as any;
    const { error } = await client.from("inventory_custom_field_values").insert(rows);
    if (error) return { success: false, error: error.message };
    return { success: true, data: { count: rows.length } };
  }

  private static async enrichProducts(
    supabase: SupabaseClient,
    orgId: string,
    products: ProductRow[],
    branchId?: string | null,
    /** Count the stock of these magazyny instead of the branch's */
    warehouseIds: string[] | null = null
  ): Promise<ServiceResult<InventoryProductListRow[]>> {
    if (products.length === 0) return { success: true, data: [] };

    const productIds = products.map((product) => product.id);
    const unitIds = [...new Set(products.map((p) => p.base_unit_id))];
    const raw = await readEnrichRows(supabase, orgId, productIds, unitIds, branchId ?? null);
    if (!raw.success) return { success: false, error: serviceError(raw) };
    if (warehouseIds) {
      const balances = await readWarehouseBalances(
        supabase,
        orgId,
        raw.data.variants.map((variant) => variant.id),
        warehouseIds
      );
      if (!balances.success) return { success: false, error: serviceError(balances) };
      raw.data.balances = balances.data;
    }
    return {
      success: true,
      data: InventoryProductsService.buildEnrichedProducts(products, raw.data),
    };
  }

  /** The reads enrichProducts used before inventory_products_enrich(): three waves, ten requests. */
  static async readEnrichRowsSeparately(
    supabase: SupabaseClient,
    orgId: string,
    productIds: string[],
    unitIds: string[],
    branchId: string | null
  ): Promise<ServiceResult<EnrichRows>> {
    const client = supabase as any;
    const empty = Promise.resolve({ data: [] as unknown[], error: null });

    const [variantsResult, unitsResult, imagesResult, tagsResult] = await Promise.all([
      InventoryProductsService.listVariantsForProducts(supabase, orgId, productIds),
      supabase
        .from("inventory_units")
        .select(UNIT_COLUMNS)
        .eq("organization_id", orgId)
        .in("id", unitIds),
      client
        .from("inventory_item_images")
        .select("product_id, variant_id, public_url, storage_path, is_primary, sort_order")
        .eq("organization_id", orgId)
        .in("product_id", productIds)
        .is("deleted_at", null)
        .order("is_primary", { ascending: false })
        .order("sort_order", { ascending: true }),
      client
        .from("inventory_product_tags")
        .select("product_id, inventory_tags(name)")
        .eq("organization_id", orgId)
        .in("product_id", productIds),
    ]);
    if (!variantsResult.success)
      return { success: false, error: (variantsResult as { success: false; error: string }).error };
    const { data: unitsData, error: unitsError } = unitsResult;
    if (unitsError) return { success: false, error: unitsError.message };
    const { data: imagesData, error: imagesError } = imagesResult;
    if (imagesError) return { success: false, error: imagesError.message };
    const { data: tagData, error: tagError } = tagsResult;
    if (tagError) return { success: false, error: tagError.message };

    const variants = variantsResult.data;
    const variantIds = variants.map((v) => v.id);
    let balancesQuery = variantIds.length
      ? supabase
          .from("inventory_balances")
          .select(
            "variant_id, on_hand_quantity, available_quantity, reserved_quantity, allocated_quantity, blocked"
          )
          .eq("organization_id", orgId)
          .in("variant_id", variantIds)
      : null;
    if (balancesQuery && branchId) {
      balancesQuery = balancesQuery.eq("branch_id", branchId);
    }
    const customFieldScopes = [`product_id.in.(${productIds.join(",")})`];
    if (variantIds.length > 0) {
      customFieldScopes.push(`variant_id.in.(${variantIds.join(",")})`);
    }

    const [balancesResult, reorderResult, optionLinkResult, customFieldResult] = await Promise.all([
      balancesQuery ?? empty,
      variantIds.length
        ? client
            .from("inventory_reorder_rules")
            .select("variant_id, reorder_point")
            .eq("organization_id", orgId)
            .in("variant_id", variantIds)
            .eq("is_active", true)
            .is("deleted_at", null)
        : empty,
      variantIds.length
        ? client
            .from("inventory_variant_option_values")
            .select("variant_id, option_group_id, option_value_id")
            .eq("organization_id", orgId)
            .in("variant_id", variantIds)
        : empty,
      client
        .from("inventory_custom_field_values")
        .select(
          "product_id, variant_id, field_id, value_text, value_number, value_date, value_boolean, value_json"
        )
        .eq("organization_id", orgId)
        .or(customFieldScopes.join(",")),
    ]);
    const { data: balancesData, error: balancesError } = balancesResult;
    if (balancesError) return { success: false, error: balancesError.message };
    const { data: reorderData, error: reorderError } = reorderResult;
    if (reorderError) return { success: false, error: reorderError.message };
    const { data: optionLinkData, error: optionLinkError } = optionLinkResult;
    if (optionLinkError) return { success: false, error: optionLinkError.message };
    const { data: customFieldValueData, error: customFieldValueError } = customFieldResult;
    if (customFieldValueError) return { success: false, error: customFieldValueError.message };

    const optionGroupIds = [
      ...new Set(
        ((optionLinkData ?? []) as Array<{ option_group_id: string }>).map(
          (row) => row.option_group_id
        )
      ),
    ];
    const optionValueIds = [
      ...new Set(
        ((optionLinkData ?? []) as Array<{ option_value_id: string }>).map(
          (row) => row.option_value_id
        )
      ),
    ];
    const [optionGroupResult, optionValueResult] = await Promise.all([
      optionGroupIds.length
        ? client
            .from("inventory_option_groups")
            .select("id, name, display_order")
            .eq("organization_id", orgId)
            .in("id", optionGroupIds)
        : empty,
      optionValueIds.length
        ? client
            .from("inventory_option_values")
            .select("id, value, display_order")
            .eq("organization_id", orgId)
            .in("id", optionValueIds)
        : empty,
    ]);
    const { data: optionGroupData, error: optionGroupError } = optionGroupResult;
    if (optionGroupError) return { success: false, error: optionGroupError.message };
    const { data: optionValueData, error: optionValueError } = optionValueResult;
    if (optionValueError) return { success: false, error: optionValueError.message };

    return {
      success: true,
      data: {
        variants,
        units: (unitsData ?? []) as InventoryUnitRow[],
        images: (imagesData ?? []) as EnrichRows["images"],
        tags: (tagData ?? []) as EnrichRows["tags"],
        balances: (balancesData ?? []) as BalanceRow[],
        reorder: (reorderData ?? []) as EnrichRows["reorder"],
        option_links: (optionLinkData ?? []) as EnrichRows["option_links"],
        custom_values: (customFieldValueData ?? []) as EnrichRows["custom_values"],
        option_groups: (optionGroupData ?? []) as EnrichRows["option_groups"],
        option_values: (optionValueData ?? []) as EnrichRows["option_values"],
      },
    };
  }

  /** Turns the enrich rows into list rows (the same for the RPC and the separate reads). */
  static buildEnrichedProducts(
    products: ProductRow[],
    rows: EnrichRows
  ): InventoryProductListRow[] {
    const variants = rows.variants;
    const unitsData = rows.units;
    const imagesData = rows.images;
    const tagData = rows.tags;
    const balancesData = rows.balances;
    const reorderData = rows.reorder;
    const optionLinkData = rows.option_links;
    const customFieldValueData = rows.custom_values;
    const optionGroupData = rows.option_groups;
    const optionValueData = rows.option_values;

    const unitsById = new Map(unitsData.map((unit) => [unit.id, unit]));
    const variantsByProduct = new Map<string, VariantRow[]>();
    for (const variant of variants) {
      const list = variantsByProduct.get(variant.product_id) ?? [];
      list.push(variant);
      variantsByProduct.set(variant.product_id, list);
    }

    type Quantities = { onHand: number; available: number; reserved: number; blocked: number };
    const quantitiesByVariant = new Map<string, Quantities>();
    for (const balance of (balancesData ?? []) as BalanceRow[]) {
      const current = quantitiesByVariant.get(balance.variant_id) ?? {
        onHand: 0,
        available: 0,
        reserved: 0,
        blocked: 0,
      };
      current.onHand += toNumber(balance.on_hand_quantity);
      current.available += toNumber(balance.available_quantity);
      current.reserved +=
        toNumber(balance.reserved_quantity) + toNumber(balance.allocated_quantity);
      current.blocked += toNumber(balance.blocked);
      quantitiesByVariant.set(balance.variant_id, current);
    }

    const productImages = new Map<string, string>();
    const variantImages = new Map<string, string>();
    for (const image of (imagesData ?? []) as Array<{
      product_id: string;
      variant_id: string | null;
      public_url: string | null;
      storage_path: string | null;
    }>) {
      const url = image.public_url ?? image.storage_path;
      if (!url) continue;
      if (image.variant_id) {
        if (!variantImages.has(image.variant_id)) variantImages.set(image.variant_id, url);
      } else if (!productImages.has(image.product_id)) {
        productImages.set(image.product_id, url);
      }
    }

    const reorderByVariant = new Map<string, number>();
    for (const rule of (reorderData ?? []) as Array<{
      variant_id: string;
      reorder_point: number | string;
    }>) {
      if (!reorderByVariant.has(rule.variant_id)) {
        reorderByVariant.set(rule.variant_id, toNumber(rule.reorder_point));
      }
    }

    const optionGroupsById = new Map(
      ((optionGroupData ?? []) as Array<{ id: string; name: string; display_order: number }>).map(
        (group) => [group.id, group]
      )
    );
    const optionValuesById = new Map(
      ((optionValueData ?? []) as Array<{ id: string; value: string; display_order: number }>).map(
        (value) => [value.id, value]
      )
    );
    const optionValuesByVariant = new Map<string, InventoryVariantOptionValue[]>();
    for (const link of (optionLinkData ?? []) as Array<{
      variant_id: string;
      option_group_id: string;
      option_value_id: string;
    }>) {
      const group = optionGroupsById.get(link.option_group_id);
      const value = optionValuesById.get(link.option_value_id);
      if (!group || !value) continue;
      const values = optionValuesByVariant.get(link.variant_id) ?? [];
      values.push({
        option_group_id: group.id,
        option_group_name: group.name,
        option_value_id: value.id,
        value: value.value,
        display_order: Number(group.display_order) * 1000 + Number(value.display_order),
      });
      optionValuesByVariant.set(link.variant_id, values);
    }

    const tagsByProduct = new Map<string, string[]>();
    for (const row of (tagData ?? []) as Array<{
      product_id: string;
      inventory_tags: { name: string } | null;
    }>) {
      const tags = tagsByProduct.get(row.product_id) ?? [];
      if (row.inventory_tags?.name) tags.push(row.inventory_tags.name);
      tagsByProduct.set(row.product_id, tags);
    }

    const customFieldsByProduct = new Map<string, Record<string, string>>();
    const customFieldsByVariant = new Map<string, Record<string, string>>();
    for (const row of (customFieldValueData ?? []) as Array<{
      product_id: string | null;
      variant_id: string | null;
      field_id: string;
      value_text: string | null;
      value_number: number | string | null;
      value_date: string | null;
      value_boolean: boolean | null;
      value_json: unknown;
    }>) {
      if (row.product_id) {
        const values = customFieldsByProduct.get(row.product_id) ?? {};
        values[row.field_id] = formatCustomFieldDisplayValue(row);
        customFieldsByProduct.set(row.product_id, values);
        continue;
      }
      if (!row.variant_id) continue;
      const values = customFieldsByVariant.get(row.variant_id) ?? {};
      values[row.field_id] = formatCustomFieldDisplayValue(row);
      customFieldsByVariant.set(row.variant_id, values);
    }

    return products.map((product) => {
      const productVariants = variantsByProduct.get(product.id) ?? [];
      const defaultVariant =
        productVariants.find((v) => v.id === product.default_variant_id) ??
        productVariants.find((v) => v.is_default) ??
        productVariants[0];
      const quantities = productVariants.reduce(
        (acc, variant) => {
          const q = quantitiesByVariant.get(variant.id);
          if (q) {
            acc.onHand += q.onHand;
            acc.available += q.available;
            acc.reserved += q.reserved;
            acc.blocked += q.blocked;
          }
          return acc;
        },
        { onHand: 0, available: 0, reserved: 0, blocked: 0 }
      );
      const enrichedVariants: InventoryProductVariantListRow[] = productVariants.map((variant) => {
        const q = quantitiesByVariant.get(variant.id) ?? {
          onHand: 0,
          available: 0,
          reserved: 0,
          blocked: 0,
        };
        return {
          ...variant,
          thumbnail_url: variantImages.get(variant.id) ?? productImages.get(product.id) ?? null,
          on_hand_quantity: q.onHand,
          available_quantity: q.available,
          reserved_total_quantity: q.reserved,
          blocked_quantity: q.blocked,
          reorder_point: reorderByVariant.get(variant.id) ?? null,
          option_values: (optionValuesByVariant.get(variant.id) ?? []).sort(
            (a, b) => a.display_order - b.display_order
          ),
          custom_field_values: customFieldsByVariant.get(variant.id) ?? {},
        };
      });

      return {
        row_id: product.id,
        id: product.id,
        name: product.name,
        sku: defaultVariant?.sku ?? "",
        product_type: product.product_type,
        status: product.status,
        thumbnail_url: productImages.get(product.id) ?? null,
        variant_count: productVariants.length,
        on_hand_quantity: quantities.onHand,
        available_quantity: quantities.available,
        reserved_total_quantity: quantities.reserved,
        blocked_quantity: quantities.blocked,
        unit_code: unitsById.get(product.base_unit_id)?.code ?? "",
        updated_at: product.updated_at,
        sales_account_code: product.sales_account_code,
        purchase_account_code: product.purchase_account_code,
        tax_code: product.tax_code,
        tax_rate_percent: toNullableNumber(product.tax_rate_percent),
        tags: tagsByProduct.get(product.id) ?? [],
        custom_field_values: customFieldsByProduct.get(product.id) ?? {},
        variants: enrichedVariants,
        is_variant_row: false,
        variant_id: null,
        parent_product_name: null,
      };
    });
  }

  private static flattenProductRows(rows: InventoryProductListRow[]): InventoryProductListRow[] {
    return rows.flatMap((product) => {
      if (product.variant_count <= 1) return [{ ...product, row_id: product.id }];

      return product.variants.map((variant) => ({
        ...product,
        row_id: `${product.id}::${variant.id}`,
        name: variant.name,
        sku: variant.sku,
        status: variant.status,
        thumbnail_url: variant.thumbnail_url,
        variant_count: 1,
        on_hand_quantity: variant.on_hand_quantity,
        available_quantity: variant.available_quantity,
        reserved_total_quantity: variant.reserved_total_quantity,
        blocked_quantity: variant.blocked_quantity,
        custom_field_values: variant.custom_field_values,
        variants: [variant],
        is_variant_row: true,
        variant_id: variant.id,
        parent_product_name: product.name,
      }));
    });
  }

  private static async resolveProductListFilterProductIds(
    supabase: SupabaseClient,
    orgId: string,
    filters: DataViewListParams["filters"]
  ): Promise<ServiceResult<string[] | null>> {
    const client = supabase as any;
    let scopedIds: string[] | null = null;

    const tagFilter = Array.isArray(filters.tags)
      ? filters.tags
      : typeof filters.tags === "string" && filters.tags
        ? [filters.tags]
        : [];
    const tagNames = [...new Set(tagFilter.map((tag) => tag.trim()).filter(Boolean))];

    if (tagNames.length > 0) {
      const { data: tagsData, error: tagsError } = await client
        .from("inventory_tags")
        .select("id, name")
        .eq("organization_id", orgId)
        .is("deleted_at", null)
        .in("name", tagNames);
      if (tagsError) return { success: false, error: tagsError.message };

      const tagIds = ((tagsData ?? []) as Array<{ id: string; name: string }>).map((tag) => tag.id);
      if (tagIds.length !== tagNames.length) return { success: true, data: [] };

      const { data: linksData, error: linksError } = await client
        .from("inventory_product_tags")
        .select("product_id, tag_id")
        .eq("organization_id", orgId)
        .in("tag_id", tagIds);
      if (linksError) return { success: false, error: linksError.message };

      const tagIdsByProduct = new Map<string, Set<string>>();
      for (const row of (linksData ?? []) as Array<{ product_id: string; tag_id: string }>) {
        const values = tagIdsByProduct.get(row.product_id) ?? new Set<string>();
        values.add(row.tag_id);
        tagIdsByProduct.set(row.product_id, values);
      }

      const matchedIds = [...tagIdsByProduct.entries()]
        .filter(([, values]) => tagIds.every((tagId) => values.has(tagId)))
        .map(([productId]) => productId);
      scopedIds = intersectProductIds(scopedIds, matchedIds);
    }

    // SKU contains: the products with a live variant whose part number matches.
    const skuFilter = typeof filters.sku === "string" ? filters.sku.trim() : "";
    if (skuFilter) {
      const { data: skuHits, error: skuError } = await client
        .from("inventory_variants")
        .select("product_id")
        .eq("organization_id", orgId)
        .is("deleted_at", null)
        .ilike("sku", searchPattern(skuFilter))
        .limit(5000);
      if (skuError) return { success: false, error: skuError.message };
      scopedIds = intersectProductIds(scopedIds, [
        ...new Set(((skuHits ?? []) as Array<{ product_id: string }>).map((row) => row.product_id)),
      ]);
    }

    for (const [key, rawValue] of Object.entries(filters)) {
      if (!key.startsWith("custom_field:")) continue;
      const query = typeof rawValue === "string" ? rawValue.trim().toLowerCase() : "";
      if (!query) continue;
      const fieldId = key.replace("custom_field:", "");

      const { data: valuesData, error: valuesError } = await client
        .from("inventory_custom_field_values")
        .select("product_id, value_text, value_number, value_date, value_boolean, value_json")
        .eq("organization_id", orgId)
        .eq("field_id", fieldId)
        .not("product_id", "is", null);
      if (valuesError) return { success: false, error: valuesError.message };

      const matchedIds = (
        (valuesData ?? []) as Array<{
          product_id: string | null;
          value_text: string | null;
          value_number: number | string | null;
          value_date: string | null;
          value_boolean: boolean | null;
          value_json: unknown;
        }>
      )
        .filter((row) => formatCustomFieldDisplayValue(row).toLowerCase().includes(query))
        .map((row) => row.product_id)
        .filter((productId): productId is string => Boolean(productId));

      scopedIds = intersectProductIds(scopedIds, [...new Set(matchedIds)]);
    }

    return { success: true, data: scopedIds };
  }

  private static async listVariantsForProducts(
    supabase: SupabaseClient,
    orgId: string,
    productIds: string[]
  ): Promise<ServiceResult<VariantRow[]>> {
    if (productIds.length === 0) return { success: true, data: [] };

    const { data, error } = await supabase
      .from("inventory_variants")
      .select(VARIANT_COLUMNS)
      .eq("organization_id", orgId)
      .in("product_id", productIds)
      .is("deleted_at", null)
      .order("is_default", { ascending: false })
      .order("sku", { ascending: true });

    if (error) return { success: false, error: error.message };
    return { success: true, data: (data ?? []) as VariantRow[] };
  }
}
