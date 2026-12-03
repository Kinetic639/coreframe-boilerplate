"use client";

import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { toast } from "react-toastify";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useWarehouseLocationsQuery } from "@/hooks/queries/warehouse";
import { saveProductHandlingAction } from "@/app/actions/warehouse/receiving";
import { useAppStoreV2 } from "@/lib/stores/v2/app-store";
import type { ProductHandlingMode } from "@/server/services/inventory-receiving.service";
import { Prop } from "./product-card-layout";
import { fetchProductHandling } from "./product-card-reads";

const NO_LOCATION = "__none__";

export const productHandlingKey = (productId: string) => ["product-handling", productId] as const;

/**
 * How this product is put away in the active branch, as two rows of the
 * card: "standard" (a repair-order part goes into the order's container) or
 * "bulk" (clips, consumables: to a fixed bin, still reserved for the order),
 * and its fixed location, own or from a location rule. "Zmień" opens the
 * two choices in place.
 */
export function ProductHandling({
  productId,
  canManage,
}: {
  productId: string;
  canManage: boolean;
}) {
  const t = useTranslations("warehouseInventory.detail.handling");
  const tc = useTranslations("warehouseInventory.card");
  const queryClient = useQueryClient();
  const organizationId = useAppStoreV2((state) => state.activeOrgId);
  const branchId = useAppStoreV2((state) => state.activeBranchId);
  const query = useQuery({
    queryKey: [...productHandlingKey(productId), branchId] as const,
    queryFn: ({ signal }) => fetchProductHandling(productId, { organizationId, branchId }, signal),
    staleTime: 60 * 1000,
    retry: false,
  });
  const [editing, setEditing] = useState(false);
  const data = query.data;

  if (query.isPending) {
    return (
      <dl>
        <Prop label={tc("handling")}>
          <span className="inline-block h-4 w-32 animate-pulse rounded bg-muted" />
        </Prop>
        <Prop label={tc("fixedLocation")}>
          <span className="inline-block h-4 w-24 animate-pulse rounded bg-muted" />
        </Prop>
      </dl>
    );
  }
  if (!data) return null;

  if (editing) {
    return (
      <HandlingEditor
        productId={productId}
        branchId={data.branchId}
        handlingMode={data.handlingMode}
        defaultLocationId={data.defaultLocationId}
        onDone={(saved) => {
          setEditing(false);
          if (saved)
            void queryClient.invalidateQueries({ queryKey: productHandlingKey(productId) });
        }}
      />
    );
  }

  const rule = data.rulePlacement;
  return (
    <dl>
      <Prop label={tc("handling")}>
        <span className="flex items-baseline justify-between gap-2">
          <span>{t(`mode.${data.handlingMode}`)}</span>
          {canManage ? (
            <button
              type="button"
              onClick={() => setEditing(true)}
              className="shrink-0 text-xs font-medium text-primary hover:underline"
              data-testid="product-handling-change"
            >
              {tc("change")}
            </button>
          ) : null}
        </span>
      </Prop>
      <Prop label={tc("fixedLocation")}>
        {data.defaultLocationId ? (
          <FixedLocation branchId={data.branchId} locationId={data.defaultLocationId} />
        ) : (
          (rule?.location ?? null)
        )}
        {rule ? (
          <span
            className="mt-0.5 block text-xs text-muted-foreground"
            data-testid="product-handling-rule"
          >
            {rule.via === "group" && rule.groupName
              ? t("rule.group", { location: rule.location, group: rule.groupName })
              : t("rule.product", { location: rule.location })}{" "}
            {data.defaultLocationId ? t("rule.overridden") : t("rule.used")}
          </span>
        ) : null}
      </Prop>
    </dl>
  );
}

function FixedLocation({ branchId, locationId }: { branchId: string; locationId: string }) {
  const locations = useWarehouseLocationsQuery(branchId);
  const location = (locations.data ?? []).find((item) => item.id === locationId);
  if (!location) return <span className="text-muted-foreground">…</span>;
  return <>{location.code ? `${location.code} · ${location.name}` : location.name}</>;
}

function HandlingEditor({
  productId,
  branchId,
  handlingMode,
  defaultLocationId,
  onDone,
}: {
  productId: string;
  branchId: string;
  handlingMode: ProductHandlingMode;
  defaultLocationId: string | null;
  onDone: (saved: boolean) => void;
}) {
  const t = useTranslations("warehouseInventory.detail.handling");
  const tc = useTranslations("warehouseInventory.card");
  const [mode, setMode] = useState<ProductHandlingMode>(handlingMode);
  const [locationId, setLocationId] = useState(defaultLocationId ?? NO_LOCATION);
  const [saving, setSaving] = useState(false);
  const locationsQuery = useWarehouseLocationsQuery(branchId);
  const locations = useMemo(
    () => (locationsQuery.data ?? []).filter((loc) => loc.can_store_inventory !== false),
    [locationsQuery.data]
  );
  const dirty =
    mode !== handlingMode || (locationId === NO_LOCATION ? null : locationId) !== defaultLocationId;

  async function save() {
    setSaving(true);
    try {
      const result = await saveProductHandlingAction({
        productId,
        handlingMode: mode,
        defaultLocationId: locationId === NO_LOCATION ? null : locationId,
      });
      if (!result.success) {
        toast.error(t("saveError"));
        return;
      }
      toast.success(t("saved"));
      onDone(true);
    } catch {
      toast.error(t("saveError"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="grid gap-3 rounded-md bg-muted/40 p-3" data-testid="product-handling-editor">
      <label className="grid gap-1.5 text-sm">
        <span className="text-muted-foreground">{tc("handling")}</span>
        <Select value={mode} onValueChange={(value) => setMode(value as ProductHandlingMode)}>
          <SelectTrigger data-testid="product-handling-mode" aria-label={tc("handling")}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="standard">{t("mode.standard")}</SelectItem>
            <SelectItem value="bulk">{t("mode.bulk")}</SelectItem>
          </SelectContent>
        </Select>
      </label>
      <label className="grid gap-1.5 text-sm">
        <span className="text-muted-foreground">{tc("fixedLocation")}</span>
        <Select value={locationId} onValueChange={setLocationId}>
          <SelectTrigger data-testid="product-handling-location" aria-label={tc("fixedLocation")}>
            <SelectValue placeholder={t("noLocation")} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={NO_LOCATION}>{t("noLocation")}</SelectItem>
            {locations.map((loc) => (
              <SelectItem key={loc.id} value={loc.id}>
                {loc.code ? `${loc.code} · ${loc.name}` : loc.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </label>
      <p className="text-xs text-muted-foreground">{t(`help.${mode}`)}</p>
      <div className="flex gap-2">
        <Button
          type="button"
          size="sm"
          onClick={save}
          disabled={!dirty || saving}
          data-testid="product-handling-save"
        >
          {saving ? t("saving") : t("save")}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={() => onDone(false)}>
          {tc("cancel")}
        </Button>
      </div>
    </div>
  );
}
