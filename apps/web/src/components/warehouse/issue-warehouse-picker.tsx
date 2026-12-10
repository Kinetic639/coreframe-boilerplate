"use client";

/**
 * The magazyn an outflow leaves (2026-12-10): blocked stock returned or
 * scrapped, the differences of a count. Lists the AutoStacja magazyny of the
 * active branch, grouped by jednostka, plus "bez magazynu" for stock not
 * booked to one. The database refuses taking more than the chosen magazyn
 * holds, so the picker shows that up front when it knows the parts.
 */
import { useEffect, useMemo } from "react";
import { useTranslations } from "next-intl";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Label } from "@/components/ui/label";
import { useWarehouseStock } from "@/hooks/use-branch-warehouses";
import type { DocumentUnit } from "@/server/services/warehouse-stock.service";

/** The value of the "bez magazynu" option. */
export const WITHOUT_WAREHOUSE = "__without__";

/** The magazyn to preselect: the only one, or the default of the only jednostka. */
export function defaultIssueWarehouse(units: DocumentUnit[]): string {
  const all = units.flatMap((u) => u.warehouses);
  if (all.length === 1) return all[0].id;
  if (units.length === 1 && units[0].defaultWarehouseId) return units[0].defaultWarehouseId;
  return "";
}

function fmt(n: number) {
  return Number.isInteger(n) ? String(n) : n.toFixed(2);
}

export function IssueWarehousePicker({
  units,
  value,
  onChange,
  needs,
  hint,
}: {
  units: DocumentUnit[];
  value: string;
  onChange: (value: string) => void;
  /** Parts and quantities leaving, to check against the magazyn's stock. */
  needs?: Array<{ variantId: string; quantity: number; label: string }>;
  hint?: string;
}) {
  const t = useTranslations("warehouseInventory.issueWarehouse");
  const warehouseId = value && value !== WITHOUT_WAREHOUSE ? value : null;
  const variantIds = useMemo(() => (needs ?? []).map((n) => n.variantId), [needs]);
  const stock = useWarehouseStock(warehouseId, variantIds);

  useEffect(() => {
    if (value) return;
    const preset = defaultIssueWarehouse(units);
    if (preset) onChange(preset);
  }, [units, value, onChange]);

  const short = useMemo(() => {
    if (!stock || !needs) return [];
    const wanted = new Map<string, { quantity: number; label: string }>();
    for (const n of needs) {
      const prev = wanted.get(n.variantId);
      wanted.set(n.variantId, {
        quantity: (prev?.quantity ?? 0) + n.quantity,
        label: prev?.label ?? n.label,
      });
    }
    return [...wanted.entries()]
      .filter(([variantId, w]) => w.quantity > (stock[variantId] ?? 0))
      .map(([variantId, w]) => ({ label: w.label, has: stock[variantId] ?? 0 }));
  }, [stock, needs]);

  return (
    <div className="grid gap-1.5" data-testid="issue-warehouse-picker">
      <Label>{t("label")}</Label>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger data-testid="issue-warehouse-select">
          <SelectValue placeholder={t("placeholder")} />
        </SelectTrigger>
        <SelectContent>
          {units.map((unit) => (
            <SelectGroup key={unit.id}>
              <SelectLabel>
                {unit.code}
                {unit.name ? ` · ${unit.name}` : ""}
              </SelectLabel>
              {unit.warehouses.map((w) => (
                <SelectItem key={w.id} value={w.id}>
                  {w.code}
                  {w.name ? ` · ${w.name}` : ""}
                </SelectItem>
              ))}
            </SelectGroup>
          ))}
          <SelectItem value={WITHOUT_WAREHOUSE}>{t("without")}</SelectItem>
        </SelectContent>
      </Select>
      <p className="text-xs text-muted-foreground">{hint ?? t("hint")}</p>
      {short.map((s) => (
        <p key={s.label} className="text-xs text-destructive" data-testid="issue-warehouse-short">
          {t("short", { part: s.label, count: fmt(s.has) })}
        </p>
      ))}
    </div>
  );
}
