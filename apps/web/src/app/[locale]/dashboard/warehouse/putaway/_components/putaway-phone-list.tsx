"use client";

import { useEffect, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { ChevronRight, ScanLine, Search } from "lucide-react";
import { PageLink } from "@/components/data-table/page-link";
import { matchesSearch } from "@/components/data-table/local-list";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import type { ReceivingPendingItem } from "@/server/services/inventory-receiving.service";
import { formatQty, itemKey } from "./putaway-utils";
import {
  PUTAWAY_VIEWS,
  putawayMatching,
  rowProgress,
  shortNumber,
  type PutawayListState,
  type PutawayRow,
  type PutawayView,
} from "./putaway-rows";

type Entry = {
  key: string;
  title: string;
  /** "/3332/315": jednostka and magazyn after the number. */
  suffix: string;
  /** Where it already lies (orders) or where it goes (fixed places). */
  places: string[];
  count: ReactNode;
  /** A row opens beside the list; a single part opens its putaway. */
  href?: string;
  onOpen?: () => void;
};

const VIEW_OF: Record<PutawayRow["kind"], PutawayView> = {
  add: "zlecenia",
  new: "zlecenia",
  internal: "zlecenia",
  free: "wolne",
  fixed: "stale",
};

/**
 * The phone's start screen of the putaway: a search for anything in the
 * zone with the scan beside it, tabs for orders, free parts and fixed
 * places, and one short row per thing: Lp, number with jednostka/magazyn,
 * where it already lies, how much is left.
 */
export function PutawayPhoneList({
  rows,
  state,
  href,
  onSearch,
  onScan,
  onPart,
}: {
  rows: PutawayRow[];
  state: PutawayListState;
  href: (patch: Partial<PutawayListState>) => string;
  onSearch: (q: string) => void;
  /** Null: no scanning (no permission, nothing to put away). */
  onScan: (() => void) | null;
  /** Null: parts open their row instead of their putaway. */
  onPart: ((item: ReceivingPendingItem) => void) | null;
}) {
  const tl = useTranslations("modules.warehouse.putaway.list");
  const [q, setQ] = useState(state.q);
  useEffect(() => setQ(state.q), [state.q]);
  const searching = state.q.trim().length > 0;

  // The search spans every tab; filters of the desktop list do not apply here.
  const matching = putawayMatching(rows, {
    ...state,
    co: [],
    jednostka: [],
    dostawa: [],
    sort: "todo",
    direction: "asc",
  });
  const entriesOf = (row: PutawayRow): Entry[] => {
    if (row.kind === "free" || row.kind === "fixed") {
      return row.items
        .filter((i) => !searching || matchesSearch(state.q, i.sku, i.productName))
        .map((item) => ({
          key: `${row.id}:${itemKey(item)}`,
          title: item.sku ?? item.productName ?? "—",
          suffix: "",
          places:
            row.kind === "fixed"
              ? [item.defaultLocation?.code ?? item.defaultLocation?.name ?? ""].filter(Boolean)
              : [],
          count: <span className="font-semibold">{formatQty(item.quantity)}</span>,
          ...(onPart ? { onOpen: () => onPart(item) } : { href: href({ selected: row.id }) }),
        }));
    }
    const { left, total } = rowProgress(row);
    const unit = row.unitCode
      ? `/${row.unitCode}${row.warehouseCodes.length ? `/${row.warehouseCodes.join(",")}` : ""}`
      : "";
    return [
      {
        key: row.id,
        title: row.kind === "internal" ? (row.number ?? "ZW") : shortNumber(row.number),
        suffix: unit,
        places: [...new Set(row.places.map((p) => p.location.code ?? p.location.name ?? ""))]
          .filter(Boolean)
          .sort(),
        count: (
          <>
            <span className="font-semibold">{left}</span>
            <span className="text-muted-foreground ml-1 text-lg">/ {total}</span>
          </>
        ),
        href: href({ selected: row.id }),
      },
    ];
  };
  const count = (view: PutawayView) =>
    rows
      .filter((r) => VIEW_OF[r.kind] === view)
      .reduce((n, r) => n + (r.kind === "free" || r.kind === "fixed" ? r.items.length : 1), 0);
  const entries = matching
    .filter((row) => searching || VIEW_OF[row.kind] === state.widok)
    .flatMap(entriesOf);
  const tab = { zlecenia: "orders", wolne: "free", stale: "fixed" } as const;

  return (
    <div className="flex flex-col gap-2 sm:hidden" data-testid="putaway-phone">
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          onSearch(q);
        }}
      >
        <div className="relative flex-1">
          <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 h-5 w-5 -translate-y-1/2" />
          <Input
            type="search"
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              onSearch(e.target.value);
            }}
            placeholder={tl("phoneSearch")}
            className="h-12 pl-10 text-base"
            data-testid="putaway-phone-search"
          />
        </div>
        {onScan ? (
          <Button
            type="button"
            size="icon"
            className="h-12 w-12 shrink-0"
            aria-label={tl("scan")}
            onClick={onScan}
            data-testid="putaway-phone-scan"
          >
            <ScanLine className="h-6 w-6" />
          </Button>
        ) : null}
      </form>

      {!searching ? (
        <div className="-mx-4 grid grid-cols-3 border-b" role="tablist">
          {PUTAWAY_VIEWS.map((view) => (
            <PageLink
              key={view}
              href={href({ widok: view, selected: null })}
              role="tab"
              aria-selected={view === state.widok}
              className={cn(
                "-mb-px truncate border-b-2 px-2 py-2.5 text-center text-sm font-medium",
                view === state.widok
                  ? "border-primary text-foreground"
                  : "text-muted-foreground border-transparent"
              )}
              data-testid={`putaway-phone-tab-${view}`}
            >
              {tl(`tabs.${tab[view]}`)} <span className="tabular-nums">{count(view)}</span>
            </PageLink>
          ))}
        </div>
      ) : null}

      {entries.length === 0 ? (
        <p className="text-muted-foreground py-8 text-center text-sm">{tl("emptyFiltered")}</p>
      ) : (
        <div className="-mx-4 divide-y border-b">
          {entries.map((entry, i) => {
            const body = (
              <>
                <span className="bg-muted/30 text-primary flex w-11 shrink-0 items-center justify-center border-r text-sm font-medium tabular-nums">
                  {i + 1}
                </span>
                <span className="flex min-w-0 flex-1 items-center gap-3 py-2 pl-3">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate tabular-nums">
                      <span className="text-xl font-semibold">{entry.title}</span>
                      {entry.suffix ? (
                        <span className="text-muted-foreground text-sm">{entry.suffix}</span>
                      ) : null}
                    </span>
                    {entry.places.length ? (
                      <span
                        className="text-foreground mt-0.5 block truncate text-[15px] font-medium tabular-nums"
                        data-testid="putaway-phone-places"
                      >
                        {entry.places.join(", ")}
                      </span>
                    ) : (
                      <span className="text-muted-foreground mt-0.5 block text-sm">
                        {tl("none")}
                      </span>
                    )}
                  </span>
                  <span
                    className="inline-flex shrink-0 items-baseline text-2xl tabular-nums"
                    data-testid="putaway-phone-count"
                  >
                    {entry.count}
                  </span>
                </span>
                <span className="flex w-12 shrink-0 items-center justify-center">
                  <ChevronRight className="text-primary h-6 w-6" />
                </span>
              </>
            );
            const className = "active:bg-muted/50 flex min-h-[72px] w-full items-stretch text-left";
            return entry.href ? (
              <PageLink
                key={entry.key}
                href={entry.href}
                className={className}
                data-testid="putaway-phone-row"
              >
                {body}
              </PageLink>
            ) : (
              <button
                key={entry.key}
                type="button"
                onClick={entry.onOpen}
                className={className}
                data-testid="putaway-phone-row"
              >
                {body}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
