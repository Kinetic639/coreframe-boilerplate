"use client";

/**
 * The AutoStacja magazyny of the active branch and what one of them holds:
 * for every form that issues stock from one magazyn (movement editor,
 * blocked stock, count sessions).
 */
import { useEffect, useState } from "react";
import {
  getWarehouseStockAction,
  listDocumentWarehousesAction,
} from "@/app/actions/warehouse/inventory";
import type { DocumentUnit } from "@/server/services/warehouse-stock.service";

/** Jednostki of the active branch with their magazyny; null while loading. */
export function useDocumentUnits() {
  const [units, setUnits] = useState<DocumentUnit[] | null>(null);
  useEffect(() => {
    let alive = true;
    void (async () => {
      const res = (await listDocumentWarehousesAction()) as {
        success: boolean;
        data?: DocumentUnit[];
      };
      if (alive) setUnits(res.success ? (res.data ?? []) : []);
    })();
    return () => {
      alive = false;
    };
  }, []);
  return units;
}

/**
 * What the document's magazyn holds of each part on the lines (2026-12-09):
 * an issue takes only what its magazyn holds, not what the branch holds.
 * null while not needed or not read yet.
 */
export function useWarehouseStock(warehouseId: string | null, variantIds: string[]) {
  const key = [...new Set(variantIds)].sort().join(",");
  const [stock, setStock] = useState<{ key: string; byVariant: Record<string, number> } | null>(
    null
  );
  useEffect(() => {
    if (!warehouseId || !key) return;
    let alive = true;
    const requestKey = `${warehouseId}|${key}`;
    void (async () => {
      const res = (await getWarehouseStockAction({
        warehouseId,
        variantIds: key.split(","),
      })) as { success: boolean; data?: Record<string, number> };
      if (alive && res.success && res.data) setStock({ key: requestKey, byVariant: res.data });
    })();
    return () => {
      alive = false;
    };
  }, [warehouseId, key]);
  if (!warehouseId || !key || stock?.key !== `${warehouseId}|${key}`) return null;
  return stock.byVariant;
}
