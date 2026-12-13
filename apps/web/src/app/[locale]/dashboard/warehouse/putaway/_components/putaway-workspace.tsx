"use client";

import { useCallback, useMemo, useState, type ReactNode } from "react";
import { useQueryStates } from "nuqs";
import { useTranslations } from "next-intl";
import {
  Box,
  ChevronDown,
  ChevronRight,
  History,
  Inbox,
  MapPin,
  PackagePlus,
  ScanLine,
  Send,
  Truck,
} from "lucide-react";
import { Link } from "@/i18n/navigation";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { cn } from "@/lib/utils";
import { formatDateTime } from "@/lib/date-time/format";
import type { ColumnLayout, ColumnSet, ColumnWidths } from "@/components/data-table/columns";
import { DocumentList } from "@/components/warehouse/documents/document-list";
import type { ReceivingPendingItem } from "@/server/services/inventory-receiving.service";
import type { QrIndexEntry } from "@/server/services/putaway-scan.service";
import type { BranchTransferLists } from "@/server/services/internal-orders.service";
import { BranchTransfers } from "@/components/warehouse/branch-transfers";
import { useWarehouseLocationsQuery } from "@/hooks/queries/warehouse";
import {
  ShipInternalOrderDialog,
  type ShipBranch,
} from "../../internal-orders/_components/ship-internal-order-dialog";
import { PutawayDialog } from "./putaway-dialog";
import { PutawayPhoneList } from "./putaway-phone-list";
import { ScanFlow, type ScanFlowStep } from "./scan-flow";
import { unlockScanSound } from "./scan-feedback";
import { useScanIndex } from "./scan-index";
import {
  formatQty,
  itemKey,
  locLabel,
  type OnlyAssigned,
  type RepairOrderInfo,
} from "./putaway-utils";
import {
  PUTAWAY_KINDS,
  documentNumbers,
  orderLabel,
  putawayListHref,
  putawayListPage,
  putawayParsers,
  putawayRows,
  rowProgress,
  shortNumber,
  type PutawayKind,
  type PutawayListState,
  type PutawayRow,
} from "./putaway-rows";

type Props = {
  path: string;
  set: ColumnSet<string>;
  layout: ColumnLayout;
  widths: ColumnWidths;
  cookie: string;
  labels: Record<string, string>;
  organizationId: string;
  branchId: string;
  receivingLocationId: string | null;
  items: ReceivingPendingItem[];
  loadError: boolean;
  canOperate: boolean;
  /** Per repair order: client, jednostka, its containers, where its loose parts lie. */
  orders?: Record<string, RepairOrderInfo>;
  /** Every QR code of the organization: scans are recognised on the phone. */
  qrCodes?: QrIndexEntry[];
  /** Transfers between branches: arriving here, to send from here. */
  transfers?: BranchTransferLists;
  transfersLoadError?: boolean;
  /** Other branches of the organization (a ZW is shipped to one). */
  branches?: ShipBranch[];
  onlyAssigned?: OnlyAssigned;
};

const KIND_DOT: Record<PutawayKind, string> = {
  add: "bg-emerald-500",
  new: "bg-sky-500",
  fixed: "bg-violet-500",
  free: "bg-zinc-400",
  internal: "bg-amber-500",
};

/**
 * Zone 5 -- "Do rozlokowania": everything waiting in the receiving zone in
 * one data-table list, a row per repair order (where it already lies, its
 * jednostka and magazyn), the parts with a fixed location, free stock and
 * ZW held here. A row opens beside the list (full screen on a phone) with
 * its parts ticked; putting away happens in the scan sheet, started on the
 * order: scan its container or a shelf, or a blank sticker for a new place.
 */
