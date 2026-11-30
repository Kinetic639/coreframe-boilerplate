"use client";

import { useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import {
  Box,
  ChevronRight,
  History,
  Inbox,
  MapPin,
  Package,
  PackagePlus,
  ScanLine,
  Send,
  Tag,
  Wrench,
} from "lucide-react";
import { Link } from "@/i18n/navigation";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { ReceivingPendingItem } from "@/server/services/inventory-receiving.service";
import { PutawayDialog } from "./putaway-dialog";
import { ScanFlow, type ScanFlowStep } from "./scan-flow";
import { unlockScanSound } from "./scan-feedback";
import { useScanIndex } from "./scan-index";
import { useWarehouseLocationsQuery } from "@/hooks/queries/warehouse";
import type { QrIndexEntry } from "@/server/services/putaway-scan.service";
import type { BranchTransferLists } from "@/server/services/internal-orders.service";
import { BranchTransfers } from "@/components/warehouse/branch-transfers";
import {
  ShipInternalOrderDialog,
  type ShipBranch,
} from "../../internal-orders/_components/ship-internal-order-dialog";
import {
  formatQty,
  isContainerPart,
  isInternalOrderPart,
  itemKey,
  locLabel,
  type OnlyAssigned,
  type RepairOrderInfo,
} from "./putaway-utils";

export { itemKey } from "./putaway-utils";

type Props = {
  organizationId: string;
  branchId: string;
  receivingLocationId: string | null;
  items: ReceivingPendingItem[];
  loadError: boolean;
  canOperate: boolean;
  /** Per repair order: client, its containers, where its loose parts lie. */
  orders?: Record<string, RepairOrderInfo>;
  /** Every QR code of the organization: scans are recognised on the phone. */
  qrCodes?: QrIndexEntry[];
  /** Transfers between branches: arriving here, to send from here. */
  transfers?: BranchTransferLists;
  /** The transfers could not be read: say so instead of showing none. */
  transfersLoadError?: boolean;
  /** Other branches of the organization (a ZW is shipped to one). */
  branches?: ShipBranch[];
  /** Locations that take only their assigned products: which waiting products each takes. */
  onlyAssigned?: OnlyAssigned;
};

type OrderGroup = {
  id: string;
  zlNumber: string;
  brand: string | null;
  info: RepairOrderInfo | undefined;
  items: ReceivingPendingItem[];
  /** Containers of the order that hold parts on a location. */
  containers: RepairOrderInfo["containers"];
};

/** The documents (PZ, MM...) that brought an item into the receiving zone. */
function documentNumbers(item: ReceivingPendingItem): string[] {
  return [
    ...new Set((item.sources ?? []).map((s) => s.documentNumber).filter((n): n is string => !!n)),
  ];
}

type InternalOrderGroup = {
  order: NonNullable<ReceivingPendingItem["internalOrder"]>;
  items: ReceivingPendingItem[];
};

/**
 * What waits in the receiving zone, in the order it is worked through:
 * 0. internal orders without a repair order (e.g. for another branch): they
 *    stay reserved here until they leave, nothing to put away,
 * 1. parts with their own fixed location (they never go into a container),
 * 2. free stock and other goods (quick to clear, they never go into containers),
 * 3. repair orders that already lie somewhere -- add to their containers,
 * 4. repair orders with nothing put away yet -- start a new container.
 */
function sectionsOf(items: ReceivingPendingItem[], orders: Record<string, RepairOrderInfo>) {
  const fixed = new Map<
    string,
    {
      location: NonNullable<ReceivingPendingItem["defaultLocation"]>;
      items: ReceivingPendingItem[];
    }
  >();
  const byOrder = new Map<string, OrderGroup>();
  const internal = new Map<string, InternalOrderGroup>();
  const loose: ReceivingPendingItem[] = [];

  for (const item of items) {
    if (item.internalOrder) {
      const entry = internal.get(item.internalOrder.id) ?? { order: item.internalOrder, items: [] };
      entry.items.push(item);
      internal.set(item.internalOrder.id, entry);
    } else if (isContainerPart(item) && item.repairOrderId) {
      const info = orders[item.repairOrderId];
      const group = byOrder.get(item.repairOrderId) ?? {
        id: item.repairOrderId,
        zlNumber: info?.zlNumber ?? item.zlNumber ?? "—",
        brand: info?.vehicleBrand ?? item.vehicleBrand,
        info,
        items: [],
        containers: (info?.containers ?? []).filter((c) => c.status === "active" && !!c.location),
      };
      group.items.push(item);
      byOrder.set(item.repairOrderId, group);
    } else if (item.defaultLocation) {
      const entry = fixed.get(item.defaultLocation.id) ?? {
        location: item.defaultLocation,
        items: [],
      };
      entry.items.push(item);
      fixed.set(item.defaultLocation.id, entry);
    } else {
      loose.push(item);
    }
  }

  const groups = [...byOrder.values()];
  const placed = (g: OrderGroup) =>
    g.containers.length > 0 || (g.info?.looseLocations?.length ?? 0) > 0;
  return {
    internal: [...internal.values()].sort((a, b) =>
      a.order.number.localeCompare(b.order.number, "pl", { numeric: true })
    ),
    fixed: [...fixed.values()].sort((a, b) =>
      (a.location.code ?? "").localeCompare(b.location.code ?? "", "pl", { numeric: true })
    ),
    placedOrders: groups.filter(placed),
    newOrders: groups.filter((g) => !placed(g)),
    loose,
  };
}

export function PutawayBoard({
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
  const [active, setActive] = useState<ReceivingPendingItem | null>(null);
  // "Rozłóż po kolei": a section's items, one dialog after another.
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
  const [shipping, setShipping] = useState<InternalOrderGroup["order"] | null>(null);
  const [scanOpen, setScanOpen] = useState(false);
  const [scanStep, setScanStep] = useState<ScanFlowStep | undefined>(undefined);
  const [scanSession, setScanSession] = useState(0);
  const [openOrders, setOpenOrders] = useState<Set<string>>(() => new Set());
  const [document, setDocument] = useState<string | null>(null);
  const scanIndex = useScanIndex({ qrCodes, organizationId, branchId, orders });
  // Loaded with the screen, so a scanned location is known the moment it is read.
  useWarehouseLocationsQuery(branchId);

  const openScan = (step?: ScanFlowStep) => {
    unlockScanSound();
    setScanStep(step);
    setScanSession((n) => n + 1);
    setScanOpen(true);
  };

  const documents = useMemo(
    () => [...new Set(items.flatMap(documentNumbers))].sort().reverse(),
    [items]
  );
  const shown = document ? items.filter((i) => documentNumbers(i).includes(document)) : items;
  const sections = useMemo(() => sectionsOf(shown, orders), [shown, orders]);
  // "Do stałych miejsc" / "Na magazyn": the fixed places alone, or everything else.
  const [place, setPlace] = useState<"all" | "fixed" | "stock">("all");
  const fixedItems = useMemo(() => sections.fixed.flatMap((f) => f.items), [sections.fixed]);
  const stockCount =
    sections.loose.length +
    [...sections.placedOrders, ...sections.newOrders].reduce((n, g) => n + g.items.length, 0);
  const showFixed = place !== "stock";
  const showStock = place !== "fixed";
  // Internal-order parts are not scanned onto shelves.
  const putawayItems = useMemo(() => items.filter((i) => !isInternalOrderPart(i)), [items]);

  const toggleOrder = (id: string) =>
    setOpenOrders((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const ready = !loadError && !!receivingLocationId;

  function itemRow(
    item: ReceivingPendingItem,
    options: { action?: string; showOrder?: boolean } = {}
  ) {
    const docs = documentNumbers(item);
    const meta = [
      options.showOrder && item.zlNumber ? `ZL ${item.zlNumber}` : null,
      docs.length > 0 ? docs.join(", ") : null,
    ].filter(Boolean);
    return (
      <div
        key={itemKey(item)}
        className="flex items-center justify-between gap-3 py-2"
        data-testid="putaway-item"
      >
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm">
            <span className="mr-1.5 font-mono font-semibold">{item.sku ?? "—"}</span>
            {item.productName ?? ""}
          </p>
          {meta.length > 0 && (
            <p className="text-muted-foreground truncate text-xs" data-testid="putaway-item-meta">
              {meta.join(" · ")}
            </p>
          )}
        </div>
        <span className="shrink-0 font-mono text-sm font-semibold">
          {formatQty(item.quantity)} {item.unitCode ?? ""}
        </span>
        {/* The section's "po kolei" walks them all; one item alone opens from its row. */}
        {options.action && canOperate && (
          <Button
            type="button"
            size="icon"
            variant="ghost"
            className="text-muted-foreground h-9 w-9 shrink-0"
            onClick={() => setActive(item)}
            aria-label={options.action}
            title={options.action}
            data-testid="putaway-open"
          >
            <ChevronRight className="h-4 w-4" />
          </Button>
        )}
      </div>
    );
  }

  function sectionTitle(
    icon: React.ReactNode,
    title: string,
    hint: string,
    testId: string,
    action?: { label: string; items: ReceivingPendingItem[] }
  ) {
    return (
      <div className="flex items-start justify-between gap-3" data-testid={testId}>
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            {icon}
            {title}
          </h2>
          <p className="text-muted-foreground text-xs">{hint}</p>
        </div>
        {action && canOperate && action.items.length > 0 ? (
          <Button
            type="button"
            size="sm"
            className="h-9 shrink-0"
            onClick={() => {
              unlockScanSound();
              setSequence({ items: action.items, index: 0 });
            }}
            data-testid={`${testId}-walk`}
          >
            <ScanLine className="mr-1.5 h-4 w-4" />
            {action.label}
          </Button>
        ) : null}
      </div>
    );
  }

  function orderCard(group: OrderGroup, isNew: boolean) {
    const open = openOrders.has(group.id);
    const loose = group.info?.looseLocations ?? [];
    const newStep = {
      kind: "new" as const,
      qrCodeId: null,
      location: null,
      repairOrderId: group.id,
    };
    return (
      <div key={group.id} className="bg-card rounded-lg border" data-testid="putaway-order">
        <button
          type="button"
          onClick={() => toggleOrder(group.id)}
          aria-expanded={open}
          className="flex w-full items-start gap-2 p-3 text-left"
          data-testid="putaway-order-toggle"
        >
          <ChevronRight
            className={cn(
              "text-muted-foreground mt-0.5 h-4 w-4 shrink-0 transition-transform",
              open && "rotate-90"
            )}
          />
          <div className="min-w-0 flex-1">
            <p className="truncate font-mono text-sm font-semibold">ZL {group.zlNumber}</p>
            {(group.info?.clientName || group.brand) && (
              <p className="text-muted-foreground truncate text-xs">
                {[group.info?.clientName, group.brand].filter(Boolean).join(" · ")}
              </p>
            )}
            {(group.containers.length > 0 || loose.length > 0) && (
              <div className="mt-1.5 flex flex-wrap gap-1" data-testid="putaway-order-places">
                {group.containers.map((c) => (
                  <Badge key={c.id} variant="outline" className="gap-1 font-mono text-[11px]">
                    <Box className="h-3 w-3" />
                    {c.code}
                    {c.location ? ` · ${c.location.code ?? c.location.name ?? ""}` : ""}
                  </Badge>
                ))}
                {loose.map((l) => (
                  <Badge key={l.id} variant="outline" className="gap-1 font-mono text-[11px]">
                    <MapPin className="h-3 w-3" />
                    {l.code ?? l.name ?? "—"}
                  </Badge>
                ))}
              </div>
            )}
          </div>
          <Badge variant="secondary" className="shrink-0">
            {t("board.waiting", { count: group.items.length })}
          </Badge>
        </button>

        {open && (
          <div className="border-t px-3 pb-3" data-testid="putaway-order-parts">
            <div className="divide-y">{group.items.map((item) => itemRow(item))}</div>
            {canOperate && (
              <div className="mt-2 flex flex-col gap-2">
                {group.containers.map((c) => (
                  <Button
                    key={c.id}
                    type="button"
                    className="h-11 justify-start"
                    onClick={() =>
                      openScan({
                        kind: "container",
                        container: {
                          id: c.id,
                          code: c.code,
                          status: c.status,
                          location: c.location,
                          repairOrderId: group.id,
                          zlNumber: group.info?.zlNumber ?? group.zlNumber,
                          clientName: group.info?.clientName ?? null,
                          vehicleBrand: group.brand,
                        },
                      })
                    }
                    data-testid="putaway-order-add"
                  >
                    <Box className="mr-2 h-4 w-4" />
                    {t("board.addTo", {
                      code: c.code,
                      location: c.location ? (c.location.code ?? c.location.name ?? "") : "",
                    })}
                  </Button>
                ))}
                <div className="grid grid-cols-2 gap-2">
                  <Button
                    type="button"
                    variant={isNew ? "default" : "outline"}
                    className="h-11"
                    onClick={() => openScan({ kind: "scanSticker", back: newStep })}
                    data-testid="putaway-order-new"
                  >
                    <Tag className="mr-2 h-4 w-4" />
                    {t("board.newContainer")}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    className="h-11"
                    onClick={() => openScan(newStep)}
                    data-testid="putaway-order-oversize"
                  >
                    <PackagePlus className="mr-2 h-4 w-4" />
                    {t("board.oversize")}
                  </Button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="flex min-h-full flex-col" data-testid="putaway-board">
      <div className="flex flex-col gap-5 p-4 pb-28 sm:p-6 sm:pb-28">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            {ready && items.length > 0 && (
              <p className="text-sm font-medium" data-testid="putaway-summary">
                {t("summary", { count: items.length })}
              </p>
            )}
          </div>
          <Button asChild variant="ghost" size="sm" className="-mr-2 shrink-0">
            <Link href="/dashboard/warehouse/putaway/changes" data-testid="putaway-history-link">
              <History className="mr-1.5 h-4 w-4" />
              {t("board.history")}
            </Link>
          </Button>
        </div>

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
          </div>
        ) : (
          <>
            {documents.length > 1 && (
              <div className="-mt-2 flex flex-wrap gap-1.5" data-testid="putaway-documents">
                {[null, ...documents].map((number) => (
                  <button
                    key={number ?? "all"}
                    type="button"
                    onClick={() => setDocument(number)}
                    className={cn(
                      "rounded-full border px-3 py-1 font-mono text-xs",
                      document === number
                        ? "bg-primary text-primary-foreground border-primary"
                        : "text-muted-foreground"
                    )}
                    data-testid="putaway-document-filter"
                  >
                    {number ?? t("board.allDeliveries")}
                  </button>
                ))}
              </div>
            )}
            {documents.length === 1 && (
              <p className="text-muted-foreground -mt-4 font-mono text-xs">
                {t("board.from", { document: documents[0] })}
              </p>
            )}

            {fixedItems.length > 0 && (
              <div
                className="-mt-1 inline-flex w-fit flex-wrap gap-0.5 rounded-md border p-0.5 text-xs"
                role="group"
                aria-label={t("board.placeFilter")}
                data-testid="putaway-place-filter"
              >
                {(
                  [
                    ["all", t("board.placeAll"), fixedItems.length + stockCount],
                    ["fixed", t("board.placeFixed"), fixedItems.length],
                    ["stock", t("board.placeStock"), stockCount],
                  ] as const
                ).map(([value, label, count]) => (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={place === value}
                    onClick={() => setPlace(value)}
                    className={cn(
                      "inline-flex h-7 items-center gap-1.5 rounded px-2.5",
                      place === value
                        ? "bg-muted text-foreground font-medium"
                        : "text-muted-foreground hover:text-foreground"
                    )}
                    data-testid={`putaway-place-${value}`}
                  >
                    {label}
                    <span className="tabular-nums font-semibold">{count}</span>
                  </button>
                ))}
              </div>
            )}

            {showStock && sections.internal.length > 0 && (
              <section className="flex flex-col gap-2" data-testid="putaway-section-internal">
                {sectionTitle(
                  <Send className="text-muted-foreground h-4 w-4" />,
                  t("board.internalTitle"),
                  t("board.internalHint"),
                  "putaway-section-internal-title"
                )}
                {sections.internal.map(({ order, items: list }) => (
                  <div
                    key={order.id}
                    className="bg-card rounded-lg border px-3 py-1"
                    data-testid="putaway-internal-order"
                  >
                    <div className="flex flex-wrap items-center gap-2 pt-2">
                      <span className="font-mono text-sm font-semibold">{order.number}</span>
                      {order.destination && (
                        <Badge variant="secondary">
                          {t("board.internalFor", { branch: order.destination })}
                        </Badge>
                      )}
                      {canOperate && list.some((item) => !item.internalOrder?.transfer) && (
                        <Button
                          type="button"
                          size="sm"
                          className="ml-auto h-8"
                          onClick={() => setShipping(order)}
                          data-testid="putaway-internal-ship"
                        >
                          <Send className="mr-1.5 h-4 w-4" />
                          {t("board.internalShip")}
                        </Button>
                      )}
                    </div>
                    <p className="text-muted-foreground truncate text-xs">
                      {[
                        order.externalNumber
                          ? t("board.internalExternal", { number: order.externalNumber })
                          : null,
                        order.client,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                    <div className="divide-y">
                      {list.map((item) => (
                        <div key={itemKey(item)}>
                          {itemRow(item)}
                          {item.internalOrder?.transfer && (
                            <p
                              className="text-muted-foreground -mt-1.5 pb-2 text-xs"
                              data-testid="putaway-internal-transfer"
                            >
                              {t(
                                item.internalOrder.transfer.status === "in_transit"
                                  ? "board.internalInTransit"
                                  : "board.internalHeld",
                                { number: item.internalOrder.transfer.number ?? "" }
                              )}
                            </p>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </section>
            )}

            {showFixed && sections.fixed.length > 0 && (
              <section className="flex flex-col gap-2" data-testid="putaway-section-fixed">
                {sectionTitle(
                  <MapPin className="text-muted-foreground h-4 w-4" />,
                  t("board.fixedTitle"),
                  t("board.fixedHint"),
                  "putaway-section-fixed-title",
                  {
                    label: t("board.walkFixed", { count: fixedItems.length }),
                    items: fixedItems,
                  }
                )}
                <div className="bg-card overflow-x-auto rounded-lg border">
                  <table className="w-full min-w-[560px] border-collapse text-sm">
                    <thead>
                      <tr className="text-muted-foreground text-left text-xs">
                        <th className="h-8 border-b px-3 font-medium">{t("board.colProduct")}</th>
                        <th className="h-8 border-b px-3 text-right font-medium">
                          {t("board.colQuantity")}
                        </th>
                        <th className="h-8 border-b px-3 font-medium">{t("board.colDelivery")}</th>
                        <th className="h-8 border-b px-3 font-medium">{t("board.colFixed")}</th>
                        <th className="h-8 border-b px-3" />
                      </tr>
                    </thead>
                    <tbody>
                      {sections.fixed.flatMap(({ location, items: list }) =>
                        list.map((item) => (
                          <tr key={itemKey(item)} data-testid="putaway-item">
                            <td className="border-b px-3 py-1.5">
                              <span className="block truncate">{item.productName ?? ""}</span>
                              <span className="text-muted-foreground block font-mono text-xs">
                                {item.sku ?? "—"}
                                {item.zlNumber ? ` · ZL ${item.zlNumber}` : ""}
                              </span>
                            </td>
                            <td className="border-b px-3 py-1.5 text-right font-mono whitespace-nowrap">
                              {formatQty(item.quantity)}{" "}
                              <span className="text-muted-foreground text-xs">
                                {item.unitCode ?? ""}
                              </span>
                            </td>
                            <td
                              className="text-muted-foreground border-b px-3 py-1.5 font-mono text-xs"
                              data-testid="putaway-item-meta"
                            >
                              {documentNumbers(item).join(", ") || "—"}
                            </td>
                            <td className="border-b px-3 py-1.5">
                              <span className="flex items-center gap-1.5 font-medium">
                                <MapPin className="h-3.5 w-3.5 shrink-0" />
                                {locLabel(location.code, location.name)}
                              </span>
                              <span className="text-muted-foreground block text-xs">
                                {item.fixedSource?.via === "group"
                                  ? t("board.viaGroup", {
                                      group: item.fixedSource.groupName ?? "—",
                                    })
                                  : t("board.viaProduct")}
                              </span>
                            </td>
                            <td className="border-b px-2 py-1.5 text-right">
                              {canOperate ? (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  className="h-8"
                                  onClick={() => setActive(item)}
                                  data-testid="putaway-open"
                                >
                                  {t("board.putOne")}
                                </Button>
                              ) : null}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </section>
            )}

            {showStock && sections.loose.length > 0 && (
              <section className="flex flex-col gap-2" data-testid="putaway-section-free">
                {sectionTitle(
                  <Package className="text-muted-foreground h-4 w-4" />,
                  t("board.freeTitle"),
                  t("board.freeHint"),
                  "putaway-section-free-title",
                  {
                    label: t("board.walkFree", { count: sections.loose.length }),
                    items: sections.loose,
                  }
                )}
                <div className="bg-card divide-y rounded-lg border px-3">
                  {sections.loose.map((item) =>
                    itemRow(item, { action: t("putaway"), showOrder: true })
                  )}
                </div>
              </section>
            )}

            {showStock && sections.placedOrders.length > 0 && (
              <section className="flex flex-col gap-2" data-testid="putaway-section-placed">
                {sectionTitle(
                  <Wrench className="text-muted-foreground h-4 w-4" />,
                  t("board.placedTitle"),
                  t("board.placedHint"),
                  "putaway-section-placed-title"
                )}
                {sections.placedOrders.map((g) => orderCard(g, false))}
              </section>
            )}

            {showStock && sections.newOrders.length > 0 && (
              <section className="flex flex-col gap-2" data-testid="putaway-section-new">
                {sectionTitle(
                  <PackagePlus className="text-muted-foreground h-4 w-4" />,
                  t("board.newTitle"),
                  t("board.newHint"),
                  "putaway-section-new-title"
                )}
                {sections.newOrders.map((g) => orderCard(g, true))}
              </section>
            )}
          </>
        )}
      </div>

      {canOperate && ready && items.length > 0 && (
        <Button
          type="button"
          size="icon"
          className="fixed right-4 bottom-[calc(1.25rem+env(safe-area-inset-bottom))] z-40 h-16 w-16 rounded-full shadow-lg sm:right-6 sm:bottom-6"
          onClick={() => openScan()}
          aria-label={t("scanCta")}
          data-testid="putaway-scan-start"
        >
          <ScanLine className="h-7 w-7" />
        </Button>
      )}

      {scanOpen && (
        <ScanFlow
          key={scanSession}
          initialStep={scanStep}
          open={scanOpen}
          onOpenChange={setScanOpen}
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
