"use client";

import { useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { Plus, Search, Tag } from "lucide-react";
import { Link } from "@/i18n/navigation";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { resolveProductGroup } from "@/lib/warehouse/product-groups";
import type { InventoryProductGroupRow } from "@/lib/warehouse/inventory-types";
import { cn } from "@/utils";

/**
 * First step of a new product: the group, which fills in the type and unit,
 * adds its fields and may require a supplier. "Bez grupy" skips it.
 */
export function ProductGroupDialog({
  open,
  onOpenChange,
  groups,
  units,
  selectedId,
  onChoose,
  title,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  groups: InventoryProductGroupRow[];
  units: Array<{ id: string; code: string }>;
  selectedId: string | null;
  onChoose: (groupId: string | null) => void;
  /** Heading; "Nowy produkt" when not given. */
  title?: string;
}) {
  const t = useTranslations("warehouseInventory.productForm.groupDialog");
  const tf = useTranslations("warehouseInventory.productForm");
  const [query, setQuery] = useState("");

  const rows = useMemo(() => {
    const ordered: Array<{ group: InventoryProductGroupRow; label: string; sub: boolean }> = [];
    const byOrder = (a: InventoryProductGroupRow, b: InventoryProductGroupRow) =>
      a.sort_order - b.sort_order || a.name.localeCompare(b.name, "pl");
    for (const main of groups.filter((group) => !group.parent_id).sort(byOrder)) {
      ordered.push({ group: main, label: main.name, sub: false });
      for (const sub of groups.filter((group) => group.parent_id === main.id).sort(byOrder)) {
        ordered.push({ group: sub, label: `${main.name} / ${sub.name}`, sub: true });
      }
    }
    const needle = query.trim().toLowerCase();
    return needle ? ordered.filter((row) => row.label.toLowerCase().includes(needle)) : ordered;
  }, [groups, query]);

  const describe = (group: InventoryProductGroupRow) => {
    const effective = resolveProductGroup(groups, group.id);
    const settings = effective?.settings ?? {};
    return [
      settings.default_unit_id
        ? units.find((unit) => unit.id === settings.default_unit_id)?.code
        : null,
      settings.default_product_type ? tf(`kind.${settings.default_product_type}`) : null,
      effective?.fields.length ? tf("group.fields", { count: effective.fields.length }) : null,
      settings.require_supplier ? tf("group.requiresSupplier") : null,
      t("products", { count: group.product_count }),
    ]
      .filter(Boolean)
      .join(" · ");
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="grid max-h-[85dvh] max-w-xl grid-rows-[auto_auto_minmax(0,1fr)_auto] gap-4">
        <DialogHeader>
          <DialogTitle>{title ?? t("title")}</DialogTitle>
          <DialogDescription>{t("description")}</DialogDescription>
        </DialogHeader>
        <div className="relative">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t("search")}
            aria-label={t("search")}
            className="pl-9"
          />
        </div>
        <ul className="grid content-start gap-2 overflow-y-auto pr-1" aria-label={t("list")}>
          {rows.length === 0 ? (
            <li className="rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground">
              {t("empty")}
            </li>
          ) : (
            rows.map(({ group, label, sub }) => (
              <li key={group.id}>
                <button
                  type="button"
                  onClick={() => onChoose(group.id)}
                  aria-current={group.id === selectedId ? "true" : undefined}
                  className={cn(
                    "flex w-full items-center gap-3 rounded-lg border p-3 text-left transition-colors hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none",
                    sub && "ml-6 w-[calc(100%-1.5rem)]",
                    group.id === selectedId && "border-primary bg-primary/5"
                  )}
                >
                  <span
                    className="grid size-8 shrink-0 place-items-center rounded-md bg-muted text-muted-foreground"
                    style={group.color ? { color: group.color } : undefined}
                  >
                    <Tag className="size-4" aria-hidden />
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{label}</span>
                    <span className="block text-xs text-muted-foreground">{describe(group)}</span>
                  </span>
                </button>
              </li>
            ))
          )}
        </ul>
        <DialogFooter className="flex-row items-center gap-2 border-t pt-4 sm:justify-between">
          <Button type="button" variant="outline" onClick={() => onChoose(null)}>
            {t("noGroup")}
          </Button>
          <Button asChild type="button" variant="ghost">
            <Link href={{ pathname: "/dashboard/warehouse/settings", query: { tab: "groups" } }}>
              <Plus className="mr-1.5 size-4" aria-hidden />
              {t("newGroup")}
            </Link>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
