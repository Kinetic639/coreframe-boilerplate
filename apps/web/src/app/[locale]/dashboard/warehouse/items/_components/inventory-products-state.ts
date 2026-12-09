import {
  createLoader,
  createParser,
  createSerializer,
  parseAsArrayOf,
  parseAsBoolean,
  parseAsFloat,
  parseAsInteger,
  parseAsNumberLiteral,
  parseAsString,
  parseAsStringLiteral,
  type inferParserType,
} from "nuqs/server";
import type { DataViewListParams } from "@/lib/data-view/types";

type Filters = DataViewListParams["filters"];
const parseFilters = createParser<Filters>({
  parse(value) {
    try {
      const result: unknown = JSON.parse(value);
      if (!result || typeof result !== "object" || Array.isArray(result)) return null;
      return Object.fromEntries(
        Object.entries(result).filter(
          ([key, value]) => key.startsWith("custom_field:") && typeof value === "string"
        )
      );
    } catch {
      return null;
    }
  },
  serialize: JSON.stringify,
});
export const PRODUCT_TYPES = [
  "stocked",
  "consumable",
  "service",
  "serialized",
  "lot_tracked",
  "bundle",
] as const;
export const PRODUCT_STATUSES = ["active", "archived", "discontinued"] as const;
export const PAGE_SIZES = [20, 50, 100] as const;
export const PRODUCT_SORTS = [
  "name",
  "product_type",
  "status",
  "updated_at",
  "on_hand_quantity",
  "available_quantity",
  "reserved_total_quantity",
  "blocked_quantity",
] as const;
export type ProductSort = (typeof PRODUCT_SORTS)[number];
/** Stock conditions (any of them keeps a product): with stock, none free, R > 0, B > 0. */
export const STOCK_FILTERS = ["available", "unavailable", "reserved", "blocked"] as const;
/** A day, `2026-11-12` (anything else is dropped). */
const parseAsDay = createParser({
  parse: (value) => (/^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null),
  serialize: (value: string) => value,
});
/** A uuid (anything else is dropped). */
const parseAsUuid = createParser({
  parse: (value) =>
    /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(value) ? value : null,
  serialize: (value: string) => value,
});
/** Ready ranges of the "last change" filter. */
export const CHANGED_WITHIN = ["7d", "30d", "90d"] as const;
/**
 * The quantity columns' ranges: the address keys of each bound and the
 * service's filter keys (`on_hand_min`, ...).
 */
export const QUANTITY_RANGES = [
  { column: "on_hand_quantity", filter: "on_hand", min: "nastanie_od", max: "nastanie_do" },
  { column: "available_quantity", filter: "available", min: "dostepne_od", max: "dostepne_do" },
  { column: "reserved_total_quantity", filter: "reserved", min: "r_od", max: "r_do" },
  { column: "blocked_quantity", filter: "blocked", min: "b_od", max: "b_do" },
] as const;

export const productParsers = {
  q: parseAsString.withDefault(""),
  strona: parseAsInteger.withDefault(1),
  wierszy: parseAsNumberLiteral(PAGE_SIZES).withDefault(50),
  sort: parseAsStringLiteral(PRODUCT_SORTS).withDefault("updated_at"),
  direction: parseAsStringLiteral(["asc", "desc"] as const).withDefault("desc"),
  selected: createParser({
    parse: (value) => (/^[\da-f-]{36}(::[\da-f-]{36})?$/i.test(value) ? value : null),
    serialize: (value) => value,
  }),
  tab: parseAsStringLiteral([
    "info",
    "variants",
    "stock",
    "availability",
    "suppliers",
  ] as const).withDefault("info"),
  status: parseAsArrayOf(parseAsStringLiteral(PRODUCT_STATUSES)).withDefault([]),
  product_type: parseAsArrayOf(parseAsStringLiteral(PRODUCT_TYPES)).withDefault([]),
  grouped: parseAsBoolean.withDefault(true),
  stan: parseAsArrayOf(parseAsStringLiteral(STOCK_FILTERS)).withDefault([]),
  is_variant: parseAsArrayOf(parseAsStringLiteral(["true", "false"] as const)).withDefault([]),
  filters: parseFilters.withDefault({}),
  // A filter per column: name and SKU contain, the last change, the quantities.
  nazwa: parseAsString.withDefault(""),
  sku: parseAsString.withDefault(""),
  zmiana: parseAsStringLiteral(CHANGED_WITHIN),
  zmiana_od: parseAsDay,
  zmiana_do: parseAsDay,
  nastanie_od: parseAsFloat,
  nastanie_do: parseAsFloat,
  dostepne_od: parseAsFloat,
  dostepne_do: parseAsFloat,
  r_od: parseAsFloat,
  r_do: parseAsFloat,
  b_od: parseAsFloat,
  b_do: parseAsFloat,
  // Jednostka / magazyn AutoStacji: the quantities are those of the chosen
  // magazyny, and only what is in them is listed (2026-12-09).
  jednostka: parseAsArrayOf(parseAsUuid).withDefault([]),
  magazyn: parseAsArrayOf(parseAsUuid).withDefault([]),
};

