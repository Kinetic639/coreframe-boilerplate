import type { ColumnSet } from "@/components/data-table/columns";

/** Shared by the page (server) and the workspace (client). */
export const LOCATION_COLUMNS = ["kind", "behaviour", "skus", "quantity", "status"] as const;

export function locationsColumnSet(labels: Record<string, string>): ColumnSet<string> {
  return {
    ids: LOCATION_COLUMNS,
    labels: {
      kind: labels.kind,
      behaviour: labels.behaviour,
      skus: labels.skus,
      quantity: labels.quantity,
      status: labels.status,
    },
    widths: { kind: 130, behaviour: 130, skus: 90, quantity: 110, status: 190 },
    shownByDefault: LOCATION_COLUMNS,
    pinned: { id: "name", label: labels.location, width: 420 },
  };
}

export function formatQuantity(value: number) {
  return new Intl.NumberFormat("pl-PL", { maximumFractionDigits: 3 }).format(value);
}

/** The new location page, optionally inside a parent. */
export function newHref(parentId: string | null) {
  return parentId
    ? { pathname: "/dashboard/warehouse/locations/new" as const, query: { parent: parentId } }
    : { pathname: "/dashboard/warehouse/locations/new" as const };
}

export function hrefFor(
  pathname: "/dashboard/warehouse/locations/[locationId]/edit",
  locationId: string
) {
  return { pathname, params: { locationId } };
}
