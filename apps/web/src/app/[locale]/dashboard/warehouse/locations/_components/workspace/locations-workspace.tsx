"use client";

import { useCallback, useEffect, useMemo, useState, type MouseEvent } from "react";
import { useLocale, useTranslations } from "next-intl";
import { parseAsArrayOf, parseAsString, parseAsStringLiteral, useQueryStates } from "nuqs";
import { toast } from "react-toastify";
import { ChevronDown, ChevronRight, List, ListTree, Plus, Printer } from "lucide-react";
import { getPathname, Link, useRouter } from "@/i18n/navigation";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { ListPane } from "@/components/data-table/list-pane";
import { FilterBar, type FilterField } from "@/components/data-table/filter-bar";
import { TableNavigationProvider } from "@/components/data-table/table-navigation";
import { RowActionButton, RowActionLink, RowActions } from "@/components/data-table/row-actions";
import type { ColumnLayout, ColumnSet, ColumnWidths } from "@/components/data-table/columns";
import { formatQuantity, hrefFor, newHref } from "./locations-columns";
import { changeBranch } from "@/app/actions/shared/changeBranch";
import { useAppStoreV2 } from "@/lib/stores/v2/app-store";
import type { WarehouseLocation } from "@/lib/warehouse/location-tree";
import type { WarehouseLocationKind } from "@/lib/warehouse/location-kinds";
import {
  childrenIndex,
  foldText,
  initialExpanded,
  locationPath,
  stockSummaries,
  visibleTreeRows,
  type TreeRow,
} from "@/lib/warehouse/location-tree-view";
import { LocationIcon, locationLook } from "@/components/warehouse/locations/location-icon";
import { cn } from "@/lib/utils";
import type { AmbraLocationInventorySnapshot } from "../../_ambra/types";
import { PrintLocationLabelsDialog } from "../print-location-labels-dialog";
import { LocationPanel, type QrAssignmentInfo } from "./location-panel";
import { MobileLocationsDrill } from "./mobile-drill";

const BEHAVIOURS = ["standard", "fixed", "receiving"] as const;
const STATUSES = ["active", "empty", "blocked"] as const;
type LocationStatus = (typeof STATUSES)[number];

/** Indent per tree level, in px. */
const TREE_INDENT = 12;

const parsers = {
  selected: parseAsString,
  view: parseAsStringLiteral(["tree", "list"] as const).withDefault("tree"),
  q: parseAsString.withDefault(""),
  w: parseAsString,
  // Filters, named after their columns so they follow the columns' order.
  kind: parseAsArrayOf(parseAsString).withDefault([]),
  behaviour: parseAsArrayOf(parseAsStringLiteral(BEHAVIOURS)).withDefault([]),
  status: parseAsArrayOf(parseAsStringLiteral(STATUSES)).withDefault([]),
};

/** A location without a kind, in the kind filter. */
const NO_KIND = "brak";

type Row = {
  location: WarehouseLocation;
  depth: number;
  hasChildren: boolean;
  expanded: boolean;
  match: boolean;
  /** List view: the names above it. */
  path: string;
};

