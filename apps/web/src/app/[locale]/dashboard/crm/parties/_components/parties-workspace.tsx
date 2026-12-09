"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { useQueryStates } from "nuqs";
import { Maximize2, Plus, X } from "lucide-react";
import { Link } from "@/i18n/navigation";
import { toUnsafeI18nHref } from "@/lib/i18n/unsafe-href";
import { Button } from "@/components/ui/button";
import { FilterBar, type FilterField } from "@/components/data-table/filter-bar";
import type { ColumnLayout, ColumnSet, ColumnWidths } from "@/components/data-table/columns";
import { TableNavigationProvider } from "@/components/data-table/table-navigation";
import type { CrmPartyListRow } from "@/server/services/crm-parties.service";
import type { CrmFormOptions } from "../../_components/crm-ui";
import { PartiesTable } from "./parties-table";
import { PartiesBulkActions } from "./parties-bulk-actions";
import { PartyCard, type PartyCardPermissions } from "./party-card";
import { partyDetailQuery, partyKeys, partyListQuery, type PartyList } from "./parties-query";
import {
  partyHref,
  partyParsers,
  PARTY_ROLES,
  PARTY_STATUSES,
  PARTY_VAT_FILTERS,
  type PartyCardTab,
} from "./parties-state";

/** How long the pointer rests on a row before its card is fetched. */
const HOVER_INTENT_MS = 150;

const EMPTY_LIST: PartyList = { rows: [], totalCount: 0, page: 1, pageSize: 50 };

/**
 * The counterparties section: the title bar, the filters, and the list with
 * the card beside it. The address is the one state: every change only pushes
 * a new address, and the list answers from its cache (the server put the
 * first page, and the open card, there) or fetches just its rows.
 */
