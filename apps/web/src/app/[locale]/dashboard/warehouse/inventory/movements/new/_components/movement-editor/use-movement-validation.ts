import { useMemo } from "react";
import { useTranslations } from "next-intl";
import type { LineDraft, ValidationResult } from "./types";

export function useMovementValidation(
  typeCode: string,
  requiresSourceLocation: boolean,
  requiresDestinationLocation: boolean,
  senderName: string,
  recipientName: string,
  srcLoc: string,
  dstLoc: string,
  lines: LineDraft[],
  /** An MM to another magazyn may keep the shelf (U3) */
  changesWarehouse = false,
  /** The document's magazyn and an MMJ's target are obligatory (U3/U4) */
  warehouse: { warehouseMissing: boolean; transferTargetMissing: boolean } = {
    warehouseMissing: false,
    transferTargetMissing: false,
  },
  /** A PZ/KPZ names no counterparty from the CRM yet */
  counterpartyMissing = false,
  /** An issue: what the document's magazyn holds of each part (2026-12-09) */
  warehouseStock: { code: string; byVariant: Record<string, number> } | null = null,
  /** RW ogólne / PW: the note says what the parts are for (2026-12-17) */
  noteMissing = false
): ValidationResult {
  const t = useTranslations("warehouseInventory.movementEditor");
  return useMemo(() => {
    const documentErrors: string[] = [];
    const positionErrors: string[] = [];

    if (!typeCode) documentErrors.push(t("movementTypeRequired"));
    if (warehouse.warehouseMissing) documentErrors.push(t("warehouseRequired"));
    if (warehouse.transferTargetMissing) documentErrors.push(t("transferTargetRequired"));
    if (counterpartyMissing) documentErrors.push(t("counterpartyRequired"));
    if (noteMissing) documentErrors.push(t("noteRequired"));
    if (senderName.length > 200) documentErrors.push(t("senderNameTooLong"));
    if (recipientName.length > 200) documentErrors.push(t("recipientNameTooLong"));

    if (requiresSourceLocation && !srcLoc) positionErrors.push(t("srcLocationRequired"));
    if (requiresDestinationLocation && !dstLoc) positionErrors.push(t("destLocationRequired"));
    if (
      requiresSourceLocation &&
      requiresDestinationLocation &&
      srcLoc &&
      srcLoc === dstLoc &&
      !changesWarehouse
    ) {
      positionErrors.push(t("srcDestSame"));
    }
    if (lines.length === 0) positionErrors.push(t("addAtLeastOneItem"));
    lines.forEach((l, i) => {
      const q = Number(l.quantity);
      if (!l.quantity || q <= 0)
        positionErrors.push(t("lineQtyPositive", { num: i + 1, sku: l.sku || "?" }));
      if (requiresSourceLocation && l.on_hand_at_source !== null && q > l.on_hand_at_source)
        positionErrors.push(
          t("lineExceedsAvailable", { num: i + 1, sku: l.sku, qty: q, avail: l.on_hand_at_source })
        );
      const inWarehouse = warehouseStock?.byVariant[l.variant_id];
      if (inWarehouse !== undefined && q > inWarehouse)
        positionErrors.push(
          t("lineExceedsWarehouse", {
            num: i + 1,
            sku: l.sku,
            qty: q,
            avail: inWarehouse,
            warehouse: warehouseStock!.code,
          })
        );
    });

    const allErrors = [...documentErrors, ...positionErrors];
    return { documentErrors, positionErrors, allErrors, isValid: allErrors.length === 0 };
  }, [
    typeCode,
    requiresSourceLocation,
    requiresDestinationLocation,
    senderName,
    recipientName,
    srcLoc,
    dstLoc,
    lines,
    changesWarehouse,
    warehouse.warehouseMissing,
    warehouse.transferTargetMissing,
    counterpartyMissing,
    warehouseStock,
    noteMissing,
    t,
  ]);
}
