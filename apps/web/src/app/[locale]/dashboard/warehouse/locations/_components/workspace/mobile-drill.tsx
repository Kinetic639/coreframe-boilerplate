"use client";

import { useMemo } from "react";
import { useTranslations } from "next-intl";
import { ChevronLeft, ChevronRight, Info } from "lucide-react";
import type { WarehouseLocation } from "@/lib/warehouse/location-tree";
import type { WarehouseLocationKind } from "@/lib/warehouse/location-kinds";
import { foldText, locationPath, type StockSummary } from "@/lib/warehouse/location-tree-view";
import { LocationIcon, locationLook } from "@/components/warehouse/locations/location-icon";
import { formatQuantity } from "./locations-columns";

/**
 * The tree on a phone: one level at a time. A location with others inside
 * opens its level; one without opens its card. The path above goes back up.
 */
export function MobileLocationsDrill({
  locations,
  receiving,
  childIndex,
  byId,
  kindsById,
  summaries,
  folder,
  query,
  onFolder,
  onOpen,
}: {
  locations: WarehouseLocation[];
  receiving: WarehouseLocation | null;
  childIndex: Map<string | null, WarehouseLocation[]>;
  byId: Map<string, WarehouseLocation>;
  kindsById: Map<string, WarehouseLocationKind>;
  summaries: Map<string, StockSummary>;
  folder: string | null;
  query: string;
  onFolder: (id: string | null) => void;
  onOpen: (id: string) => void;
}) {
  const t = useTranslations("warehouseLocations.workspace");
  const path = locationPath(byId, folder);
  const current = path[path.length - 1] ?? null;
  const q = foldText(query.trim());
  const items = useMemo(() => {
    if (q) {
      return locations.filter((l) => foldText(`${l.code ?? ""} ${l.name}`).includes(q));
    }
    return (childIndex.get(folder) ?? []).filter((l) => l.id !== receiving?.id);
  }, [childIndex, folder, locations, q, receiving]);

  const row = (location: WarehouseLocation, note?: string) => {
    const summary = summaries.get(location.id);
    const inside = childIndex.get(location.id)?.length ?? 0;
    const blocked = location.can_receive === false || location.can_pick === false;
    return (
      <li key={location.id}>
        <button
          type="button"
          onClick={() => (inside && !q ? onFolder(location.id) : onOpen(location.id))}
          className="flex w-full items-center gap-3 border-b px-3 py-2.5 text-left hover:bg-muted/30"
        >
          <LocationIcon {...locationLook(location, kindsById)} size={34} />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[13px] font-medium">{location.name}</span>
            <span className="flex items-center gap-2 text-[11px] text-muted-foreground">
              {location.code ? <span className="font-mono">{location.code}</span> : null}
              {note ? <span className="truncate">{note}</span> : null}
              {inside ? <span>· {t("inside", { count: inside })}</span> : null}
              {blocked ? <span className="text-destructive">· {t("blocked")}</span> : null}
            </span>
          </span>
          <span className="shrink-0 text-right">
            <span className="block text-[13px] tabular-nums">
              {summary?.totalSkus ?? 0} <small className="text-muted-foreground">SKU</small>
            </span>
            <span className="block text-[11px] tabular-nums text-muted-foreground">
              {formatQuantity(summary?.totalQuantity ?? 0)} {t("pcs")}
            </span>
          </span>
          <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        </button>
      </li>
    );
  };

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col md:hidden">
      {current ? (
        <div className="flex shrink-0 items-center gap-1 border-b px-1.5 py-1.5">
          <button
            type="button"
            onClick={() =>
              onFolder(current.parent_id && byId.has(current.parent_id) ? current.parent_id : null)
            }
            aria-label={t("up")}
            className="grid size-9 place-items-center rounded-md text-muted-foreground hover:bg-muted"
          >
            <ChevronLeft className="size-4" />
          </button>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[11px] text-muted-foreground">
              {[t("all"), ...path.slice(0, -1).map((l) => l.name)].join(" › ")}
            </span>
            <span className="block truncate text-sm font-semibold">{current.name}</span>
          </span>
          <button
            type="button"
            onClick={() => onOpen(current.id)}
            aria-label={t("details")}
            className="grid size-9 place-items-center rounded-md text-muted-foreground hover:bg-muted"
          >
            <Info className="size-4" />
          </button>
        </div>
      ) : null}
      <ul className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {!current && !q && receiving ? (
          <li>
            <button
              type="button"
              onClick={() => onOpen(receiving.id)}
              className="flex w-full items-center gap-3 border-b bg-primary/5 px-3 py-2.5 text-left"
            >
              <LocationIcon {...locationLook(receiving, kindsById)} size={34} />
              <span className="min-w-0 flex-1">
                <span className="block text-[13px] font-medium">{receiving.name}</span>
                <span className="block text-[11px] text-muted-foreground">
                  {t("receivingHint")}
                </span>
              </span>
              <span className="rounded bg-primary/10 px-1.5 py-0.5 text-[11px] text-primary">
                {summaries.get(receiving.id)?.directSkus ?? 0}
              </span>
              <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            </button>
          </li>
        ) : null}
        {items.length ? (
          <li className="px-3 pb-1 pt-3 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
            {q
              ? t("results", { count: items.length })
              : current
                ? t("insideHeading", { count: items.length })
                : t("topHeading", { count: items.length })}
          </li>
        ) : null}
        {items.map((location) =>
          row(
            location,
            q
              ? locationPath(byId, location.id)
                  .slice(0, -1)
                  .map((l) => l.name)
                  .join(" › ")
              : undefined
          )
        )}
        {!items.length ? (
          <li className="px-4 py-12 text-center text-sm text-muted-foreground">
            {q ? t("noMatch") : t("nothingInside")}
          </li>
        ) : null}
      </ul>
    </div>
  );
}
