"use client";

import { useCallback, useMemo, type ReactNode } from "react";
import { useQueryStates } from "nuqs";
import { useTranslations } from "next-intl";
import { ExternalLink } from "lucide-react";
import { Link } from "@/i18n/navigation";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { ColumnLayout, ColumnSet, ColumnWidths } from "@/components/data-table/columns";
import { InternalOrderLinesTable } from "@/components/warehouse/internal-order-lines";
import type { InternalOrderView } from "@/server/services/internal-orders.service";
import { formatDateTime } from "@/lib/date-time/format";
import { DocumentList } from "./document-list";
import {
  ZW_KINDS,
  ZW_STATUSES,
  internalOrderListHref,
  internalOrderListPage,
  internalOrderParsers,
  type InternalOrderListState,
} from "./document-state";

/** Internal orders (ZW) of the branch: one row per ZW, its lines beside the list. */
export function InternalOrdersWorkspace({
  orders,
  path,
  set,
  layout,
  widths,
  cookie,
  labels,
  headerAction,
}: {
  orders: InternalOrderView[];
  path: string;
  set: ColumnSet<string>;
  layout: ColumnLayout;
  widths: ColumnWidths;
  cookie: string;
  labels: Record<string, string>;
  headerAction?: ReactNode;
}) {
  const t = useTranslations("modules.warehouse.internalOrders");
  const tl = useTranslations("modules.warehouse.documentLists.internalOrders");
  const [state] = useQueryStates(internalOrderParsers);
  const page = useMemo(() => internalOrderListPage(orders, state), [orders, state]);
  const href = useCallback(
    (patch: Partial<InternalOrderListState>) => internalOrderListHref(path, state, patch),
    [path, state]
  );
  const filtered = state.q.trim().length > 0 || state.rodzaj.length > 0 || state.status.length > 0;
  const forText = (order: InternalOrderView) =>
    order.repairOrderId
      ? (order.repairOrderZl ?? t("repairOrder"))
      : order.destinationCode
        ? t("forBranch", { branch: order.destinationCode })
        : (order.externalZlNumber ?? "—");
  const sum = (order: InternalOrderView, key: "reservedQuantity" | "issuedQuantity") =>
    order.lines.reduce((total, line) => total + line[key], 0);
  const status = (order: InternalOrderView) => (
    <Badge variant={order.status === "open" ? "secondary" : "outline"}>
      {t(`statuses.${order.status}`)}
    </Badge>
  );

  return (
    <DocumentList<InternalOrderView, InternalOrderListState>
      page={page}
      all={orders}
      state={state}
      href={href}
      parsers={internalOrderParsers}
      fields={[
        {
          kind: "list",
          id: "rodzaj",
          label: tl("filters.kind"),
          options: ZW_KINDS.map((value) => ({ value, label: t(`kinds.${value}`) })),
        },
        {
          kind: "list",
          id: "status",
          label: tl("filters.status"),
          options: ZW_STATUSES.map((value) => ({ value, label: t(`statuses.${value}`) })),
        },
      ]}
      search={labels.search}
      sorts={{ external: "external", client: "client", created_at: "created_at", lines: "lines" }}
      pinnedSort="number"
      rowKey={(order) => order.id}
      identity={(order) => (
        <span className="block min-w-0 truncate font-mono text-[13px] font-medium">
          {order.number}
        </span>
      )}
      badge={status}
      cardHidden={["status"]}
      value={(order, id) => {
        switch (id) {
          case "external":
            return order.externalNumber ? (
              <span className="font-mono text-xs">{order.externalNumber}</span>
            ) : (
              <span className="text-muted-foreground">—</span>
            );
          case "for":
            return <span className="font-mono text-xs">{forText(order)}</span>;
          case "client":
            return order.clientName ?? <span className="text-muted-foreground">—</span>;
          case "status":
            return status(order);
          case "created_at":
            return (
              <span className="text-xs text-muted-foreground">
                {formatDateTime(order.createdAt, labels.locale)}
              </span>
            );
          case "lines":
            return <span className="tabular-nums">{order.lines.length}</span>;
          case "reserved":
            return <span className="tabular-nums">{sum(order, "reservedQuantity")}</span>;
          default:
            return <span className="tabular-nums">{sum(order, "issuedQuantity")}</span>;
        }
      }}
      set={set}
      layout={layout}
      widths={widths}
      cookie={cookie}
      labels={labels}
      title={t("title")}
      headerAction={headerAction}
      empty={filtered ? labels.emptyFiltered : t("empty")}
      panelTitle={(order) => order?.number ?? labels.notFound}
      panelActions={(order) => (
        <Button asChild size="sm" variant="outline">
          <Link
            href={{
              pathname: "/dashboard/warehouse/internal-orders/[id]",
              params: { id: order.id },
            }}
          >
            <ExternalLink className="mr-1.5 size-3.5" />
            {tl("open")}
          </Link>
        </Button>
      )}
      panel={(order) => (
        <div className="grid gap-3 p-4">
          <dl className="grid gap-3 text-sm sm:grid-cols-3">
            <div>
              <dt className="text-xs text-muted-foreground">{labels.column_for}</dt>
              <dd>
                {order.repairOrderId ? (
                  <Link
                    href={{
                      pathname: "/dashboard/workshop/[id]",
                      params: { id: order.repairOrderId },
                    }}
                    className="font-mono text-primary hover:underline"
                  >
                    {forText(order)}
                  </Link>
                ) : (
                  forText(order)
                )}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">{labels.column_client}</dt>
              <dd>{order.clientName ?? "—"}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">{labels.column_external}</dt>
              <dd className="font-mono text-xs">{order.externalNumber ?? "—"}</dd>
            </div>
          </dl>
          <div className="overflow-x-auto rounded-md border">
            <InternalOrderLinesTable order={order} />
          </div>
        </div>
      )}
      testId="internal-orders-list"
    />
  );
}
