"use client";

import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useTranslations } from "next-intl";
import { Check, ChevronDown, ChevronRight, ListTree, Search } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { useIsMobile } from "@/components/hooks/use-mobile";
import type { WarehouseLocation } from "@/lib/warehouse/location-tree";
import type { WarehouseLocationKind } from "@/lib/warehouse/location-kinds";
import {
  initialExpanded,
  locationPath,
  visibleTreeRows,
  type TreeRow,
} from "@/lib/warehouse/location-tree-view";
import { cn } from "@/lib/utils";
import { LocationIcon, locationLook } from "./location-icon";

/** The id that stands for "no parent" (the top level) inside the list. */
const TOP = "__top__";

/**
 * Picks a location from the whole tree (as the list shows it), not from a flat
 * list of names: search by code or name, open and close branches, keyboard
 * (↑ ↓ to move, → ← to open and close, Enter to pick). A popover on a desk,
 * a sheet from the bottom on a phone.
 */
export function LocationTreePicker({
  id,
  locations,
  kinds,
  value,
  onChange,
  disabledIds,
  allowTop = false,
  invalid = false,
}: {
  id?: string;
  locations: WarehouseLocation[];
  kinds: WarehouseLocationKind[];
  /** The picked location, or null for the top level (with allowTop). */
  value: string | null;
  onChange: (id: string | null) => void;
  /** Locations that cannot be picked (the location itself and its children, when moving it). */
  disabledIds?: ReadonlySet<string>;
  allowTop?: boolean;
  invalid?: boolean;
}) {
  const t = useTranslations("warehouseLocations.picker");
  const mobile = useIsMobile();
  const [open, setOpen] = useState(false);
  const kindsById = useMemo(() => new Map(kinds.map((k) => [k.id, k])), [kinds]);
  const byId = useMemo(() => new Map(locations.map((l) => [l.id, l])), [locations]);
  const path = locationPath(byId, value);
  const picked = path[path.length - 1];

  const trigger = (
    <button
      id={id}
      type="button"
      aria-haspopup="dialog"
      aria-expanded={open}
      aria-invalid={invalid || undefined}
      onClick={() => mobile && setOpen(true)}
      className={cn(
        "flex min-h-[50px] w-full items-center gap-2.5 rounded-md border border-input bg-background px-2.5 py-1.5 text-left text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        open && "ring-2 ring-ring",
        invalid && "border-destructive"
      )}
    >
      {picked ? (
        <>
          <LocationIcon {...locationLook(picked, kindsById)} size={28} />
          <span className="min-w-0 flex-1">
            {path.length > 1 ? (
              <span className="block truncate text-[11px] leading-4 text-muted-foreground">
                {path
                  .slice(0, -1)
                  .map((step) => step.name)
                  .join(" › ")}
              </span>
            ) : null}
            <span className="block truncate font-medium leading-5">
              {picked.name}{" "}
              {picked.code ? (
                <span className="font-mono text-[11px] font-normal text-muted-foreground">
                  {picked.code}
                </span>
              ) : null}
            </span>
          </span>
        </>
      ) : (
        <>
          <LocationIcon icon="Layers" color="var(--muted-foreground)" size={28} />
          <span className="min-w-0 flex-1 text-muted-foreground">
            {allowTop ? t("top") : t("placeholder")}
          </span>
        </>
      )}
      <span className="shrink-0 text-xs text-muted-foreground">{t("change")}</span>
      {mobile ? (
        <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      ) : (
        <ChevronDown className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      )}
    </button>
  );

  const pick = (next: string | null) => {
    onChange(next);
    setOpen(false);
  };

  const body = (
    <PickerBody
      locations={locations}
      kindsById={kindsById}
      value={value}
      onPick={pick}
      disabledIds={disabledIds}
      allowTop={allowTop}
      mobile={mobile}
    />
  );

  if (mobile) {
    return (
      <>
        {trigger}
        <Sheet open={open} onOpenChange={setOpen}>
          <SheetContent side="bottom" className="flex h-[80dvh] flex-col gap-0 rounded-t-xl p-0">
            <SheetTitle className="px-4 pb-2 pt-4 text-base">{t("title")}</SheetTitle>
            {body}
          </SheetContent>
        </Sheet>
      </>
    );
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent
        align="start"
        className="flex w-[var(--radix-popover-trigger-width)] min-w-[420px] flex-col overflow-hidden p-0"
        style={{ maxHeight: "min(480px, var(--radix-popover-content-available-height))" }}
      >
        {body}
      </PopoverContent>
    </Popover>
  );
}

