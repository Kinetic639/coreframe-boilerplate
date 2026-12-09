"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { AlertTriangle, Inbox, Plus, Search, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import type { InventoryMovementType } from "@/lib/warehouse/inventory-types";
import type { LineDraft, LocationOption } from "./types";

type Props = {
  selType: InventoryMovementType | null;
  isPZ: boolean;
  is801: boolean;
  srcLoc: string;
  dstLoc: string;
  /** Zone 5: destination fixed to the receiving zone (PZ). */
  lockedDestinationId?: string | null;
  stockableLocations: LocationOption[];
  lines: LineDraft[];
  pickerDisabled: boolean;
  importedLinesLocked: boolean;
  manualCorrectionMode: boolean;
  onEnableManualCorrections: () => void;
  onOpenPicker: () => void;
  onRemoveLine: (key: string) => void;
  onUpdateLineQty: (key: string, val: string) => void;
  onSrcLocChange: (val: string) => void;
  onDstLocChange: (val: string) => void;
  /** An issue: what the document's magazyn holds of each part (2026-12-09) */
  warehouseStock?: { code: string; byVariant: Record<string, number> } | null;
};

const MovementLineRow = React.memo(function MovementLineRow({
  line,
  idx,
  is801,
  onUpdateQty,
  onRemove,
  importedLinesLocked,
  showWarehouseStock,
  inWarehouse,
}: {
  line: LineDraft;
  idx: number;
  is801: boolean;
  onUpdateQty: (key: string, val: string) => void;
  onRemove: (key: string) => void;
  importedLinesLocked: boolean;
  showWarehouseStock: boolean;
  /** What the document's magazyn holds of this part (undefined: not read yet) */
  inWarehouse: number | undefined;
}) {
  const t = useTranslations("warehouseInventory.movementEditor");
  const q = Number(line.quantity) || 0;
  const overLimit = is801 && line.on_hand_at_source !== null && q > line.on_hand_at_source;
  const overWarehouse = inWarehouse !== undefined && q > inWarehouse;
  const hasError = q <= 0 || overLimit || overWarehouse;
  const orderNumber = line.note?.replace(/^Zlecenie:\s*/i, "") ?? "";
  const lineLocked = line.origin === "imported" && importedLinesLocked;
  return (
    <tr className={cn("group hover:bg-muted/30 transition-colors", hasError && "bg-destructive/5")}>
      <td className="py-2 px-3 text-center text-muted-foreground font-mono text-xs">{idx + 1}</td>
      <td className="py-2 px-3 font-mono text-foreground">{line.sku}</td>
      <td className="min-w-0 py-2 px-3">
        <div className="w-full min-w-0 truncate font-medium text-foreground">
          {line.product_name}
        </div>
        {line.brand_name && (
          <span className="text-xs text-muted-foreground">{line.brand_name}</span>
        )}
      </td>
      <td className="py-2 px-3 text-center">
        <Badge variant="outline" className="text-[10px] rounded-sm font-mono">
          {line.unit_code}
        </Badge>
      </td>
      {is801 && (
        <td className="py-2 px-3 text-center font-mono text-muted-foreground">
          {line.on_hand_at_source ?? "—"}
        </td>
      )}
      {showWarehouseStock && (
        <td
          className={cn(
            "py-2 px-3 text-center font-mono",
            overWarehouse ? "text-destructive font-semibold" : "text-muted-foreground"
          )}
          data-testid="line-warehouse-stock"
        >
          {inWarehouse ?? "…"}
        </td>
      )}
      <td className="py-2 px-3">
        <div className="flex items-center justify-center gap-1">
          <button
            type="button"
            onClick={() => onUpdateQty(line.key, String(q - 1))}
            disabled={lineLocked}
            className="h-6 w-6 rounded-sm border bg-card hover:bg-muted flex items-center justify-center text-xs font-bold transition disabled:cursor-not-allowed disabled:opacity-40"
          >
            −
          </button>
          <Input
            type="number"
            min="1"
            max={line.on_hand_at_source ?? undefined}
            value={line.quantity}
            onChange={(e) => onUpdateQty(line.key, e.target.value)}
            disabled={lineLocked}
            className={cn(
              "h-7 w-16 text-center text-sm font-mono font-bold rounded-sm",
              hasError && "border-destructive"
            )}
          />
          <button
            type="button"
            onClick={() => onUpdateQty(line.key, String(q + 1))}
            disabled={lineLocked}
            className="h-6 w-6 rounded-sm border bg-card hover:bg-muted flex items-center justify-center text-xs font-bold transition disabled:cursor-not-allowed disabled:opacity-40"
          >
            +
          </button>
        </div>
        {overLimit && (
          <span className="text-xs text-destructive font-semibold block text-center mt-0.5">
            {t("exceedsAvailable")}
          </span>
        )}
        {!overLimit && overWarehouse && (
          <span className="text-xs text-destructive font-semibold block text-center mt-0.5">
            {t("exceedsWarehouse")}
          </span>
        )}
        {q <= 0 && (
          <span className="text-xs text-destructive font-semibold block text-center mt-0.5">
            {t("qtyMustBePositive")}
          </span>
        )}
      </td>
      <td className="py-2 px-3 font-mono text-xs text-muted-foreground">{orderNumber || "—"}</td>
      <td className="py-2 px-3 text-center">
        <button
          type="button"
          onClick={() => onRemove(line.key)}
          disabled={lineLocked}
          className="p-1 text-muted-foreground hover:text-destructive hover:bg-destructive/10 rounded-sm transition opacity-0 group-hover:opacity-100 disabled:pointer-events-none disabled:opacity-20"
        >
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      </td>
    </tr>
  );
});