export function PutawayWorkspace({
  path,
  set,
  layout,
  widths,
  cookie,
  labels,
  organizationId,
  branchId,
  receivingLocationId,
  items,
  loadError,
  canOperate,
  orders = {},
  qrCodes = [],
  transfers = { incoming: [], toSend: [], outgoing: [] },
  transfersLoadError = false,
  branches = [],
  onlyAssigned = {},
}: Props) {
  const t = useTranslations("modules.warehouse.putaway");
  const tl = useTranslations("modules.warehouse.putaway.list");
  const [state, setState] = useQueryStates(putawayParsers);
  const rows = useMemo(() => putawayRows(items, orders), [items, orders]);
  const page = useMemo(() => putawayListPage(rows, state), [rows, state]);
  const href = useCallback(
    (patch: Partial<PutawayListState>) => putawayListHref(path, state, patch),
    [path, state]
  );

  // Parts unticked on an order (by default every waiting part is ticked).
  const [unticked, setUnticked] = useState<Record<string, string[]>>({});
  const [active, setActive] = useState<ReceivingPendingItem | null>(null);
  const [sequence, setSequence] = useState<{
    items: ReceivingPendingItem[];
    index: number;
  } | null>(null);
  const nextInSequence = () =>
    setSequence((current) =>
      current && current.index + 1 < current.items.length
        ? { ...current, index: current.index + 1 }
        : null
    );
  const [shipping, setShipping] = useState<NonNullable<PutawayRow["internalOrder"]> | null>(null);
  const [scan, setScan] = useState<{
    session: number;
    step?: ScanFlowStep;
    preselect: string[] | null;
  } | null>(null);
  const scanIndex = useScanIndex({ qrCodes, organizationId, branchId, orders });
  // Loaded with the screen, so a scanned location is known the moment it is read.
  useWarehouseLocationsQuery(branchId);
  const putawayItems = useMemo(() => items.filter((i) => !i.internalOrder), [items]);

  const openScan = (step?: ScanFlowStep, row?: PutawayRow) => {
    unlockScanSound();
    const off = row ? (unticked[row.id] ?? []) : [];
    setScan((current) => ({
      session: (current?.session ?? 0) + 1,
      step,
      preselect: row && off.length ? row.items.map(itemKey).filter((k) => !off.includes(k)) : null,
    }));
  };

  const units = useMemo(
    () =>
      [...new Map(rows.filter((r) => r.unitCode).map((r) => [r.unitCode!, r.unitName])).entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([code, name]) => ({ value: code, label: name ? `${code} ${name}` : code })),
    [rows]
  );
  const deliveries = useMemo(
    () => [...new Set(items.flatMap(documentNumbers))].sort().reverse(),
    [items]
  );
  const ready = !loadError && !!receivingLocationId;
  const filtered =
    state.q.trim().length > 0 ||
    state.co.length + state.jednostka.length + state.dostawa.length > 0;

  const unitLabel = (row: PutawayRow) =>
    row.unitCode ? (
      <span className="truncate text-xs">
        <span className="font-mono font-medium">{row.unitCode}</span>
        {row.unitName ? ` ${row.unitName}` : ""}
        {row.warehouseCodes.length ? (
          <>
            <span className="text-muted-foreground"> · </span>
            <span className="font-mono">{row.warehouseCodes.join(", ")}</span>
          </>
        ) : null}
      </span>
    ) : (
      <span className="text-muted-foreground">—</span>
    );

  const todo = (kind: PutawayKind) => (
    <span className="inline-flex items-center gap-1.5 text-xs" data-testid="putaway-row-todo">
      <span className={cn("size-2 shrink-0 rounded-full", KIND_DOT[kind])} />
      {tl(`kind.${kind}`)}
    </span>
  );

  const places = (row: PutawayRow) => {
    if (row.kind === "fixed") {
      const fixed = [
        ...new Set(row.items.map((i) => i.defaultLocation?.code ?? i.defaultLocation?.name)),
      ];
      return <span className="text-muted-foreground truncate text-xs">{fixed.join(", ")}</span>;
    }
    if (!row.places.length) return <span className="text-muted-foreground">—</span>;
    return (
      <span className="flex min-w-0 gap-1" data-testid="putaway-row-places">
        {row.places.map((p) => (
          <Badge
            key={`${p.container?.id ?? "loose"}-${p.location.id}`}
            variant="outline"
            className="h-5 shrink-0 gap-1 px-1.5 font-mono text-[11px] font-normal"
            title={p.container ? `${p.container.code} · ${p.location.code ?? ""}` : undefined}
          >
            {p.container ? <Box className="h-3 w-3" /> : <MapPin className="h-3 w-3" />}
            {p.location.code ?? p.location.name}
          </Badge>
        ))}
      </span>
    );
  };

  const rowTitle = (row: PutawayRow) =>
    row.kind === "fixed"
      ? tl("fixedRow")
      : row.kind === "free"
        ? tl("freeRow")
        : row.kind === "internal"
          ? (row.number ?? "ZW")
          : orderLabel(row.number);

  const list = (
    <DocumentList<PutawayRow, PutawayListState>
      page={page}
      all={rows}
      state={state}
      href={href}
      parsers={putawayParsers}
      fields={[
        {
          kind: "list",
          id: "co",
          label: tl("filters.todo"),
          options: PUTAWAY_KINDS.map((value) => ({ value, label: tl(`kind.${value}`) })),
        },
        ...(units.length
          ? [{ kind: "list" as const, id: "jednostka", label: tl("filters.unit"), options: units }]
          : []),
        ...(deliveries.length > 1
          ? [
              {
                kind: "list" as const,
                id: "dostawa",
                label: tl("filters.delivery"),
                options: deliveries.map((d) => ({ value: d, label: d })),
              },
            ]
          : []),
      ]}
      search={labels.search}
      sorts={{ todo: "todo", parts: "parts", arrived: "arrived" }}
      pinnedSort="order"
      rowKey={(row) => row.id}
      identity={(row) => (
        <span
          className={cn(
            "block min-w-0 truncate text-[13px] font-medium",
            (row.kind === "add" || row.kind === "new" || row.kind === "internal") && "font-mono"
          )}
          data-testid="putaway-row"
        >
          {rowTitle(row)}
        </span>
      )}
      badge={(row) => todo(row.kind)}
      value={(row, id) => {
        switch (id) {
          case "todo":
            return todo(row.kind);
          case "unit":
            return unitLabel(row);
          case "client":
            return row.clientName || row.brand ? (
              <span className="truncate">
                {row.clientName ?? ""}
                {row.brand ? (
                  <span className="text-muted-foreground">
                    {row.clientName ? " · " : ""}
                    {row.brand}
                  </span>
                ) : null}
              </span>
            ) : (
              <span className="text-muted-foreground">—</span>
            );
          case "parts":
            return (
              <span className="tabular-nums">
                {row.items.length}
                {row.items.some((i) => i.handlingMode === "bulk") ? (
                  <Truck className="text-muted-foreground ml-1.5 inline h-3.5 w-3.5" />
                ) : null}
              </span>
            );
          case "places":
            return places(row);
          case "documents":
            return (
              <span className="truncate font-mono text-xs">{row.documents.join(", ") || "—"}</span>
            );
          default:
            return row.arrivedAt ? (
              <span className="text-muted-foreground text-xs">
                {formatDateTime(row.arrivedAt, labels.locale, {
                  day: "2-digit",
                  month: "2-digit",
                  hour: "2-digit",
                  minute: "2-digit",
                })}
              </span>
            ) : (
              <span className="text-muted-foreground">—</span>
            );
        }
      }}
      cardHidden={["todo", "documents", "arrived"]}
      set={set}
      layout={layout}
      widths={widths}
      cookie={cookie}
      labels={labels}
      title={t("title")}
      headerAction={
        <div className="flex items-center gap-2">
          <span
            className="text-muted-foreground hidden text-xs md:inline"
            data-testid="putaway-summary"
          >
            {tl("zone", { count: items.length })}
          </span>
          <Button asChild variant="ghost" size="sm" className="hidden sm:inline-flex">
            <Link href="/dashboard/warehouse/putaway/changes" data-testid="putaway-history-link">
              <History className="mr-1.5 h-4 w-4" />
              {t("board.history")}
            </Link>
          </Button>
          {canOperate && ready && putawayItems.length > 0 ? (
            <Button size="sm" onClick={() => openScan()} data-testid="putaway-scan-start">
              <ScanLine className="mr-1.5 h-4 w-4" />
              {tl("scan")}
            </Button>
          ) : null}
        </div>
      }
      empty={filtered ? labels.emptyFiltered : t("empty")}
      panelTitle={(row) =>
        row ? (row.repairOrderId ? tl("orderTitle") : rowTitle(row)) : labels.notFound
      }
      panelActions={(row) =>
        row.repairOrderId ? (
          <Button asChild size="sm" variant="outline" className="hidden sm:inline-flex">
            <Link
              href={{ pathname: "/dashboard/workshop/[id]", params: { id: row.repairOrderId } }}
            >
              {tl("openOrder")}
            </Link>
          </Button>
        ) : null
      }
      panel={(row) => (
        <RowPanel
          row={row}
          canOperate={canOperate && ready}
          locale={labels.locale}
          unitLabel={unitLabel(row)}
          unticked={unticked[row.id] ?? []}
          onTick={(key, checked) =>
            setUnticked((current) => {
              const off = new Set(current[row.id] ?? []);
              if (checked) off.delete(key);
              else off.add(key);
              return { ...current, [row.id]: [...off] };
            })
          }
          onTickAll={(checked) =>
            setUnticked((current) => ({
              ...current,
              [row.id]: checked ? [] : row.items.map(itemKey),
            }))
          }
          openScan={(step) => openScan(step, row)}
          onOne={setActive}
          onWalk={(list) => {
            unlockScanSound();
            setSequence({ items: list, index: 0 });
          }}
          onShip={setShipping}
        />
      )}
      testId="putaway-list"
    />
  );

  return (
    <div className="flex flex-col gap-3" data-testid="putaway-board">
      {transfersLoadError && (
        <div
          className="border-destructive/30 bg-destructive/5 text-destructive rounded-lg border p-3 text-sm"
          data-testid="putaway-transfers-error"
        >
          {t("transfers.loadError")}
        </div>
      )}
      <BranchTransfers transfers={transfers} canOperate={canOperate} />

      {loadError ? (
        <div
          className="border-destructive/30 bg-destructive/5 text-destructive rounded-lg border p-4 text-sm"
          data-testid="putaway-error"
        >
          {t("loadError")}
        </div>
      ) : !receivingLocationId ? (
        <div
          className="border-border text-muted-foreground rounded-lg border border-dashed p-6 text-center text-sm"
          data-testid="putaway-no-receiving"
        >
          {t("noReceivingLocation")}
        </div>
      ) : items.length === 0 ? (
        <div
          className="border-border text-muted-foreground flex flex-col items-center gap-2 rounded-lg border border-dashed p-8 text-center text-sm"
          data-testid="putaway-empty"
        >
          <Inbox className="h-6 w-6" />
          {t("empty")}
          <Button asChild variant="ghost" size="sm">
            <Link href="/dashboard/warehouse/putaway/changes" data-testid="putaway-history-link">
              <History className="mr-1.5 h-4 w-4" />
              {t("board.history")}
            </Link>
          </Button>
        </div>
      ) : (
        <>
          {!state.selected ? (
            <PutawayPhoneList
              rows={rows}
              state={state}
              href={href}
              onSearch={(q) => void setState({ q, strona: 1, selected: null })}
              onScan={canOperate && ready && putawayItems.length > 0 ? () => openScan() : null}
              onPart={canOperate && ready ? setActive : null}
            />
          ) : null}
          <div className={cn(!state.selected && "hidden sm:block")}>{list}</div>
        </>
      )}

      {scan && (
        <ScanFlow
          key={scan.session}
          initialStep={scan.step}
          preselect={scan.preselect}
          open
          onOpenChange={(next) => {
            if (!next) setScan(null);
          }}
          branchId={branchId}
          receivingLocationId={receivingLocationId}
          items={putawayItems}
          orders={orders}
          scanIndex={scanIndex}
          onlyAssigned={onlyAssigned}
        />
      )}

      {sequence && sequence.items[sequence.index] && (
        <PutawayDialog
          key={`sequence-${sequence.index}-${itemKey(sequence.items[sequence.index])}`}
          item={sequence.items[sequence.index]}
          branchId={branchId}
          receivingLocationId={receivingLocationId}
          onClose={() => setSequence(null)}
          lookupToken={scanIndex.lookupToken}
          sequence={{
            index: sequence.index,
            total: sequence.items.length,
            onDone: nextInSequence,
            onSkip: nextInSequence,
          }}
          onlyAssigned={onlyAssigned}
        />
      )}

      {shipping && (
        <ShipInternalOrderDialog
          order={{
            id: shipping.id,
            number: shipping.number,
            destinationCode: shipping.destination,
            clientName: shipping.client,
          }}
          branches={branches}
          onClose={() => setShipping(null)}
        />
      )}

      {active && (
        <PutawayDialog
          item={active}
          branchId={branchId}
          receivingLocationId={receivingLocationId}
          onClose={() => setActive(null)}
          lookupToken={scanIndex.lookupToken}
          onlyAssigned={onlyAssigned}
        />
      )}
    </div>
  );
}

