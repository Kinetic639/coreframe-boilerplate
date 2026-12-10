"use client";

import { useCallback, useMemo } from "react";
import { useQueryStates } from "nuqs";
import { useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import { Button } from "@/components/ui/button";
import type { ColumnLayout, ColumnSet, ColumnWidths } from "@/components/data-table/columns";
import { ReservationLinesTable } from "@/components/warehouse/stock-commitments";
import type { ReservationLineView } from "@/server/services/inventory-reservations.service";
import { formatDate } from "@/lib/date-time/format";
import { DocumentList } from "./document-list";
import {
  RESERVATION_FOR,
  reservationDocuments,
  reservationListHref,
  reservationListPage,
  reservationParsers,
  type ReservationDocument,
  type ReservationListState,
} from "./document-state";

function fmt(value: number) {
  return Number.isInteger(value) ? String(value) : value.toFixed(2).replace(/\.?0+$/, "");
}

/** Reservations (REZ) of the branch: one row per document, its parts beside the list. */
export function ReservationsWorkspace({
  lines,
  canOperate,
  path,
  set,
  layout,
  widths,
  cookie,
  labels,
}: {
  lines: ReservationLineView[];
  canOperate: boolean;
  path: string;
  set: ColumnSet<string>;
  layout: ColumnLayout;
  widths: ColumnWidths;
  cookie: string;
  labels: Record<string, string>;
}) {
  const t = useTranslations("modules.warehouse.documentLists.reservations");
  const tc = useTranslations("modules.warehouse.stockCommitments");
  const [state] = useQueryStates(reservationParsers);
  const all = useMemo(() => reservationDocuments(lines), [lines]);
  const page = useMemo(() => reservationListPage(all, state), [all, state]);
  const href = useCallback(
    (patch: Partial<ReservationListState>) => reservationListHref(path, state, patch),
    [path, state]
  );
  const filtered = state.q.trim().length > 0 || state.dla.length > 0;

  return (
    <DocumentList<ReservationDocument, ReservationListState>
      page={page}
      all={all}
      state={state}
      href={href}
      parsers={reservationParsers}
      fields={[
        {
          kind: "list",
          id: "dla",
          label: t("filters.for"),
          options: RESERVATION_FOR.map((value) => ({ value, label: t(`for.${value}`) })),
        },
      ]}
      search={labels.search}
      sorts={{ parts: "parts", quantity: "quantity", created_at: "created_at" }}
      pinnedSort="number"
      rowKey={(doc) => doc.id}
      identity={(doc) => (
        <span className="block min-w-0 truncate font-mono text-[13px] font-medium">
          {doc.number}
        </span>
      )}
      value={(doc, id) => {
        switch (id) {
          case "for":
            return doc.target ? (
              <span className="font-mono text-xs">{doc.target}</span>
            ) : (
              <span className="text-muted-foreground">{t("for.none")}</span>
            );
          case "client":
            return doc.clientName ?? <span className="text-muted-foreground">—</span>;
          case "parts":
            return <span className="tabular-nums">{doc.parts}</span>;
          case "quantity":
            return <span className="tabular-nums">{fmt(doc.quantity)}</span>;
          case "in_container":
            return doc.inContainer > 0 ? (
              <span className="tabular-nums">{fmt(doc.inContainer)}</span>
            ) : (
              <span className="text-muted-foreground">—</span>
            );
          default:
            return (
              <span className="text-xs text-muted-foreground">
                {formatDate(doc.createdAt, labels.locale)}
              </span>
            );
        }
      }}
      set={set}
      layout={layout}
      widths={widths}
      cookie={cookie}
      labels={labels}
      title={t("title")}
      empty={filtered ? labels.emptyFiltered : t("empty")}
      panelTitle={(doc) => doc?.number ?? labels.notFound}
      panelActions={(doc) =>
        doc.repairOrderId ? (
          <Button asChild size="sm" variant="outline">
            <Link
              href={{ pathname: "/dashboard/workshop/[id]", params: { id: doc.repairOrderId } }}
            >
              {tc("reservations.openOrder")}
            </Link>
          </Button>
        ) : null
      }
      panel={(doc) => (
        <div className="grid gap-3 p-4">
          <dl className="grid gap-3 text-sm sm:grid-cols-3">
            <div>
              <dt className="text-xs text-muted-foreground">{labels.column_for}</dt>
              <dd className="font-mono text-xs">{doc.target ?? t("for.none")}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">{labels.column_client}</dt>
              <dd>{doc.clientName ?? "—"}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">{labels.column_created_at}</dt>
              <dd>{formatDate(doc.createdAt, labels.locale)}</dd>
            </div>
          </dl>
          <ReservationLinesTable
            lines={doc.lines}
            canOperate={canOperate}
            showOrder={false}
            showNumber={false}
          />
        </div>
      )}
      testId="reservations-list"
    />
  );
}