export const MovementPositionsTab = React.memo(function MovementPositionsTab({
  selType,
  isPZ,
  is801,
  srcLoc,
  dstLoc,
  lockedDestinationId = null,
  stockableLocations,
  lines,
  pickerDisabled,
  importedLinesLocked,
  manualCorrectionMode,
  onEnableManualCorrections,
  onOpenPicker,
  onRemoveLine,
  onUpdateLineQty,
  onSrcLocChange,
  onDstLocChange,
  warehouseStock = null,
}: Props) {
  const t = useTranslations("warehouseInventory.movementEditor");
  const locLabel = (loc: LocationOption) => (loc.code ? `${loc.code} — ${loc.name}` : loc.name);

  return (
    <div className="space-y-4">
      {/* Warehouse Routing */}
      <section className="rounded-sm border border-dashed bg-muted/30 p-4">
        <div className="text-xs uppercase font-bold tracking-wider text-muted-foreground mb-3">
          {t("warehouseRouting")}
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {is801 ? (
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-1">
                {t("sourceLocation")} <span className="text-destructive ml-0.5">*</span>
              </label>
              <select
                value={srcLoc}
                onChange={(e) => onSrcLocChange(e.target.value)}
                className="h-9 w-full rounded-sm border border-input bg-background px-3 text-sm"
              >
                <option value="">{t("selectSourceBin")}</option>
                {stockableLocations.map((l) => (
                  <option key={l.id} value={l.id}>
                    {locLabel(l)}
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <div className="rounded-sm border border-dashed bg-muted/50 p-3 flex flex-col justify-center opacity-60">
              <span className="text-[10px] font-mono uppercase text-muted-foreground">
                {t("sourceNotApplicable")}
              </span>
              <span className="text-xs text-muted-foreground mt-0.5">
                {t("sourceNotApplicableDesc")}
              </span>
            </div>
          )}
          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-1">
              {t("destinationLocation")} <span className="text-destructive ml-0.5">*</span>
            </label>
            <select
              value={dstLoc}
              onChange={(e) => onDstLocChange(e.target.value)}
              disabled={!!lockedDestinationId}
              data-testid="movement-destination-select"
              className="h-9 w-full rounded-sm border border-input bg-background px-3 text-sm disabled:opacity-80"
            >
              <option value="">{t("selectDestBin")}</option>
              {stockableLocations
                .filter((l) => l.id !== srcLoc)
                .map((l) => (
                  <option key={l.id} value={l.id}>
                    {locLabel(l)}
                  </option>
                ))}
            </select>
            {lockedDestinationId && (
              <p
                className="text-muted-foreground mt-1 text-xs"
                data-testid="movement-receiving-hint"
              >
                {t("receivingZoneHint")}
              </p>
            )}
          </div>
        </div>
      </section>

      {/* Positions Table */}
      <section className="rounded-sm border bg-card">
        <div className="flex items-center justify-between border-b px-4 py-3">
          <div className="flex items-center gap-2">
            <h2 className="text-xs uppercase tracking-wider font-bold text-foreground">
              B. {t("positionsTab")}
            </h2>
            <Badge variant="secondary" className="text-[10px] rounded-sm">
              {lines.length}
            </Badge>
            {importedLinesLocked && (
              <Badge
                variant="outline"
                className="text-[10px] rounded-sm border-amber-500/40 text-amber-700"
              >
                {t("importedBadge")}
              </Badge>
            )}
            {manualCorrectionMode && (
              <Badge
                variant="outline"
                className="text-[10px] rounded-sm border-primary/40 text-primary"
              >
                {t("manualCorrectionsEnabled")}
              </Badge>
            )}
          </div>
          {importedLinesLocked ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-8 text-xs gap-1.5"
              onClick={onEnableManualCorrections}
            >
              <AlertTriangle className="h-3.5 w-3.5" />
              {t("enableManualCorrections")}
            </Button>
          ) : (
            <Button
              size="sm"
              className="h-8 text-xs gap-1.5"
              disabled={pickerDisabled || !selType}
              onClick={onOpenPicker}
            >
              <Plus className="h-3.5 w-3.5" />
              {t("addItems")}
            </Button>
          )}
        </div>

        {is801 && !srcLoc && (
          <div className="mx-4 mt-3 p-2.5 rounded-sm border border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-300 text-xs flex items-start gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
            <div>
              <span className="font-bold block text-[10px] uppercase">
                {t("itemPickerDisabled")}
              </span>
              {t("itemPickerDisabledDesc")}
            </div>
          </div>
        )}

        <div className="overflow-x-auto">
          {lines.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-14 px-4 text-center">
              <div className="w-10 h-10 rounded-sm border bg-muted flex items-center justify-center mb-3">
                <Inbox className="h-5 w-5 text-muted-foreground" />
              </div>
              <h3 className="text-xs font-bold uppercase tracking-wider text-foreground">
                {t("noPositionsAdded")}
              </h3>
              <p className="text-muted-foreground text-xs max-w-xs mt-1 mb-4">
                {t("noPositionsAddedDesc")}
              </p>
              {!pickerDisabled && !importedLinesLocked && selType && (
                <Button variant="default" size="sm" className="gap-1.5" onClick={onOpenPicker}>
                  <Plus className="h-3.5 w-3.5" />
                  {t("addFirstItem")}
                </Button>
              )}
            </div>
          ) : (
            <table className="w-full text-sm min-w-[700px]">
              <thead>
                <tr className="border-b text-[10px] uppercase font-semibold text-muted-foreground select-none bg-muted/30">
                  <th className="py-2.5 px-3 text-center w-10">{t("colNumber")}</th>
                  <th className="py-2.5 px-3 w-32 font-mono">{t("colSku")}</th>
                  <th className="py-2.5 px-3">{t("colProductBrand")}</th>
                  <th className="py-2.5 px-3 text-center w-16">{t("colUnit")}</th>
                  {is801 && <th className="py-2.5 px-3 text-center w-20">{t("colAvail")}</th>}
                  {warehouseStock && (
                    <th className="py-2.5 px-3 text-center w-24">
                      {t("colWarehouseStock", { warehouse: warehouseStock.code })}
                    </th>
                  )}
                  <th className="py-2.5 px-3 text-center w-28">{t("colQuantity")}</th>
                  <th className="py-2.5 px-3 w-44 font-mono text-left">Zlecenie / Order</th>
                  <th className="py-2.5 px-3 text-center w-12" />
                </tr>
              </thead>
              <tbody className="divide-y">
                {lines.map((line, idx) => (
                  <MovementLineRow
                    key={line.key}
                    line={line}
                    idx={idx}
                    is801={is801}
                    onUpdateQty={onUpdateLineQty}
                    onRemove={onRemoveLine}
                    importedLinesLocked={importedLinesLocked}
                    showWarehouseStock={Boolean(warehouseStock)}
                    inWarehouse={warehouseStock?.byVariant[line.variant_id]}
                  />
                ))}
              </tbody>
            </table>
          )}
        </div>

        {lines.length > 0 && !pickerDisabled && !importedLinesLocked && selType && (
          <div className="border-t px-4 py-2">
            <Button
              variant="ghost"
              size="sm"
              className="w-full h-8 text-sm text-muted-foreground gap-1.5"
              onClick={onOpenPicker}
            >
              <Plus className="h-3.5 w-3.5" />
              {t("addMoreItems")}
            </Button>
          </div>
        )}
      </section>
    </div>
  );
});