/** The first day of a ready "last change" range (days back from today, UTC). */
function changedSince(within: (typeof CHANGED_WITHIN)[number], today = new Date()) {
  const days = Number.parseInt(within, 10);
  const since = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()));
  since.setUTCDate(since.getUTCDate() - days);
  return since.toISOString().slice(0, 10);
}
export type ProductState = inferParserType<typeof productParsers>;
export const loadProductState = createLoader(productParsers);
export const serializeProductState = createSerializer(productParsers);
export function productHref(path: string, state: ProductState, patch: Partial<ProductState> = {}) {
  return serializeProductState(path, { ...state, ...patch });
}
export function productListParams(state: ProductState): DataViewListParams {
  return {
    search: state.q.trim().slice(0, 100),
    page: Math.max(1, state.strona),
    pageSize: state.wierszy,
    sort: { field: state.sort, direction: state.direction },
    filters: {
      ...state.filters,
      status: state.status.length ? state.status : null,
      product_type: state.product_type.length ? state.product_type : null,
      __group_variants: state.grouped,
      // Stock sums are per product: the filter applies to the grouped list.
      stock: state.grouped && state.stan.length ? state.stan : null,
      is_variant:
        !state.grouped && state.is_variant.length === 1 ? state.is_variant[0] === "true" : null,
      name: state.nazwa.trim() ? state.nazwa.trim().slice(0, 100) : null,
      sku: state.sku.trim() ? state.sku.trim().slice(0, 100) : null,
      updated_from: state.zmiana_od ?? (state.zmiana ? changedSince(state.zmiana) : null),
      updated_to: state.zmiana_do ?? null,
      warehouse_units: state.jednostka.length ? state.jednostka : null,
      warehouses: state.magazyn.length ? state.magazyn : null,
      // Quantity sums are per product: their ranges apply to the grouped list.
      ...Object.fromEntries(
        QUANTITY_RANGES.flatMap((range) =>
          state.grouped
            ? [
                [
                  `${range.filter}_min`,
                  state[range.min] !== null ? String(state[range.min]) : null,
                ],
                [
                  `${range.filter}_max`,
                  state[range.max] !== null ? String(state[range.max]) : null,
                ],
              ]
            : []
        )
      ),
    },
  };
}

/** Translate old DataView links once; the shared controls then own the canonical URL. */
export function migrateProductSearchParams(raw: Record<string, string | string[] | undefined>) {
  const next = { ...raw };
  let changed = false;
  for (const [oldKey, newKey] of [
    ["search", "q"],
    ["page", "strona"],
    ["pageSize", "wierszy"],
  ]) {
    if (raw[oldKey] !== undefined) {
      next[newKey] ??= raw[oldKey];
      delete next[oldKey];
      changed = true;
    }
  }
  if (typeof raw.sort === "string" && raw.sort.includes(".")) {
    const [field, direction] = raw.sort.split(".");
    next.sort = field;
    next.direction = direction;
    changed = true;
  }
  if (typeof raw.filters === "string") {
    try {
      const filters: Filters = JSON.parse(raw.filters);
      if (filters && typeof filters === "object" && !Array.isArray(filters)) {
        for (const key of ["status", "product_type"])
          if (filters[key]) {
            next[key] ??= Array.isArray(filters[key])
              ? (filters[key] as string[]).join(",")
              : String(filters[key]);
            changed = true;
          }
        if (filters.__group_variants !== undefined) {
          next.grouped = String(filters.__group_variants);
          changed = true;
        }
        if (typeof filters.is_variant === "boolean") {
          next.is_variant = String(filters.is_variant);
          changed = true;
        }
      }
    } catch {
      /* The parser safely discards malformed filters. */
    }
  }
  return { params: next, changed };
}
