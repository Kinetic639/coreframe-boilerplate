/** What the product is: kept in stock, used up without reservations, or a service with a price only. */
export type ProductKind = "stocked" | "consumable" | "service";

/** How single pieces are followed: not at all, by serial number or by batch. */
export type ProductTracking = "none" | "serial" | "batch";

/** The stored product type: a tracked stocked product is serialized or lot tracked. */
export function productTypeFor(kind: ProductKind, tracking: ProductTracking) {
  if (kind !== "stocked") return kind;
  if (tracking === "serial") return "serialized";
  if (tracking === "batch") return "lot_tracked";
  return "stocked";
}

/** A typed amount ("1 234,50", "12.5") as a number, or null when empty or not a number. */
export function parseMoney(value: string | null | undefined): number | null {
  const trimmed = (value ?? "").replace(/\s/g, "").replace(",", ".");
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}

export function formatMoney(value: number, digits = 2) {
  return new Intl.NumberFormat("pl-PL", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(value);
}

const round = (value: number, digits = 2) => {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
};

/**
 * Gross price from the net sales price and VAT, and the margin (profit / sales
 * price), the markup (profit / purchase price) and the profit per piece.
 */
export function priceSummary(
  purchase: number | null,
  sales: number | null,
  vatPercent: number | null
) {
  const gross = sales == null ? null : round(sales * (1 + (vatPercent ?? 0) / 100));
  if (purchase == null || sales == null) {
    return { gross, margin: null, markup: null, profit: null };
  }
  const profit = round(sales - purchase);
  return {
    gross,
    profit,
    margin: sales > 0 ? round((profit / sales) * 100, 1) : null,
    markup: purchase > 0 ? round((profit / purchase) * 100, 1) : null,
  };
}

/** Typ of a stored product type (a bundle is shown as stocked). */
export function kindFromProductType(type: string | null | undefined): ProductKind {
  if (type === "consumable" || type === "service") return type;
  return "stocked";
}

/** Śledzenie of a stored product type. */
export function trackingFromProductType(type: string | null | undefined): ProductTracking {
  if (type === "serialized") return "serial";
  if (type === "lot_tracked") return "batch";
  return "none";
}
