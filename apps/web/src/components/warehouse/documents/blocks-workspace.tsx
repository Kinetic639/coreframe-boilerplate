"use client";

import { useCallback, useMemo } from "react";
import { useQueryStates } from "nuqs";
import { useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";
import type { ColumnLayout, ColumnSet, ColumnWidths } from "@/components/data-table/columns";
import { BlockLinesTable } from "@/components/warehouse/stock-commitments";
import type { BlockLineView, BlockReasonCode } from "@/server/services/inventory-blocks.service";
import { formatDate } from "@/lib/date-time/format";
import { DocumentList } from "./document-list";
import {
  BLOCK_REASONS,
  blockDocuments,
  blockListHref,
  blockListPage,
  blockParsers,
  type BlockDocument,
  type BlockListState,
} from "./document-state";

function fmt(value: number) {
  return Number.isInteger(value) ? String(value) : value.toFixed(2).replace(/\.?0+$/, "");
}

/** Blocks (BLK) of the branch: one row per document, its parts beside the list. */
export function BlocksWorkspace({
  lines,
  canOperate,
  branchId,
  path,
  set,
  layout,
  widths,
  cookie,
  labels,
}: {
  lines: BlockLineView[];
  canOperate: boolean;
  branchId: string;
  path: string;
  set: ColumnSet<string>;
  layout: ColumnLayout;
  widths: ColumnWidths;
  cookie: string;
  labels: Record<string, string>;
}) {
  const t = useTranslations("modules.warehouse.documentLists.blocks");
  const tc = useTranslations("modules.warehouse.stockCommitments");
  const reason = useCallback((code: BlockReasonCode) => tc(`reasons.${code}`), [tc]);
  const [state] = useQueryStates(blockParsers);
  const all = useMemo(() => blockDocuments(lines), [lines]);
  const page = useMemo(() => blockListPage(all, state, reason), [all, state, reason]);
  const href = useCallback(
    (patch: Partial<BlockListState>) => blockListHref(path, state, patch),
    [path, state]
  );
  const filtered = state.q.trim().length > 0 || state.powod.length > 0;

  return (
    <DocumentList<BlockDocument, BlockListState>
      page={page}
      all={all}
      state={state}
      href={href}
      parsers={blockParsers}
      fields={[
        {
          kind: "list",
          id: "powod",
          label: t("filters.reason"),
          options: BLOCK_REASONS.map((value) => ({ value, label: reason(value) })),
        },
      ]}
      search={labels.search}
      sorts={{ reason: "reason", parts: "parts", quantity: "quantity", created_at: "created_at" }}
      pinnedSort="number"
      rowKey={(doc) => doc.id}
      identity={(doc) => (
        <span className="block min-w-0 truncate font-mono text-[13px] font-medium">
          {doc.number}
        </span>
      )}
      badge={(doc) => <Badge variant="outline">{reason(doc.reason)}</Badge>}
      cardHidden={["reason"]}
      value={(doc, id) => {
        switch (id) {
          case "reason":
            return <Badge variant="outline">{reason(doc.reason)}</Badge>;
          case "reference":
            return doc.reference ? (
              <span className="font-mono text-xs">{doc.reference}</span>
            ) : (
              <span className="text-muted-foreground">—</span>
            );
          case "description":
            return doc.description ? (
              <span className="text-muted-foreground">{doc.description}</span>
            ) : (
              <span className="text-muted-foreground">—</span>
            );
          case "parts":
            return <span className="tabular-nums">{doc.parts}</span>;
          case "quantity":
            return <span className="tabular-nums">{fmt(doc.quantity)}</span>;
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
      panel={(doc) => (
        <div className="grid gap-3 p-4">
          <dl className="grid gap-3 text-sm sm:grid-cols-3">
            <div>
              <dt className="text-xs text-muted-foreground">{labels.column_reason}</dt>
              <dd>{reason(doc.reason)}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">{labels.column_reference}</dt>
              <dd className="font-mono text-xs">{doc.reference ?? "—"}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">{labels.column_created_at}</dt>
              <dd>{formatDate(doc.createdAt, labels.locale)}</dd>
            </div>
          </dl>
          {doc.description ? (
            <p className="text-sm text-muted-foreground">{doc.description}</p>
          ) : null}
          <BlockLinesTable
            lines={doc.lines}
            canOperate={canOperate}
            branchId={branchId}
            showNumber={false}
            showReason={false}
          />
        </div>
      )}
      testId="blocks-list"
    />
  );
}