export function PartiesWorkspace({
  orgId,
  path,
  set,
  layout: savedLayout,
  widths,
  cookie,
  labels,
  options,
  canCreate,
  can,
}: {
  orgId: string;
  path: string;
  set: ColumnSet<string>;
  layout: ColumnLayout;
  widths: ColumnWidths;
  cookie: string;
  labels: Record<string, string>;
  options: CrmFormOptions;
  canCreate: boolean;
  can: PartyCardPermissions;
}) {
  const queryClient = useQueryClient();
  const [state] = useQueryStates(partyParsers);
  const list = useQuery({ ...partyListQuery(orgId, state), placeholderData: keepPreviousData });
  const data = list.data ?? EMPTY_LIST;
  const [layout, setLayout] = useState(savedLayout);
  const managers = useMemo(
    () =>
      Object.fromEntries(options.members.map((member) => [member.user_id, member.display_name])),
    [options.members]
  );

  /** Same page, new address: Next keeps useSearchParams in step with it. */
  const navigate = useCallback((href: string) => {
    window.history.pushState(null, "", href);
  }, []);
  const preview = useCallback(
    (selected: string | null) => navigate(partyHref(path, state, { selected, karta: "przeglad" })),
    [navigate, path, state]
  );
  const openTab = useCallback(
    (karta: PartyCardTab) =>
      window.history.replaceState(null, "", partyHref(path, state, { karta })),
    [path, state]
  );
  const refresh = useCallback(
    () => void queryClient.invalidateQueries({ queryKey: [...partyKeys.all(orgId), "list"] }),
    [queryClient, orgId]
  );

  // A page past the end (a filter narrowed): go to the last one.
  useEffect(() => {
    if (list.isPlaceholderData || !list.data) return;
    const last = Math.max(1, Math.ceil(list.data.totalCount / state.wierszy));
    if (state.strona > last) {
      window.history.replaceState(null, "", partyHref(path, state, { strona: last }));
    }
  }, [list.data, list.isPlaceholderData, path, state]);

  // The next page is a click away: fetch it once this one is shown.
  useEffect(() => {
    if (list.isPlaceholderData || !list.data) return;
    if (state.strona * state.wierszy >= list.data.totalCount) return;
    void queryClient.prefetchQuery(partyListQuery(orgId, { ...state, strona: state.strona + 1 }));
  }, [list.data, list.isPlaceholderData, queryClient, orgId, state]);

  // A counterparty's card, fetched when the pointer rests on its row.
  const hover = useRef<ReturnType<typeof setTimeout> | null>(null);
  const prefetchPreview = useCallback(
    (id: string | null) => {
      if (hover.current) clearTimeout(hover.current);
      hover.current = null;
      if (!id) return;
      hover.current = setTimeout(() => {
        void queryClient.prefetchQuery(partyDetailQuery(orgId, id));
      }, HOVER_INTENT_MS);
    },
    [queryClient, orgId]
  );
  useEffect(() => () => void (hover.current && clearTimeout(hover.current)), []);

  // ↓ / ↑ open the next / previous counterparty, Esc closes the panel.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
      const target = event.target as HTMLElement | null;
      if (
        target?.closest(
          "input, textarea, select, [contenteditable='true'], [role='menu'], [role='dialog'], [role='listbox']"
        )
      ) {
        return;
      }
      if (event.key === "Escape" && state.selected) {
        event.preventDefault();
        preview(null);
        return;
      }
      if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
      if (!data.rows.length) return;
      const at = data.rows.findIndex((row) => row.id === state.selected);
      if (at < 0 && event.key === "ArrowUp") return;
      const next =
        at < 0
          ? 0
          : Math.min(data.rows.length - 1, Math.max(0, at + (event.key === "ArrowDown" ? 1 : -1)));
      if (next === at) return;
      event.preventDefault();
      preview(data.rows[next].id);
      requestAnimationFrame(() =>
        document
          .querySelector(`[data-row-id="${CSS.escape(data.rows[next].id)}"]`)
          ?.scrollIntoView({ block: "nearest" })
      );
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [data.rows, preview, state.selected]);

  const fields: FilterField[] = [
    {
      kind: "list",
      id: "rola",
      label: labels.column_roles,
      options: PARTY_ROLES.map((value) => ({ value, label: labels[`role_${value}`] })),
    },
    {
      kind: "list",
      id: "vat",
      label: labels.column_vat,
      options: PARTY_VAT_FILTERS.map((value) => ({ value, label: labels[`vat_${value}`] })),
    },
    ...(options.tags.length
      ? [
          {
            kind: "list" as const,
            id: "tag",
            label: labels.column_tags,
            options: options.tags.map((value) => ({ value, label: value })),
          },
        ]
      : []),
    ...(options.members.length
      ? [
          {
            kind: "list" as const,
            id: "opiekun",
            label: labels.column_manager,
            options: options.members.map((member) => ({
              value: member.user_id,
              label: member.display_name,
            })),
          },
        ]
      : []),
    {
      kind: "list",
      id: "status",
      label: labels.column_status,
      options: PARTY_STATUSES.map((value) => ({ value, label: labels[`status_${value}`] })),
    },
  ];
  // The filter ids that are not columns sit where their column is.
  const filterOf: Record<string, string> = { roles: "rola", tags: "tag", manager: "opiekun" };
  const order = ["party", ...layout.map((column) => column.id)].map((id) => filterOf[id] ?? id);

  const selectedRow = useMemo<CrmPartyListRow | null>(
    () => data.rows.find((row) => row.id === state.selected) ?? null,
    [data.rows, state.selected]
  );

  return (
    <TableNavigationProvider navigate={navigate}>
      <section className="dt-list-view flex min-w-0 flex-col overflow-hidden rounded-lg border bg-background">
        <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b px-3 py-2.5 md:px-4">
          <div className="flex items-baseline gap-2">
            <h1 className="text-lg font-semibold tracking-tight">{labels.title}</h1>
            <span className="text-xs tabular-nums text-muted-foreground">{data.totalCount}</span>
          </div>
          {canCreate ? (
            <Button size="sm" asChild>
              <Link href={toUnsafeI18nHref("/dashboard/crm/parties/new")}>
                <Plus className="mr-1.5 size-3.5" />
                {labels.newParty}
              </Link>
            </Button>
          ) : null}
        </header>
        <div className="dt-list-filter-row">
          <FilterBar
            parsers={partyParsers}
            fields={fields}
            resetOnChange={["strona", "selected"]}
            shallow
            pending={list.isFetching}
            order={order}
            search={{ label: labels.search, placeholder: labels.search }}
          />
        </div>
        {state.centrala ? (
          <div className="flex items-center gap-2 border-b bg-muted/30 px-3 py-1.5 text-xs md:px-4">
            <span className="min-w-0 truncate">
              {labels.branchesOf}{" "}
              <span className="font-medium">
                {data.rows.find((row) => row.id === state.centrala)?.display_name ?? "…"}
              </span>
            </span>
            <button
              type="button"
              className="inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
              onClick={() => navigate(partyHref(path, state, { centrala: null, strona: 1 }))}
            >
              <X className="size-3" />
              {labels.clearFilter}
            </button>
          </div>
        ) : null}
        <div className="flex min-h-0 min-w-0 flex-1">
          <PartiesTable
            data={data}
            state={state}
            path={path}
            set={set}
            layout={layout}
            onLayoutChange={setLayout}
            widths={widths}
            cookie={cookie}
            labels={labels}
            managers={managers}
            loading={list.isPending}
            refreshing={list.isFetching && !list.isPending}
            error={list.isError ? list.error.message : null}
            onRetry={() => void list.refetch()}
            onPreview={preview}
            onPrefetch={prefetchPreview}
            bulkActions={(rows, clear) => (
              <PartiesBulkActions
                orgId={orgId}
                rows={rows}
                options={options}
                can={can}
                labels={labels}
                onDone={() => {
                  clear();
                  void queryClient.invalidateQueries({ queryKey: partyKeys.all(orgId) });
                }}
              />
            )}
          />
          {state.selected ? (
            <aside
              aria-labelledby="crm-party-panel-title"
              className="dt-list-panel fixed inset-y-0 right-0 z-[var(--z-modal)] flex w-full max-w-3xl flex-col overflow-hidden border-l bg-background shadow-2xl xl:static xl:z-auto xl:min-w-0 xl:flex-1 xl:max-w-none xl:shadow-none"
            >
              <header className="flex h-12 shrink-0 items-center gap-2 border-b bg-muted/40 px-3">
                <button
                  type="button"
                  onClick={() => preview(null)}
                  className="inline-flex items-center gap-2 rounded-md px-2 py-1.5 text-sm text-muted-foreground hover:bg-muted hover:text-foreground"
                  aria-label={labels.close}
                >
                  <X className="size-4" />
                  <span className="hidden sm:inline">{labels.title}</span>
                </button>
                <span className="text-muted-foreground/50">/</span>
                <span id="crm-party-panel-title" className="min-w-0 flex-1 truncate text-sm">
                  {selectedRow?.display_name ?? labels.loading}
                </span>
                <span className="hidden text-[11px] text-muted-foreground lg:inline">
                  {labels.keysHint}
                </span>
                <Link
                  href={toUnsafeI18nHref(`/dashboard/crm/parties/${state.selected}`)}
                  className="inline-flex items-center gap-1 rounded-md px-2 py-1.5 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
                  title={labels.openFull}
                >
                  <Maximize2 className="size-3.5" />
                  <span className="hidden md:inline">{labels.openFull}</span>
                </Link>
              </header>
              <PartyCard
                key={state.selected}
                orgId={orgId}
                id={state.selected}
                row={selectedRow}
                options={options}
                can={can}
                tab={state.karta}
                onTab={openTab}
                onChanged={refresh}
              />
            </aside>
          ) : null}
        </div>
      </section>
    </TableNavigationProvider>
  );
}
