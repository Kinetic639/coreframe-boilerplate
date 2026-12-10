"use client";

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import {
  FilterBar,
  type FilterBarProps,
  type FilterField,
} from "@/components/data-table/filter-bar";
import type { ColumnLayout, ColumnSet, ColumnWidths } from "@/components/data-table/columns";
import { TableNavigationProvider } from "@/components/data-table/table-navigation";
import { ListPane, ListSidePanel, type ListSort } from "@/components/data-table/list-pane";
import { useListKeys } from "@/components/data-table/use-list-keys";

/** What every warehouse document list keeps in its address. */
export interface DocumentListState {
  q: string;
  strona: number;
  wierszy: number;
  sort: string;
  direction: "asc" | "desc";
  selected: string | null;
}

export const DOCUMENT_PAGE_SIZES = [20, 50, 100] as const;

/**
 * One warehouse document list (ZW, reservations, blocks) in the shared data
 * table: the header with the count, the filters and search, the table (phone
 * cards, pagination, columns) and the document open in the side panel. All
 * documents are loaded; the address filters, sorts and pages them.
 */
export function DocumentList<Row, State extends DocumentListState>({
  page,
  all,
  state,
  href,
  parsers,
  fields,
  search,
  sorts,
  pinnedSort,
  rowKey,
  identity,
  value,
  badge,
  cardHidden,
  set,
  layout: savedLayout,
  widths,
  cookie,
  labels,
  title,
  headerAction,
  empty,
  panelTitle,
  panelActions,
  panel,
  testId,
}: {
  page: { rows: Row[]; totalCount: number; page: number };
  state: State;
  href: (patch: Partial<State>) => string;
  parsers: FilterBarProps["parsers"];
  /** Every document (the open one may be on another page). */
  all: Row[];
  fields: FilterField[];
  search: string;
  /** The columns the list sorts by, each with its sort key. */
  sorts: Record<string, string>;
  pinnedSort: string;
  rowKey: (row: Row) => string;
  identity: (row: Row) => ReactNode;
  value: (row: Row, columnId: string) => ReactNode;
  badge?: (row: Row) => ReactNode;
  cardHidden?: readonly string[];
  set: ColumnSet<string>;
  layout: ColumnLayout;
  widths: ColumnWidths;
  cookie: string;
  labels: Record<string, string>;
  title: string;
  headerAction?: ReactNode;
  empty: string;
  /** The open document: its title, actions and body (null: not in the list). */
  panelTitle: (row: Row | null) => string;
  panelActions?: (row: Row) => ReactNode;
  panel: (row: Row) => ReactNode;
  testId: string;
}) {
  const [layout, setLayout] = useState(savedLayout);
  const navigate = useCallback((to: string) => {
    window.history.pushState(null, "", to);
  }, []);
  const preview = useCallback(
    (selected: string | null) => navigate(href({ selected } as Partial<State>)),
    [navigate, href]
  );
  const keys = useMemo(() => page.rows.map(rowKey), [page.rows, rowKey]);
  useListKeys(keys, state.selected, preview);
  useEffect(() => {
    if (state.strona !== page.page) {
      window.history.replaceState(null, "", href({ strona: page.page } as Partial<State>));
    }
  }, [href, page.page, state.strona]);

  const sortOf = (field: string): ListSort => ({
    href: href({
      sort: field,
      direction: state.sort === field && state.direction === "asc" ? "desc" : "asc",
      strona: 1,
      selected: null,
    } as Partial<State>),
    direction: state.sort === field ? state.direction : null,
  });
  const selected = state.selected
    ? (all.find((row) => rowKey(row) === state.selected) ?? null)
    : null;

  return (
    <TableNavigationProvider navigate={navigate}>
      <section
        className="dt-list-view flex min-w-0 flex-col overflow-hidden rounded-lg border bg-background"
        data-testid={testId}
      >
        <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b px-3 py-2.5 md:px-4">
          <div className="flex items-baseline gap-2">
            <h1 className="text-lg font-semibold tracking-tight">{title}</h1>
            <span className="text-xs tabular-nums text-muted-foreground">{page.totalCount}</span>
          </div>
          {headerAction}
        </header>
        <div className="dt-list-filter-row">
          <FilterBar
            parsers={parsers}
            fields={fields}
            resetOnChange={["strona", "selected"]}
            shallow
            search={{ label: search, placeholder: search }}
          />
        </div>
        <div className="flex min-h-0 min-w-0 flex-1">
          <ListPane
            rows={page.rows}
            totalCount={page.totalCount}
            page={page.page}
            size={state.wierszy}
            sizes={DOCUMENT_PAGE_SIZES}
            selected={state.selected}
            rowKey={rowKey}
            rowHref={(row) =>
              href({
                selected: state.selected === rowKey(row) ? null : rowKey(row),
              } as Partial<State>)
            }
            pageHref={(strona) => href({ strona, selected: null } as Partial<State>)}
            sizeHref={(wierszy) => href({ wierszy, strona: 1, selected: null } as Partial<State>)}
            set={set}
            layout={layout}
            widths={widths}
            cookie={cookie}
            onLayoutChange={setLayout}
            sortOf={(id) => (sorts[id] ? sortOf(sorts[id]) : undefined)}
            pinnedSort={sortOf(pinnedSort)}
            identity={identity}
            value={value}
            badge={badge}
            cardHidden={cardHidden}
            labels={labels}
            empty={empty}
            onPreview={preview}
          />
          {state.selected ? (
            <ListSidePanel
              titleId={`${testId}-panel-title`}
              title={panelTitle(selected)}
              backLabel={title}
              closeLabel={labels.close}
              onClose={() => preview(null)}
              actions={selected && panelActions ? panelActions(selected) : null}
            >
              {selected ? (
                panel(selected)
              ) : (
                <p className="p-8 text-center text-sm text-muted-foreground">{labels.notFound}</p>
              )}
            </ListSidePanel>
          ) : null}
        </div>
      </section>
    </TableNavigationProvider>
  );
}
