import type { ReceivingPendingItem } from "@/server/services/inventory-receiving.service";

export function itemKey(item: ReceivingPendingItem) {
  const zw = item.internalOrder
    ? `${item.internalOrder.lineId}:${item.internalOrder.transfer?.id ?? "here"}`
    : null;
  return `${item.variantId}:${item.repairOrderLineId ?? zw ?? "free"}`;
}

export function locLabel(code: string | null | undefined, name: string | null | undefined) {
  if (code && name) return `${code} · ${name}`;
  return code ?? name ?? "—";
}

export function formatQty(value: number) {
  return Number.isInteger(value) ? String(value) : value.toFixed(2).replace(/\.?0+$/, "");
}

/** Repair-order parts that go into containers (not bulk material). */
export function isContainerPart(item: ReceivingPendingItem) {
  return !!item.repairOrderLineId && item.handlingMode !== "bulk";
}

/** Parts put away loose on a location: free stock and bulk material. */
export function isLoosePart(item: ReceivingPendingItem) {
  if (item.internalOrder) return false;
  return !item.repairOrderLineId || item.handlingMode === "bulk";
}

/** Parts held under an internal order alone: they leave for it, never go on a shelf. */
export function isInternalOrderPart(item: ReceivingPendingItem) {
  return !!item.internalOrder;
}

export type RepairOrderInfo = {
  zlNumber: string | null;
  clientName: string | null;
  vehicleBrand: string | null;
  containers: Array<{
    id: string;
    code: string;
    status: string;
    location: { id: string; code: string | null; name: string | null } | null;
    /** What already lies in it. */
    lines?: Array<{
      sku: string | null;
      productName: string | null;
      quantity: number;
      unitCode: string | null;
    }>;
  }>;
  /** Locations where parts of the order lie reserved outside containers (bulk). */
  looseLocations?: Array<{ id: string; code: string | null; name: string | null }>;
  /** The jednostka of the order (3112) and its name (Volkswagen). */
  unitCode?: string | null;
  unitName?: string | null;
  /** Magazyny its reserved parts are booked to (115, 315...). */
  warehouseCodes?: string[];
  /** Its order lines already put away outside the receiving zone. */
  placedLineIds?: string[];
};

/** Locations that take only their assigned products, each with the waiting products it takes. */
export type OnlyAssigned = Record<string, string[]>;

/**
 * Why putting `item` on `locationId` deserves a second look, or null:
 * free stock with a fixed location elsewhere, or a location that takes only
 * its assigned products and not this one.
 */
export function placementWarning(
  item: ReceivingPendingItem,
  locationId: string,
  onlyAssigned: OnlyAssigned = {}
):
  | { kind: "offFixed"; fixed: NonNullable<ReceivingPendingItem["defaultLocation"]> }
  | { kind: "notAssigned" }
  | null {
  const allowed = onlyAssigned[locationId];
  if (allowed && !allowed.includes(item.productId)) return { kind: "notAssigned" };
  if (
    item.defaultLocation &&
    !item.repairOrderLineId &&
    item.handlingMode !== "bulk" &&
    item.defaultLocation.id !== locationId
  ) {
    return { kind: "offFixed", fixed: item.defaultLocation };
  }
  return null;
}
