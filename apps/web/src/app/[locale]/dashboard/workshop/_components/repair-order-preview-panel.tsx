"use client";

import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { ExternalLink } from "lucide-react";
import NextLink from "next/link";
import { Link } from "@/i18n/navigation";
import { toUnsafeI18nHref } from "@/lib/i18n/unsafe-href";
import { Button } from "@/components/ui/button";
import { ListSidePanel } from "@/components/data-table/list-pane";
import { formatDateTime } from "@/lib/date-time/format";
import type { RepairOrderHeader } from "@/server/services/repair-orders.service";
import { repairOrderPreviewQuery, type RepairOrdersScope } from "./repair-orders-query";
import { RepairOrderStatusPill } from "./repair-orders-table";

const NOT_FOUND = "Repair order not found";

/**
 * The repair order open beside the list: its header at once (from the list's
 * row while the order comes), then its positions, and a link to its page.
 */
export function RepairOrderPreviewPanel({
  id,
  row,
  scope,
  labels,
  warehouseNames,
  fullPath,
  onClose,
}: {
  id: string;
  /** The list's row of this order (null: not on this page). */
  row: RepairOrderHeader | null;
  scope: RepairOrdersScope;
  labels: Record<string, string>;
  warehouseNames: Record<string, string>;
  fullPath: string;
  onClose: () => void;
}) {
  const query = useQuery(repairOrderPreviewQuery(scope, id));
  const order = query.data?.order ?? row;
  const title = order ? (order.orderNo ?? order.zlNumber ?? labels.noNumber) : "…";

  return (
    <ListSidePanel
      titleId="repair-order-panel-title"
      title={<span className="font-mono">{title}</span>}
      backLabel={labels.title}
      closeLabel={labels.close}
      onClose={onClose}
      actions={
        <Button asChild size="sm" variant="outline" data-testid="repair-order-panel-open">
          <NextLink href={fullPath}>
            <ExternalLink className="mr-1.5 size-3.5" />
            <span className="sm:hidden">{labels.openShort}</span>
            <span className="hidden sm:inline">{labels.open}</span>
          </NextLink>
        </Button>
      }
    >
      {query.isError && !order ? (
        <div className="grid place-items-center p-8 text-center text-sm">
          <div>
            <p className="text-destructive">
              {query.error.message === NOT_FOUND ? labels.notFound : labels.previewError}
            </p>
            <button className="mt-3 underline" type="button" onClick={() => query.refetch()}>
              {labels.retry}
            </button>
          </div>
        </div>
      ) : order ? (
        <div className="grid gap-5 p-4 md:p-5" data-testid="repair-order-panel">
          <OrderFacts order={order} labels={labels} warehouseNames={warehouseNames} />
          <section className="grid gap-2">
            <h3 className="flex items-baseline gap-2 text-sm font-semibold">
              {labels.lines}
              {query.data ? (
                <span className="text-xs font-normal tabular-nums text-muted-foreground">
                  {query.data.lines.length}
                </span>
              ) : null}
            </h3>
            {query.isPending ? (
              <div className="grid gap-2" aria-busy="true" aria-label={labels.loading}>
                {[0, 1, 2].map((key) => (
                  <div key={key} className="h-8 animate-pulse rounded bg-muted" />
                ))}
              </div>
            ) : query.isError || query.data?.linesError ? (
              <p className="text-sm text-destructive">
                {labels.linesError}{" "}
                <button className="underline" type="button" onClick={() => query.refetch()}>
                  {labels.retry}
                </button>
              </p>
            ) : query.data && query.data.lines.length > 0 ? (
              <div className="overflow-x-auto rounded-md border">
                <table className="w-full text-sm">
                  <thead className="bg-muted/40 text-xs text-muted-foreground">
                    <tr>
                      <th className="px-3 py-2 text-left font-medium">{labels.line_sku}</th>
                      <th className="px-3 py-2 text-left font-medium">{labels.line_name}</th>
                      <th className="px-3 py-2 text-right font-medium">{labels.line_ordered}</th>
                      <th className="px-3 py-2 text-right font-medium">{labels.line_received}</th>
                      <th className="px-3 py-2 text-right font-medium">{labels.line_issued}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {query.data.lines.map((line) => (
                      <tr key={line.id} className="border-t">
                        <td className="whitespace-nowrap px-3 py-2 font-mono text-xs">
                          {line.sku ?? "—"}
                        </td>
                        <td className="px-3 py-2">{line.productName}</td>
                        <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">
                          {line.orderedQuantity}
                          {line.unit ? (
                            <span className="ml-1 text-xs text-muted-foreground">{line.unit}</span>
                          ) : null}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums">
                          {line.receivedQuantity}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums">{line.issuedQuantity}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">{labels.linesEmpty}</p>
            )}
          </section>
        </div>
      ) : (
        <div className="grid gap-3 p-5" aria-busy="true" aria-label={labels.loading}>
          {[0, 1, 2, 3, 4].map((key) => (
            <div key={key} className="h-4 animate-pulse rounded bg-muted" />
          ))}
        </div>
      )}
    </ListSidePanel>
  );
}

function OrderFacts({
  order,
  labels,
  warehouseNames,
}: {
  order: RepairOrderHeader;
  labels: Record<string, string>;
  warehouseNames: Record<string, string>;
}) {
  const mono = (value: string | null) =>
    value ? <span className="font-mono text-xs">{value}</span> : "—";
  const date = (value: string | null) =>
    value ? formatDateTime(value, labels.locale, { dateStyle: "short", timeStyle: "short" }) : "—";
  const facts: Array<[string, ReactNode]> = [
    [
      labels.column_warehouse,
      order.warehouseCode ? (
        <span>
          <span className="font-mono text-xs font-medium">{order.warehouseCode}</span>
          {warehouseNames[order.warehouseCode] ? ` · ${warehouseNames[order.warehouseCode]}` : ""}
        </span>
      ) : (
        "—"
      ),
    ],
    [labels.zlNumber, mono(order.zlNumber)],
    [labels.column_order_number, mono(order.orderNumber)],
    [labels.column_vin, mono(order.vin)],
    [labels.column_vehicle_brand, order.vehicleBrand || "—"],
    [
      labels.column_client,
      order.clientPartyId ? (
        <Link
          href={toUnsafeI18nHref(`/dashboard/crm/parties/${order.clientPartyId}`)}
          className="text-primary hover:underline"
        >
          {order.clientPartyName ?? order.clientName ?? "—"}
        </Link>
      ) : (
        order.clientName || "—"
      ),
    ],
    [labels.column_dealer, order.dealerName || "—"],
    [labels.column_advisor, order.advisorDisplayName || labels.noAdvisor],
    [labels.column_created_at, date(order.createdAt)],
    [labels.column_updated_at, date(order.updatedAt)],
  ];
  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-mono text-lg font-semibold">
          {order.orderNo ?? order.zlNumber ?? labels.noNumber}
        </h2>
        <RepairOrderStatusPill status={order.status} label={labels[`status_${order.status}`]} />
      </div>
      <dl className="grid grid-cols-1 gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
        {facts.map(([label, value]) => (
          <div key={label} className="min-w-0">
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="truncate">{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
