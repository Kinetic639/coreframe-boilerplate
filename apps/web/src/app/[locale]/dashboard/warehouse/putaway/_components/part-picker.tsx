"use client";

import { useTranslations } from "next-intl";
import { Minus, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import type { ReceivingPendingItem } from "@/server/services/inventory-receiving.service";
import { formatQty as fmt, itemKey } from "./putaway-utils";

export type PickState = Record<string, { checked: boolean; quantity: number }>;

export function initialPick(items: ReceivingPendingItem[], checked: boolean): PickState {
  return Object.fromEntries(items.map((i) => [itemKey(i), { checked, quantity: i.quantity }]));
}

export function pickedLines(items: ReceivingPendingItem[], pick: PickState) {
  return items.flatMap((item) => {
    const p = pick[itemKey(item)];
    if (!p?.checked || !(p.quantity > 0)) return [];
    return [
      {
        variantId: item.variantId,
        quantity: Math.min(p.quantity, item.quantity),
        repairOrderLineId: item.repairOrderLineId,
      },
    ];
  });
}

type Props = {
  items: ReceivingPendingItem[];
  pick: PickState;
  onChange: (next: PickState) => void;
  /** Optional per-item hint (e.g. "stała kuweta R01-A-K01"). */
  hint?: (item: ReceivingPendingItem) => string | null;
};

/**
 * Touch-first part list: the whole row toggles the part, quantity has big
 * -/+ buttons (no keyboard needed for the usual "all of it" case).
 */
export function PartPicker({ items, pick, onChange, hint }: Props) {
  const t = useTranslations("modules.warehouse.putaway.scan");

  const set = (
    item: ReceivingPendingItem,
    patch: Partial<{ checked: boolean; quantity: number }>
  ) => {
    const key = itemKey(item);
    const current = pick[key] ?? { checked: false, quantity: item.quantity };
    onChange({ ...pick, [key]: { ...current, ...patch } });
  };

  const step = (item: ReceivingPendingItem, delta: number) => {
    const current = pick[itemKey(item)]?.quantity ?? item.quantity;
    const next = Math.min(Math.max(current + delta, 0), item.quantity);
    set(item, { quantity: next, checked: next > 0 });
  };

  if (items.length === 0) {
    return <p className="text-muted-foreground py-6 text-center text-sm">{t("noParts")}</p>;
  }

  return (
    <div className="divide-y overflow-hidden rounded-lg border" data-testid="part-picker">
      {items.map((item, i) => {
        const p = pick[itemKey(item)] ?? { checked: false, quantity: item.quantity };
        const note = hint?.(item);
        return (
          <div
            key={itemKey(item)}
            className="flex min-h-12 items-stretch"
            data-testid="part-picker-row"
          >
            <span className="bg-muted/30 text-primary flex w-11 shrink-0 items-center justify-center border-r text-sm font-medium tabular-nums">
              {i + 1}
            </span>
            <button
              type="button"
              className="flex min-w-0 flex-1 items-center gap-3 px-3 py-1.5 text-left"
              onClick={() => set(item, { checked: !p.checked })}
              aria-pressed={p.checked}
            >
              <span className="min-w-0 flex-1">
                <span className="block truncate font-mono text-sm font-medium">
                  {item.sku ?? "—"}
                </span>
                <span className="text-muted-foreground block truncate text-xs">
                  {item.productName ?? ""}
                </span>
                {note && <span className="block text-xs text-amber-500">{note}</span>}
              </span>
              {item.quantity <= 1 ? (
                <span className="shrink-0 font-mono text-sm font-semibold">{fmt(p.quantity)}</span>
              ) : null}
            </button>
            {item.quantity > 1 ? (
              <div className="flex shrink-0 items-center gap-1">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="h-9 w-9"
                  onClick={() => step(item, -1)}
                  aria-label={t("less")}
                >
                  <Minus className="h-4 w-4" />
                </Button>
                <span
                  className="w-8 text-center font-mono text-sm font-semibold"
                  data-testid="part-picker-qty"
                >
                  {fmt(p.quantity)}
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="h-9 w-9"
                  onClick={() => step(item, 1)}
                  aria-label={t("more")}
                >
                  <Plus className="h-4 w-4" />
                </Button>
              </div>
            ) : null}
            <button
              type="button"
              className="flex shrink-0 items-center pr-3 pl-2"
              onClick={() => set(item, { checked: !p.checked })}
              aria-label={item.productName ?? item.sku ?? ""}
            >
              <Checkbox checked={p.checked} className="size-5" tabIndex={-1} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