export function LocationsWorkspace({
  path: pagePath,
  locations,
  kinds,
  groups,
  snapshot,
  qrAssignments,
  canManage,
  set,
  layout: savedLayout,
  widths,
  cookie,
}: {
  path: string;
  locations: WarehouseLocation[];
  kinds: WarehouseLocationKind[];
  groups: { id: string; name: string; parent_id: string | null }[];
  snapshot: AmbraLocationInventorySnapshot;
  qrAssignments: Record<string, QrAssignmentInfo> | null;
  canManage: boolean;
  set: ColumnSet<string>;
  layout: ColumnLayout;
  widths: ColumnWidths;
  cookie: string;
}) {
  const t = useTranslations("warehouseLocations.workspace");
  const locale = useLocale();
  const router = useRouter();
  const [state, setState] = useQueryStates(parsers, { history: "push", shallow: true });
  const [layout, setLayout] = useState(savedLayout);
  const [printIds, setPrintIds] = useState<string[] | null>(null);

  // A QR code of another branch's location: switch only after a yes.
  const [crossBranch, setCrossBranch] = useState<{ branch: string; location: string } | null>(
    () => {
      if (typeof window === "undefined") return null;
      const params = new URL(window.location.href).searchParams;
      const branch = params.get("crossBranch");
      const location = params.get("selected");
      return branch && location ? { branch, location } : null;
    }
  );
  const [switching, setSwitching] = useState(false);

  const byId = useMemo(() => new Map(locations.map((l) => [l.id, l])), [locations]);
  const kindsById = useMemo(() => new Map(kinds.map((k) => [k.id, k])), [kinds]);
  const children = useMemo(() => childrenIndex(locations), [locations]);
  const summaries = useMemo(
    () => stockSummaries(locations, snapshot.balances),
    [locations, snapshot.balances]
  );
  const receiving = useMemo(() => locations.find((l) => l.purpose === "receiving"), [locations]);
  const treeLocations = useMemo(
    () => locations.filter((l) => l.id !== receiving?.id),
    [locations, receiving]
  );

  const selected = crossBranch
    ? null
    : state.selected && byId.has(state.selected)
      ? state.selected
      : null;
  const [expanded, setExpanded] = useState(() => initialExpanded(treeLocations, selected));
  // Opening a location (a QR scan, the narrow list) opens the branches above it.
  useEffect(() => {
    if (!selected) return;
    const above = locationPath(byId, selected).slice(0, -1);
    if (above.every((l) => expanded.has(l.id))) return;
    setExpanded((current) => new Set([...current, ...above.map((l) => l.id)]));
  }, [byId, expanded, selected]);

  const toggle = useCallback((id: string) => {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const statusOf = useCallback(
    (location: WarehouseLocation): LocationStatus =>
      location.can_receive === false || location.can_pick === false
        ? "blocked"
        : summaries.get(location.id)?.totalQuantity
          ? "active"
          : "empty",
    [summaries]
  );
  const filtering = state.kind.length + state.behaviour.length + state.status.length > 0;
  // A location passes when it matches every filter that is set.
  const passes = useMemo(() => {
    if (!filtering) return undefined;
    const kindSet = new Set(state.kind);
    const behaviourSet = new Set<string>(state.behaviour);
    const statusSet = new Set<string>(state.status);
    return (location: WarehouseLocation) =>
      (!kindSet.size || kindSet.has(location.kind_id ?? NO_KIND)) &&
      (!behaviourSet.size || behaviourSet.has(location.purpose ?? "standard")) &&
      (!statusSet.size || statusSet.has(statusOf(location)));
  }, [filtering, state.behaviour, state.kind, state.status, statusOf]);

  const rows: Row[] = useMemo(() => {
    if (state.view === "list") {
      const q = foldText(state.q.trim());
      return [...locations]
        .map((location) => ({
          location,
          path: locationPath(byId, location.id)
            .slice(0, -1)
            .map((l) => l.name)
            .join(" › "),
        }))
        .filter(
          ({ location, path }) =>
            (!q || foldText(`${location.code ?? ""} ${location.name} ${path}`).includes(q)) &&
            (!passes || passes(location))
        )
        .sort((a, b) =>
          (a.location.code ?? a.location.name).localeCompare(
            b.location.code ?? b.location.name,
            "pl",
            { numeric: true }
          )
        )
        .map(({ location, path }) => ({
          location,
          path,
          depth: 0,
          hasChildren: false,
          expanded: false,
          match: true,
        }));
    }
    const tree = visibleTreeRows(treeLocations, expanded, state.q, passes).map((row: TreeRow) => ({
      ...row,
      path: "",
    }));
    const q = foldText(state.q.trim());
    const showReceiving =
      receiving &&
      (!q || foldText(`${receiving.code ?? ""} ${receiving.name}`).includes(q)) &&
      (!passes || passes(receiving));
    return receiving && showReceiving
      ? [
          {
            location: receiving,
            depth: 0,
            hasChildren: false,
            expanded: false,
            match: true,
            path: "",
          },
          ...tree,
        ]
      : tree;
  }, [byId, expanded, locations, passes, receiving, state.q, state.view, treeLocations]);

  const navigate = useCallback((href: string) => window.history.pushState(null, "", href), []);
  const hrefWith = useCallback(
    (patch: Partial<Record<keyof typeof parsers, string | null>>) => {
      const query = new URLSearchParams(
        typeof window === "undefined" ? "" : window.location.search
      );
      for (const [key, value] of Object.entries(patch)) {
        if (value === null || value === "" || value === undefined) query.delete(key);
        else query.set(key, value);
      }
      const text = query.toString();
      return text ? `${pagePath}?${text}` : pagePath;
    },
    [pagePath]
  );
  const open = useCallback((id: string | null) => void setState({ selected: id }), [setState]);

  // ↓ ↑ open the next and previous row, → ← open and close a branch, Esc closes.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
      const target = event.target as HTMLElement | null;
      if (
        target?.closest(
          "input, textarea, select, [contenteditable='true'], [role='menu'], [role='dialog'], [role='listbox'], [role='tree']"
        )
      )
        return;
      const at = rows.findIndex((row) => row.location.id === selected);
      if (event.key === "Escape" && selected) {
        event.preventDefault();
        open(null);
      } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        if (!rows.length) return;
        event.preventDefault();
        const next =
          at < 0
            ? 0
            : Math.min(rows.length - 1, Math.max(0, at + (event.key === "ArrowDown" ? 1 : -1)));
        const id = rows[next].location.id;
        open(id);
        requestAnimationFrame(() =>
          document
            .querySelector(`[data-row-id="${CSS.escape(id)}"]`)
            ?.scrollIntoView({ block: "nearest" })
        );
      } else if ((event.key === "ArrowRight" || event.key === "ArrowLeft") && at >= 0) {
        const row = rows[at];
        if (!row.hasChildren) return;
        const wantOpen = event.key === "ArrowRight";
        if (wantOpen !== row.expanded) {
          event.preventDefault();
          toggle(row.location.id);
        }
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, rows, selected, toggle]);

  const look = (location: WarehouseLocation) => locationLook(location, kindsById);
  const kindName = (location: WarehouseLocation) =>
    location.purpose === "receiving"
      ? t("receiving")
      : location.kind_id
        ? (kindsById.get(location.kind_id)?.name ?? "—")
        : "—";

  const identity = (row: Row) => {
    const { location } = row;
    const isReceiving = location.purpose === "receiving";
    const waiting = isReceiving ? (summaries.get(location.id)?.directSkus ?? 0) : 0;
    const onToggle = (event: MouseEvent) => {
      event.preventDefault();
      event.stopPropagation();
      toggle(location.id);
    };
    return (
      <span
        className="flex w-full min-w-0 items-center gap-2"
        // A small step per level keeps deep trees readable in a narrow column.
        style={{ paddingLeft: state.view === "tree" ? row.depth * TREE_INDENT : 0 }}
      >
        {state.view === "tree" ? (
          <span
            role="button"
            tabIndex={-1}
            aria-label={row.expanded ? t("collapse") : t("expand")}
            aria-hidden={!row.hasChildren}
            onClick={row.hasChildren ? onToggle : undefined}
            className={cn(
              "grid size-4 shrink-0 place-items-center rounded text-muted-foreground hover:bg-muted hover:text-foreground",
              !row.hasChildren && "invisible"
            )}
          >
            {row.expanded ? (
              <ChevronDown className="size-3.5" />
            ) : (
              <ChevronRight className="size-3.5" />
            )}
          </span>
        ) : null}
        <LocationIcon {...look(location)} size={22} />
        <span className="min-w-0 flex-1">
          {/* The path above the name only in the narrow list beside an open location. */}
          {row.path && selected ? (
            <span className="block truncate text-[11px] leading-4 text-muted-foreground">
              {row.path}
            </span>
          ) : null}
          <span
            className={cn(
              "block truncate text-[13px] font-medium",
              !row.match && "font-normal text-muted-foreground"
            )}
          >
            {location.name}
          </span>
        </span>
        {isReceiving && waiting > 0 ? (
          <span className="shrink-0 rounded bg-primary/10 px-1.5 py-0.5 text-[11px] font-normal text-primary">
            {t("waiting", { count: waiting })}
          </span>
        ) : null}
        {/* Codes line up on the right edge of the column, one under another. */}
        {location.code ? (
          <span className="ml-auto shrink-0 pl-1 text-right font-mono text-[11px] font-normal text-muted-foreground">
            {location.code}
          </span>
        ) : null}
      </span>
    );
  };

  const status = (location: WarehouseLocation) => {
    const inBlocked = location.can_receive === false;
    const outBlocked = location.can_pick === false;
    const summary = summaries.get(location.id);
    if (inBlocked || outBlocked) {
      return (
        <span className="inline-flex items-center gap-1.5 rounded bg-destructive/10 px-1.5 py-0.5 text-[11px] text-destructive">
          <span className="size-1.5 rounded-full bg-current" />
          {inBlocked && outBlocked ? t("blockedAll") : inBlocked ? t("blockedIn") : t("blockedOut")}
        </span>
      );
    }
    if (!summary?.totalQuantity) {
      return (
        <span className="inline-flex items-center gap-1.5 rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">
          <span className="size-1.5 rounded-full bg-current" />
          {t("empty")}
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1.5 rounded bg-emerald-500/10 px-1.5 py-0.5 text-[11px] text-emerald-700 dark:text-emerald-300">
        <span className="size-1.5 rounded-full bg-current" />
        {t("active")}
      </span>
    );
  };

  const behaviour = (location: WarehouseLocation) =>
    location.purpose === "receiving" ? (
      <span className="rounded bg-primary/10 px-1.5 py-0.5 text-[11px] text-primary">
        {t("behaviourReceiving")}
      </span>
    ) : location.purpose === "fixed" ? (
      <span className="rounded bg-primary/10 px-1.5 py-0.5 text-[11px] text-primary">
        {t("behaviourFixed")}
      </span>
    ) : (
      <span className="text-muted-foreground">{t("behaviourStandard")}</span>
    );

  const value = (row: Row, id: string) => {
    const { location } = row;
    const summary = summaries.get(location.id);
    switch (id) {
      case "kind":
        return <span className="text-muted-foreground">{kindName(location)}</span>;
      case "behaviour":
        return behaviour(location);
      case "skus":
        return <span className="tabular-nums">{summary?.totalSkus ?? 0}</span>;
      case "quantity":
        return (
          <span className="tabular-nums">
            {formatQuantity(summary?.totalQuantity ?? 0)}{" "}
            <small className="text-muted-foreground">{t("pcs")}</small>
          </span>
        );
      case "status":
        return status(location);
      default:
        return null;
    }
  };

  const actions = (row: Row) => (
    <RowActions label={row.location.code ?? row.location.name}>
      {canManage ? (
        <>
          <RowActionLink
            href={getPathname({
              locale,
              href: hrefFor("/dashboard/warehouse/locations/[locationId]/edit", row.location.id),
            })}
          >
            {t("edit")}
          </RowActionLink>
          <RowActionLink
            href={`${getPathname({ locale, href: "/dashboard/warehouse/locations/new" })}?parent=${row.location.id}`}
          >
            {t("addInside")}
          </RowActionLink>
        </>
      ) : null}
      <RowActionButton onSelect={() => setPrintIds([row.location.id])}>
        {t("printLabel")}
      </RowActionButton>
    </RowActions>
  );

  const selectedLocation = selected ? byId.get(selected) : undefined;
  const namesById = useMemo(
    () => new Map(locations.map((l) => [l.id, { name: l.name }])),
    [locations]
  );

  const confirmCrossBranch = async () => {
    if (!crossBranch) return;
    setSwitching(true);
    try {
      const result = await changeBranch(crossBranch.branch);
      if (!result.success) {
        toast.error("error" in result ? result.error : t("crossBranch.failed"));
        setSwitching(false);
        return;
      }
      useAppStoreV2.getState().setActiveBranch(crossBranch.branch);
      router.replace({
        pathname: "/dashboard/warehouse/locations",
        query: { selected: crossBranch.location },
      });
      router.refresh();
    } catch {
      toast.error(t("crossBranch.failed"));
      setSwitching(false);
    }
  };
  const cancelCrossBranch = () => {
    setCrossBranch(null);
    const url = new URL(window.location.href);
    url.searchParams.delete("crossBranch");
    url.searchParams.delete("selected");
    window.history.replaceState(null, "", url.toString());
  };

  const filterFields: FilterField[] = [
    {
      kind: "list",
      id: "kind",
      label: t("cols.kind"),
      options: [
        ...kinds.map((k) => ({ value: k.id, label: k.name })),
        { value: NO_KIND, label: t("noKind") },
      ],
    },
    {
      kind: "list",
      id: "behaviour",
      label: t("cols.behaviour"),
      options: [
        { value: "standard", label: t("behaviourStandard") },
        { value: "fixed", label: t("behaviourFixed") },
        { value: "receiving", label: t("behaviourReceiving") },
      ],
    },
    {
      kind: "list",
      id: "status",
      label: t("cols.status"),
      options: [
        { value: "active", label: t("active") },
        { value: "empty", label: t("empty") },
        { value: "blocked", label: t("blockedAll") },
      ],
    },
  ];

  const viewButton = (view: "tree" | "list", Icon: typeof List, label: string) => (
    <button
      type="button"
      aria-pressed={state.view === view}
      onClick={() => void setState({ view: view === "tree" ? null : view }, { history: "replace" })}
      className={cn(
        "inline-flex h-6 items-center gap-1.5 rounded px-2 text-xs",
        state.view === view
          ? "bg-muted font-medium text-foreground"
          : "text-muted-foreground hover:text-foreground"
      )}
    >
      <Icon className="size-3.5" aria-hidden="true" />
      {label}
    </button>
  );

  return (
    <TableNavigationProvider navigate={navigate}>
      <section
        data-view={state.view}
        className="locations-view dt-list-view flex h-full min-w-0 flex-col overflow-hidden rounded-lg border bg-background"
      >
        <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b px-3 py-2.5 md:px-4">
          <div className="flex items-baseline gap-2">
            <h1 className="text-lg font-semibold tracking-tight">{t("title")}</h1>
            <span className="text-xs tabular-nums text-muted-foreground">{locations.length}</span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            <Button
              variant="outline"
              className="h-9 gap-2"
              onClick={() => setPrintIds(rows.map((row) => row.location.id))}
              disabled={!rows.length}
              title={t("printLabels")}
            >
              <Printer className="size-4" aria-hidden="true" />
              <span className="hidden sm:inline">{t("printLabels")}</span>
            </Button>
            {canManage ? (
              <Button asChild className="h-9 gap-2">
                <Link href={newHref(state.w ?? null)}>
                  <Plus className="size-4" aria-hidden="true" />
                  {t("create")}
                </Link>
              </Button>
            ) : null}
          </div>
        </header>
        <div className="dt-list-filter-row">
          <FilterBar
            parsers={parsers}
            fields={filterFields}
            // The open location stays open while filtering, as in the tree.
            resetOnChange={[]}
            shallow
            order={layout.map((column) => column.id)}
            search={{ label: t("search"), placeholder: t("search") }}
            // The phone's folder is not part of a view.
            views={{ ignore: ["w"] }}
          />
          <div className="dt-list-filter-extras">
            <span className="inline-flex gap-0.5 rounded-md border p-0.5">
              {viewButton("tree", ListTree, t("viewTree"))}
              {viewButton("list", List, t("viewList"))}
            </span>
          </div>
        </div>
        <div className="flex min-h-0 min-w-0 flex-1">
          <div
            className={cn(
              "locations-desktop flex min-h-0 min-w-0 flex-1",
              state.view === "tree" && "max-md:hidden",
              selectedLocation && "xl:flex-none"
            )}
          >
            <ListPane<Row>
              rows={rows}
              totalCount={rows.length}
              page={1}
              size={Math.max(rows.length, 1)}
              sizes={[]}
              paginate={false}
              selected={selected}
              rowKey={(row) => row.location.id}
              rowHref={(row) => hrefWith({ selected: row.location.id })}
              pageHref={() => hrefWith({})}
              sizeHref={() => hrefWith({})}
              set={set}
              layout={layout}
              widths={widths}
              cookie={cookie}
              onLayoutChange={setLayout}
              sortOf={() => undefined}
              identity={identity}
              value={value}
              actions={actions}
              cellClassName={(id) =>
                id === "skus" || id === "quantity" ? "text-right" : undefined
              }
              labels={{ title: t("title"), countSuffix: t("countSuffix") }}
              empty={state.q || filtering ? t("noMatch") : t("noLocations")}
              onPreview={open}
              bulkActions={(ticked) => (
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7"
                  onClick={() => setPrintIds(ticked.map((row) => row.location.id))}
                >
                  <Printer className="mr-1.5 size-3.5" aria-hidden="true" />
                  {t("printLabels")}
                </Button>
              )}
            />
          </div>
          {state.view === "tree" ? (
            <MobileLocationsDrill
              locations={treeLocations}
              receiving={receiving ?? null}
              childIndex={children}
              byId={byId}
              kindsById={kindsById}
              summaries={summaries}
              folder={state.w && byId.has(state.w) ? state.w : null}
              query={state.q}
              onFolder={(id) => void setState({ w: id })}
              onOpen={open}
            />
          ) : null}
          {selectedLocation ? (
            <LocationPanel
              key={selectedLocation.id}
              location={selectedLocation}
              locations={locations}
              kinds={kinds}
              groups={groups}
              snapshot={snapshot}
              summaries={summaries}
              initialQr={qrAssignments ? (qrAssignments[selectedLocation.id] ?? null) : undefined}
              canManage={canManage}
              onOpen={open}
              onClose={() => open(null)}
            />
          ) : null}
        </div>
      </section>
      <PrintLocationLabelsDialog
        open={printIds !== null}
        onOpenChange={(value) => {
          if (!value) setPrintIds(null);
        }}
        locationIds={printIds ?? []}
        locationsById={namesById}
      />
      <AlertDialog
        open={!!crossBranch}
        onOpenChange={(value) => {
          if (!value && !switching) cancelCrossBranch();
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("crossBranch.title")}</AlertDialogTitle>
            <AlertDialogDescription>{t("crossBranch.description")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel
              disabled={switching}
              onClick={(event) => {
                event.preventDefault();
                cancelCrossBranch();
              }}
            >
              {t("crossBranch.cancel")}
            </AlertDialogCancel>
            <AlertDialogAction
              disabled={switching}
              onClick={(event) => {
                event.preventDefault();
                void confirmCrossBranch();
              }}
            >
              {switching ? t("crossBranch.switching") : t("crossBranch.confirm")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </TableNavigationProvider>
  );
}