// ── The row beside the list ────────────────────────────────────────────────

function Section({
  title,
  hint,
  children,
  testId,
}: {
  title: string;
  hint?: string;
  children: ReactNode;
  testId?: string;
}) {
  return (
    <section className="grid grid-cols-[minmax(0,1fr)] gap-2" data-testid={testId}>
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="text-sm font-semibold">{title}</h3>
        {hint ? (
          <span className="text-muted-foreground hidden text-xs sm:inline">{hint}</span>
        ) : null}
      </div>
      {children}
    </section>
  );
}

function RowPanel({
  row,
  canOperate,
  locale,
  unitLabel,
  unticked,
  onTick,
  onTickAll,
  openScan,
  onOne,
  onWalk,
  onShip,
}: {
  row: PutawayRow;
  canOperate: boolean;
  locale: string;
  unitLabel: ReactNode;
  unticked: string[];
  onTick: (key: string, checked: boolean) => void;
  onTickAll: (checked: boolean) => void;
  openScan: (step: ScanFlowStep) => void;
  onOne: (item: ReceivingPendingItem) => void;
  onWalk: (items: ReceivingPendingItem[]) => void;
  onShip: (order: NonNullable<PutawayRow["internalOrder"]>) => void;
}) {
  const t = useTranslations("modules.warehouse.putaway");
  const tl = useTranslations("modules.warehouse.putaway.list");
  const isOrder = row.kind === "add" || row.kind === "new";
  const [open, setOpen] = useState<string[]>([]);
  const ticked = row.items.filter((i) => !unticked.includes(itemKey(i)));
  const orderId = row.repairOrderId ?? "";
  const newPlace = { kind: "new" as const, qrCodeId: null, location: null, repairOrderId: orderId };

  const details = (
    <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
      {isOrder ? (
        <div>
          <dt className="text-muted-foreground text-xs">{tl("unit")}</dt>
          <dd className="truncate" data-testid="putaway-panel-unit">
            {unitLabel}
          </dd>
        </div>
      ) : null}
      <div>
        <dt className="text-muted-foreground text-xs">{tl("client")}</dt>
        <dd className="truncate">
          {[row.clientName, row.brand].filter(Boolean).join(" · ") || "—"}
        </dd>
      </div>
      <div>
        <dt className="text-muted-foreground text-xs">{tl("delivery")}</dt>
        <dd className="truncate font-mono text-xs">{row.documents.join(", ") || "—"}</dd>
      </div>
      <div>
        <dt className="text-muted-foreground text-xs">{tl("arrived")}</dt>
        <dd>
          {row.arrivedAt
            ? formatDateTime(row.arrivedAt, locale, {
                day: "2-digit",
                month: "2-digit",
                hour: "2-digit",
                minute: "2-digit",
              })
            : "—"}
        </dd>
      </div>
    </dl>
  );

  const partsTable = (opts: { ticks: boolean; action?: string; fixed?: boolean }) => (
    <div className="overflow-x-auto">
      {opts.ticks ? (
        <div className="bg-muted/40 mb-2 flex flex-wrap items-center gap-2 rounded-md border px-3 py-2 text-sm">
          <span className="font-medium" data-testid="putaway-panel-ticked">
            {tl("ticked", { count: ticked.length, total: row.items.length })}
          </span>
          <span className="text-muted-foreground text-xs">{tl("tickedHint")}</span>
        </div>
      ) : null}
      <table className="w-full text-sm" data-testid="putaway-panel-parts">
        <thead>
          <tr className="text-muted-foreground border-b text-left text-xs">
            {opts.ticks ? (
              <th className="w-8 py-1.5 pr-2">
                <Checkbox
                  checked={ticked.length === row.items.length}
                  onCheckedChange={(v) => onTickAll(v === true)}
                  aria-label={tl("tickAll")}
                />
              </th>
            ) : null}
            <th className="py-1.5 pr-3 font-medium">{t("board.colProduct")}</th>
            <th className="py-1.5 pr-3 text-right font-medium">{t("board.colQuantity")}</th>
            <th className="hidden py-1.5 pr-3 font-medium sm:table-cell">
              {opts.fixed ? t("board.colFixed") : t("board.colDelivery")}
            </th>
            {opts.action ? <th className="py-1.5" /> : null}
          </tr>
        </thead>
        <tbody>
          {row.items.map((item) => {
            const key = itemKey(item);
            return (
              <tr key={key} className="border-b last:border-b-0" data-testid="putaway-item">
                {opts.ticks ? (
                  <td className="py-2 pr-2 align-top">
                    <Checkbox
                      checked={!unticked.includes(key)}
                      onCheckedChange={(v) => onTick(key, v === true)}
                      aria-label={item.productName ?? item.sku ?? key}
                    />
                  </td>
                ) : null}
                <td className="py-2 pr-3">
                  <div className="truncate">{item.productName ?? ""}</div>
                  <div className="text-muted-foreground flex items-center gap-1.5 truncate text-xs">
                    <span className="font-mono">{item.sku ?? "—"}</span>
                    {item.zlNumber && !isOrder ? <span>· {orderLabel(item.zlNumber)}</span> : null}
                    {item.handlingMode === "bulk" ? (
                      <Badge variant="secondary" className="h-4 px-1 text-[10px]">
                        {t("bulkBadge")}
                      </Badge>
                    ) : null}
                  </div>
                </td>
                <td className="py-2 pr-3 text-right font-mono whitespace-nowrap">
                  {formatQty(item.quantity)}{" "}
                  <span className="text-muted-foreground text-xs">{item.unitCode ?? ""}</span>
                </td>
                <td
                  className="text-muted-foreground hidden py-2 pr-3 text-xs sm:table-cell"
                  data-testid="putaway-item-meta"
                >
                  {opts.fixed && item.defaultLocation ? (
                    <span className="text-foreground flex items-center gap-1.5 font-medium">
                      <MapPin className="h-3.5 w-3.5 shrink-0" />
                      {locLabel(item.defaultLocation.code, item.defaultLocation.name)}
                      <span className="text-muted-foreground font-normal">
                        {item.fixedSource?.via === "group"
                          ? t("board.viaGroup", { group: item.fixedSource.groupName ?? "—" })
                          : t("board.viaProduct")}
                      </span>
                    </span>
                  ) : (
                    <span className="font-mono">{documentNumbers(item).join(", ") || "—"}</span>
                  )}
                </td>
                {opts.action ? (
                  <td className="py-2 text-right">
                    {canOperate ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-8"
                        onClick={() => onOne(item)}
                        data-testid="putaway-open"
                      >
                        {opts.action}
                      </Button>
                    ) : null}
                  </td>
                ) : null}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );

  let head: ReactNode = null;
  let body: ReactNode = null;
  let foot: ReactNode = null;

  if (isOrder) {
    const { left, total } = rowProgress(row);
    const loose = row.places.filter((p) => !p.container);
    head = (
      <div className="flex flex-col gap-2" data-testid="putaway-panel-head">
        <div className="flex items-baseline gap-3 tabular-nums">
          <span className="min-w-0 flex-1 truncate">
            <span className="text-2xl font-bold">{shortNumber(row.number)}</span>
            {row.unitCode ? (
              <span className="text-muted-foreground text-base" data-testid="putaway-panel-unit">
                /{row.unitCode}
                {row.warehouseCodes.length ? `/${row.warehouseCodes.join(",")}` : ""}
              </span>
            ) : null}
          </span>
          <span className="inline-flex shrink-0 items-baseline text-2xl">
            <span className="font-semibold">{left}</span>
            <span className="text-muted-foreground ml-1 text-lg">/ {total}</span>
          </span>
        </div>
        <div className="bg-muted h-1.5 overflow-hidden rounded-full">
          <div
            className="bg-primary h-full"
            style={{ width: `${total ? ((total - left) / total) * 100 : 0}%` }}
          />
        </div>
      </div>
    );
    body = (
      <>
        <Section title={tl("containers")} testId="putaway-panel-places">
          {row.containers.length || loose.length ? (
            <>
              {row.containers.map((c) => {
                const isOpen = open.includes(c.id);
                const lines = c.lines ?? [];
                return (
                  <div
                    key={c.id}
                    className="overflow-hidden rounded-lg border"
                    data-testid="putaway-container"
                  >
                    <button
                      type="button"
                      onClick={() =>
                        setOpen((ids) =>
                          isOpen ? ids.filter((id) => id !== c.id) : [...ids, c.id]
                        )
                      }
                      aria-expanded={isOpen}
                      className="flex min-h-14 w-full items-center gap-2 py-2 pr-3 pl-1"
                    >
                      {isOpen ? (
                        <ChevronDown className="text-primary h-5 w-5 shrink-0" />
                      ) : (
                        <ChevronRight className="text-primary h-5 w-5 shrink-0" />
                      )}
                      <span className="truncate font-mono text-sm">{c.code}</span>
                      <span className="flex-1" />
                      {c.location ? (
                        <span className="font-mono text-lg font-semibold">
                          {c.location.code ?? c.location.name}
                        </span>
                      ) : (
                        <span
                          className="text-lg font-semibold text-red-500"
                          data-testid="putaway-container-unplaced"
                        >
                          {tl("noLocation")}
                        </span>
                      )}
                      <span className="text-muted-foreground w-6 text-right font-mono text-sm">
                        {lines.length}
                      </span>
                    </button>
                    {isOpen ? (
                      <div
                        className="bg-muted/30 divide-y border-t"
                        data-testid="putaway-container-lines"
                      >
                        {lines.length ? (
                          lines.map((line, i) => (
                            <div key={`${line.sku}-${i}`} className="flex min-h-12 items-stretch">
                              <span className="bg-muted/30 text-primary flex w-11 shrink-0 items-center justify-center border-r text-sm font-medium tabular-nums">
                                {i + 1}
                              </span>
                              <span className="flex min-w-0 flex-1 items-center gap-3 px-3 py-1.5">
                                <span className="min-w-0 flex-1">
                                  <span className="block truncate font-mono text-sm font-medium">
                                    {line.sku ?? "—"}
                                  </span>
                                  <span className="text-muted-foreground block truncate text-xs">
                                    {line.productName ?? ""}
                                  </span>
                                </span>
                                <span className="shrink-0 font-mono text-sm font-semibold">
                                  {formatQty(line.quantity)}
                                </span>
                              </span>
                            </div>
                          ))
                        ) : (
                          <p className="text-muted-foreground px-3 py-2 text-sm">{tl("none")}</p>
                        )}
                      </div>
                    ) : null}
                  </div>
                );
              })}
              {loose.map((p) => (
                <div
                  key={`loose-${p.location.id}`}
                  className="flex min-h-14 items-center gap-2 rounded-lg border px-3 py-2"
                >
                  <span className="text-muted-foreground text-sm">{tl("loose")}</span>
                  <span className="flex-1" />
                  <span className="font-mono text-lg font-semibold">
                    {p.location.code ?? p.location.name}
                  </span>
                </div>
              ))}
            </>
          ) : (
            <div className="text-muted-foreground rounded-lg border px-3 py-2 text-sm">
              {tl("none")}
            </div>
          )}
        </Section>
        <Section title={tl("parts", { count: row.items.length })}>
          <div className="divide-y rounded-lg border" data-testid="putaway-panel-parts">
            {row.items.map((item) => {
              const key = itemKey(item);
              return (
                <label
                  key={key}
                  className="flex min-h-12 items-center gap-3 px-3 py-1.5"
                  data-testid="putaway-item"
                >
                  {canOperate ? (
                    <Checkbox
                      checked={!unticked.includes(key)}
                      onCheckedChange={(v) => onTick(key, v === true)}
                      aria-label={item.productName ?? item.sku ?? key}
                      className="size-5"
                    />
                  ) : null}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-mono text-sm font-medium">
                      {item.sku ?? "—"}
                    </span>
                    <span className="text-muted-foreground block truncate text-xs">
                      {item.productName ?? ""}
                    </span>
                  </span>
                  <span className="shrink-0 font-mono text-sm font-semibold">
                    {formatQty(item.quantity)}
                  </span>
                </label>
              );
            })}
          </div>
        </Section>
      </>
    );
    foot = canOperate ? (
      <div className="flex w-full gap-2">
        <Button
          variant="outline"
          className="h-12 flex-1 text-base"
          disabled={ticked.length === 0}
          onClick={() => openScan({ kind: "scanSticker", back: newPlace })}
          data-testid="putaway-order-new"
        >
          <PackagePlus className="mr-2 h-5 w-5" />
          {tl("newContainer")}
        </Button>
        {row.containers.length ? (
          <Button
            className="h-12 flex-1 text-base"
            disabled={ticked.length === 0}
            onClick={() => openScan({ kind: "orderScan", repairOrderId: orderId })}
            data-testid="putaway-order-scan"
          >
            <ScanLine className="mr-2 h-5 w-5" />
            {tl("scan")}
          </Button>
        ) : null}
      </div>
    ) : null;
  } else if (row.kind === "fixed" || row.kind === "free") {
    body = (
      <Section
        title={row.kind === "fixed" ? t("board.fixedTitle") : t("board.freeTitle")}
        hint={row.kind === "fixed" ? t("board.fixedHint") : t("board.freeHint")}
      >
        {partsTable({ ticks: false, action: t("board.putOne"), fixed: row.kind === "fixed" })}
      </Section>
    );
    foot = canOperate ? (
      <Button
        className="ml-auto h-12 w-full text-base sm:h-10 sm:w-auto sm:text-sm"
        onClick={() => onWalk(row.items)}
        data-testid="putaway-walk"
      >
        <ScanLine className="mr-2 h-4 w-4" />
        {row.kind === "fixed"
          ? t("board.walkFixed", { count: row.items.length })
          : t("board.walkFree", { count: row.items.length })}
      </Button>
    ) : null;
  } else if (row.internalOrder) {
    const zw = row.internalOrder;
    body = (
      <Section title={t("board.internalTitle")} hint={t("board.internalHint")}>
        <p className="text-muted-foreground text-sm">
          {[
            zw.destination ? t("board.internalFor", { branch: zw.destination }) : null,
            zw.externalNumber ? t("board.internalExternal", { number: zw.externalNumber }) : null,
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
        {partsTable({ ticks: false })}
        {row.items
          .filter((i) => i.internalOrder?.transfer)
          .map((i) => (
            <p
              key={itemKey(i)}
              className="text-muted-foreground text-xs"
              data-testid="putaway-internal-transfer"
            >
              {i.productName ?? i.sku}:{" "}
              {t(
                i.internalOrder!.transfer!.status === "in_transit"
                  ? "board.internalInTransit"
                  : "board.internalHeld",
                { number: i.internalOrder!.transfer!.number ?? "" }
              )}
            </p>
          ))}
      </Section>
    );
    foot =
      canOperate && row.items.some((i) => !i.internalOrder?.transfer) ? (
        <Button
          className="ml-auto h-12 w-full text-base sm:h-10 sm:w-auto sm:text-sm"
          onClick={() => onShip(zw)}
          data-testid="putaway-internal-ship"
        >
          <Send className="mr-2 h-4 w-4" />
          {t("board.internalShip")}
        </Button>
      ) : null;
  }

  return (
    <div className="flex min-h-full flex-col" data-testid={`putaway-panel-${row.kind}`}>
      <div className="grid flex-1 grid-cols-[minmax(0,1fr)] content-start gap-5 p-4">
        {head ?? details}
        {body}
      </div>
      {foot ? (
        <div className="bg-background sticky bottom-0 flex flex-wrap items-center gap-2 border-t p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          {foot}
        </div>
      ) : null}
    </div>
  );
}