function PickerBody({
  locations,
  kindsById,
  value,
  onPick,
  disabledIds,
  allowTop,
  mobile,
}: {
  locations: WarehouseLocation[];
  kindsById: ReadonlyMap<string, WarehouseLocationKind>;
  value: string | null;
  onPick: (id: string | null) => void;
  disabledIds?: ReadonlySet<string>;
  allowTop: boolean;
  mobile: boolean;
}) {
  const t = useTranslations("warehouseLocations.picker");
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState(() => {
    const set = initialExpanded(locations, value);
    if (value) set.add(value);
    return set;
  });
  const rows = useMemo(
    () => visibleTreeRows(locations, expanded, query),
    [expanded, locations, query]
  );
  const items: (TreeRow | null)[] = useMemo(
    () => (allowTop && !query.trim() ? [null, ...rows] : rows),
    [allowTop, query, rows]
  );
  const keyOf = (row: TreeRow | null) => (row ? row.location.id : TOP);
  const usable = (row: TreeRow | null) => !row || (row.match && !disabledIds?.has(row.location.id));
  const [active, setActive] = useState<string>(value ?? (allowTop ? TOP : ""));
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!mobile) inputRef.current?.focus();
  }, [mobile]);
  useEffect(() => {
    listRef.current
      ?.querySelector(`[data-key="${CSS.escape(active)}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const toggle = (id: string, open?: boolean) =>
    setExpanded((current) => {
      const next = new Set(current);
      const willOpen = open ?? !next.has(id);
      if (willOpen) next.add(id);
      else next.delete(id);
      return next;
    });

  const onKeyDown = (event: KeyboardEvent) => {
    const at = items.findIndex((row) => keyOf(row) === active);
    const row = at >= 0 ? items[at] : undefined;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      const next = items[Math.min(items.length - 1, Math.max(0, at + step))];
      if (next !== undefined) setActive(keyOf(next));
    } else if (event.key === "ArrowRight" && row?.hasChildren) {
      event.preventDefault();
      toggle(row.location.id, true);
    } else if (event.key === "ArrowLeft" && row) {
      event.preventDefault();
      if (row.expanded) toggle(row.location.id, false);
      else if (row.location.parent_id) setActive(row.location.parent_id);
    } else if (event.key === "Enter" && row !== undefined && usable(row)) {
      event.preventDefault();
      onPick(row ? row.location.id : null);
    }
  };

  const rowHeight = mobile ? "h-10" : "h-[30px]";
  return (
    <div className="flex min-h-0 flex-1 flex-col" onKeyDown={onKeyDown}>
      <label className="flex h-10 shrink-0 items-center gap-2 border-b px-3">
        <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <input
          ref={inputRef}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t("search")}
          aria-label={t("search")}
          className="h-full min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
        />
      </label>
      <div
        ref={listRef}
        role="tree"
        aria-label={t("title")}
        className="min-h-0 flex-1 overflow-y-auto p-1.5"
      >
        {items.map((row) => {
          const key = keyOf(row);
          const isValue = row ? row.location.id === value : value === null;
          const disabled = !usable(row);
          if (!row) {
            return (
              <div
                key={key}
                data-key={key}
                role="treeitem"
                aria-selected={isValue}
                onClick={() => onPick(null)}
                onMouseEnter={() => setActive(key)}
                className={cn(
                  "flex cursor-pointer items-center gap-2 rounded px-2 text-sm text-muted-foreground",
                  rowHeight,
                  active === key && "bg-muted",
                  isValue && "bg-primary/10 text-foreground shadow-[inset_2px_0_0_var(--primary)]"
                )}
              >
                <span className="w-4" />
                <ListTree className="size-4" aria-hidden="true" />
                <span className="flex-1">{t("top")}</span>
                {isValue ? <Check className="size-4 text-primary" aria-hidden="true" /> : null}
              </div>
            );
          }
          const { location } = row;
          return (
            <div
              key={key}
              data-key={key}
              role="treeitem"
              aria-level={row.depth + 1}
              aria-expanded={row.hasChildren ? row.expanded : undefined}
              aria-selected={isValue}
              aria-disabled={disabled || undefined}
              onClick={() => !disabled && onPick(location.id)}
              onMouseEnter={() => setActive(key)}
              className={cn(
                "flex items-center gap-2 rounded pr-2 text-[13px]",
                rowHeight,
                disabled ? "cursor-default" : "cursor-pointer",
                active === key && "bg-muted",
                isValue && "bg-primary/10 shadow-[inset_2px_0_0_var(--primary)]"
              )}
              style={{ paddingLeft: 8 + row.depth * (mobile ? 16 : 18) }}
            >
              <button
                type="button"
                tabIndex={-1}
                aria-label={row.expanded ? t("collapse") : t("expand")}
                onClick={(event) => {
                  event.stopPropagation();
                  if (row.hasChildren) toggle(location.id);
                }}
                className={cn(
                  "grid size-4 shrink-0 place-items-center text-muted-foreground",
                  mobile && "size-6",
                  !row.hasChildren && "invisible"
                )}
              >
                {row.expanded ? (
                  <ChevronDown className="size-3.5" />
                ) : (
                  <ChevronRight className="size-3.5" />
                )}
              </button>
              <LocationIcon {...locationLook(location, kindsById)} size={mobile ? 24 : 22} />
              <span
                className={cn(
                  "min-w-0 truncate",
                  disabled && "text-muted-foreground opacity-60",
                  isValue && "font-medium"
                )}
              >
                {location.name}
              </span>
              {location.code ? (
                <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
                  {location.code}
                </span>
              ) : null}
              <span className="ml-auto shrink-0 pl-2">
                {isValue ? <Check className="size-4 text-primary" aria-hidden="true" /> : null}
              </span>
            </div>
          );
        })}
        {!items.length ? (
          <p className="px-3 py-6 text-center text-sm text-muted-foreground">{t("empty")}</p>
        ) : null}
      </div>
      {!mobile ? (
        <div className="flex shrink-0 items-center gap-2 border-t px-3 py-2 text-[11px] text-muted-foreground">
          {t("keys")}
        </div>
      ) : null}
    </div>
  );
}
