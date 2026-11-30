"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { toast } from "react-toastify";
import { setProductGroupAction } from "@/app/actions/warehouse/inventory";
import type { InventoryProductGroupRow } from "@/lib/warehouse/inventory-types";

const selectClass =
  "h-8 w-full max-w-[16rem] rounded-md border border-input bg-background px-2 pr-8 text-sm text-foreground shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50";

/** Shows a product's group; with product management it changes it in place. */
export function ProductGroupPicker({
  productId,
  groupId,
  groups,
  canManage,
}: {
  productId: string;
  groupId: string | null;
  groups: InventoryProductGroupRow[];
  canManage: boolean;
}) {
  const t = useTranslations("warehouseInventory.productGroups");
  const [value, setValue] = useState(groupId ?? "");
  const [isPending, startTransition] = useTransition();

  const mainGroups = groups.filter((group) => !group.parent_id);
  const label = (id: string) => {
    const group = groups.find((item) => item.id === id);
    if (!group) return t("noGroup");
    const parent = group.parent_id ? groups.find((item) => item.id === group.parent_id) : null;
    return parent ? `${parent.name} / ${group.name}` : group.name;
  };

  if (!canManage) return <span>{value ? label(value) : t("noGroup")}</span>;

  return (
    <select
      aria-label={t("productGroup")}
      className={selectClass}
      value={value}
      disabled={isPending}
      onChange={(event) => {
        const next = event.target.value;
        const previous = value;
        setValue(next);
        startTransition(async () => {
          const result = await setProductGroupAction({
            product_id: productId,
            group_id: next || null,
          });
          if (!result.success) {
            setValue(previous);
            toast.error("error" in result ? result.error : t("groupChangeFailed"));
            return;
          }
          toast.success(t("groupChanged"));
        });
      }}
    >
      <option value="">{t("noGroup")}</option>
      {mainGroups.map((group) => {
        const subgroups = groups.filter((item) => item.parent_id === group.id);
        return subgroups.length === 0 ? (
          <option key={group.id} value={group.id}>
            {group.name}
          </option>
        ) : (
          <optgroup key={group.id} label={group.name}>
            <option value={group.id}>{group.name}</option>
            {subgroups.map((sub) => (
              <option key={sub.id} value={sub.id}>
                {group.name} / {sub.name}
              </option>
            ))}
          </optgroup>
        );
      })}
    </select>
  );
}
