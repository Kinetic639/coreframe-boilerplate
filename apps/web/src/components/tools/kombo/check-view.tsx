"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { toast } from "react-toastify";
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  ClipboardPaste,
  Clock,
  Copy,
  FileSpreadsheet,
  Filter,
  Loader2,
  Mail,
  Phone,
  Search,
  Send,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import {
  KOMBO_STATUS_ORDER,
  bestLot,
  buildCheckRows,
  checkRowsToTsv,
  countStatuses,
  otherLots,
  type CheckRow,
} from "@/lib/tools/kombo/check";
import { normalizePartNumber, parsePastedNumbers } from "@/lib/tools/kombo/normalize";
import type {
  GroupStockLot,
  GroupStockRule,
  KomboStatus,
  OrderLine,
} from "@/lib/tools/kombo/types";
import { shortWarehouse, type RequestItem } from "@/lib/tools/kombo/requests";
import type { GroupStockBranchContact } from "@/server/services/group-stock.service";
import { RequestDialog } from "./request-dialog";
import { plDate, plInt, plMoney } from "./format";
import { ListHeader, TD, TH } from "./ui";
import { useBranchCard, useKomboSearch } from "./use-kombo";

/** The order being checked: lines and where they came from. */
export interface KomboOrder {
  lines: OrderLine[];
  /** File name, or null when the numbers were pasted */
  fileName: string | null;
}

export const STATUS_CLASS: Record<KomboStatus, string> = {
  rejects: "border-transparent bg-[var(--danger-soft)] text-[var(--danger)]",
  aging: "border-transparent bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300",
  in_group: "border-transparent bg-secondary text-secondary-foreground",
  own: "border-transparent bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300",
  none: "text-muted-foreground",
};

/** Lines from pasted text: one number per line, no quantities. */
export function linesFromText(text: string): OrderLine[] {
  return parsePastedNumbers(text).map((partNumber) => ({
    partNumber,
    qty: null,
    importerQty: null,
    name: null,
  }));
}

function StatusBadge({ status, compact }: { status: KomboStatus; compact?: boolean }) {
  const t = useTranslations("modules.tools.kombo.check.status");
  return (
    <Badge
      variant="outline"
      className={`shrink-0 whitespace-nowrap ${STATUS_CLASS[status]} ${compact ? "px-1.5 text-[11px]" : ""}`}
    >
      {t(status)}
    </Badge>
  );
}

function Days({ days, rule }: { days: number; rule: GroupStockRule }) {
  const cls =
    days >= rule.reject_min_days
      ? "font-semibold text-[var(--danger)]"
      : days >= rule.warn_days
        ? "font-medium text-amber-700 dark:text-amber-300"
        : "";
  return <span className={`tabular-nums ${cls}`}>{days}</span>;
}

export { shortWarehouse };

/* ------------------------------------------------------------------ */

export function CheckView({
  orgId,
  order,
  onOrder,
  canRequest,
  ourLocation,
}: {
  orgId: string;
  order: KomboOrder | null;
  onOrder: (order: KomboOrder | null) => void;
  /** kombo.import: requests are saved */
  canRequest: boolean;
  /** Our own branch, for the e-mail text */
  ourLocation: string | null;
}) {
  const t = useTranslations("modules.tools.kombo.check");
  const [pasteOpen, setPasteOpen] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const [reading, setReading] = useState(false);

  async function readFile(file: File) {
    setReading(true);
    try {
      const { readOrderWorkbook } = await import("@/lib/tools/kombo/read-workbook");
      const result = await readOrderWorkbook(await file.arrayBuffer());
      if (!result.ok) {
        toast.error(t(`fileErrors.${(result as { code: string }).code}`));
        return;
      }
      onOrder({ lines: (result as { lines: OrderLine[] }).lines, fileName: file.name });
    } catch {
      toast.error(t("fileErrors.read_failed"));
    } finally {
      setReading(false);
    }
  }

  const actions = (
    <>
      <Button variant="outline" size="sm" onClick={() => setPasteOpen(true)}>
        <ClipboardPaste className="mr-1.5 size-4" aria-hidden />
        {t("paste")}
      </Button>
      <Button size="sm" disabled={reading} onClick={() => fileInput.current?.click()}>
        {reading ? (
          <Loader2 className="mr-1.5 size-4 animate-spin" aria-hidden />
        ) : (
          <FileSpreadsheet className="mr-1.5 size-4" aria-hidden />
        )}
        {t("file")}
      </Button>
      <input
        ref={fileInput}
        type="file"
        accept=".xlsx,.xls,.xlsm,.csv"
        className="hidden"
        aria-label={t("file")}
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void readFile(file);
        }}
      />
    </>
  );

  return (
    <>
      {order ? (
        <Results
          orgId={orgId}
          order={order}
          actions={actions}
          onClear={() => onOrder(null)}
          canRequest={canRequest}
          ourLocation={ourLocation}
        />
      ) : (
        <EmptyState actions={actions} onLines={(lines) => onOrder({ lines, fileName: null })} />
      )}
      <PasteDialog
        open={pasteOpen}
        onOpenChange={setPasteOpen}
        onLines={(lines) => {
          onOrder({ lines, fileName: null });
          setPasteOpen(false);
        }}
      />
    </>
  );
}

function EmptyState({
  actions,
  onLines,
}: {
  actions: ReactNode;
  onLines: (lines: OrderLine[]) => void;
}) {
  const t = useTranslations("modules.tools.kombo.check");
  const [text, setText] = useState("");
  const lines = linesFromText(text);
  return (
    <section className="flex flex-col rounded-lg border bg-background">
      <ListHeader title={t("title")}>{actions}</ListHeader>
      <form
        className="flex flex-col gap-3 p-3 md:p-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (lines.length) onLines(lines);
        }}
      >
        <p className="text-sm text-muted-foreground">{t("emptyHint")}</p>
        <Textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={t("pastePlaceholder")}
          aria-label={t("pasteLabel")}
          className="min-h-28 font-mono text-sm"
        />
        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" disabled={!lines.length}>
            <Search className="mr-1.5 size-4" aria-hidden />
            {t("check", { count: lines.length })}
          </Button>
          <span className="text-xs text-muted-foreground">{t("fileHint")}</span>
        </div>
      </form>
    </section>
  );
}

function PasteDialog({
  open,
  onOpenChange,
  onLines,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onLines: (lines: OrderLine[]) => void;
}) {
  const t = useTranslations("modules.tools.kombo.check");
  const [text, setText] = useState("");
  const lines = linesFromText(text);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("pasteTitle")}</DialogTitle>
          <DialogDescription>{t("pasteHint")}</DialogDescription>
        </DialogHeader>
        <Textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={t("pastePlaceholder")}
          aria-label={t("pasteLabel")}
          className="min-h-48 font-mono text-sm"
          autoFocus
        />
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t("cancel")}
          </Button>
          <Button
            disabled={!lines.length}
            onClick={() => {
              onLines(lines);
              setText("");
            }}
          >
            {t("check", { count: lines.length })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* ------------------------------------------------------------------ */

function Results({
  orgId,
  order,
  actions,
  onClear,
  canRequest,
  ourLocation,
}: {
  orgId: string;
  order: KomboOrder;
  actions: ReactNode;
  onClear: () => void;
  canRequest: boolean;
  ourLocation: string | null;
}) {
  const t = useTranslations("modules.tools.kombo.check");
  const tStatus = useTranslations("modules.tools.kombo.check.status");
  const numbers = useMemo(() => order.lines.map((l) => l.partNumber), [order]);
  const { data, isLoading, isError, refetch } = useKomboSearch(orgId, numbers);
  const [filter, setFilter] = useState<KomboStatus | null>(null);
  const [query, setQuery] = useState("");
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [requestItems, setRequestItems] = useState<RequestItem[] | null>(null);

  const rows = useMemo(
    () => (data ? buildCheckRows(order.lines, data.items, data.rule) : []),
    [data, order]
  );
  const counts = countStatuses(rows);
  const q = normalizePartNumber(query);
  const visible = rows.filter(
    (r) =>
      (!filter || r.status === filter) &&
      (!q || r.key.includes(q) || (r.name ?? "").toUpperCase().includes(query.trim().toUpperCase()))
  );
  const selected = rows.find((r) => r.key === selectedKey) ?? null;
  const checkedRows = rows.filter((r) => checked.has(r.key));
  const branches = new Set(
    checkedRows.flatMap((r) => r.sources.map((s) => s.lot.location ?? s.lot.warehouse))
  ).size;
  const checkedItems: RequestItem[] = checkedRows.flatMap((r) =>
    r.sources.map((src) => ({ number: r.number, name: r.name, qty: src.qty, lot: src.lot }))
  );
  const onRequest = canRequest ? (items: RequestItem[]) => setRequestItems(items) : null;
  const allVisibleChecked = visible.length > 0 && visible.every((r) => checked.has(r.key));

  function toggle(key: string) {
    setChecked((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  async function copy() {
    const list = checkedRows.length ? checkedRows : visible;
    const tsv = checkRowsToTsv(list, {
      header: [
        t("cols.number"),
        t("cols.name"),
        t("cols.qty"),
        t("cols.status"),
        t("cols.branch"),
        t("detail.warehouse"),
        t("detail.lot"),
        t("cols.days"),
        t("copyQty"),
      ],
      status: Object.fromEntries(KOMBO_STATUS_ORDER.map((s) => [s, tStatus(s)])) as Record<
        KomboStatus,
        string
      >,
    });
    try {
      await navigator.clipboard.writeText(tsv);
      toast.success(t("copied", { count: list.length }));
    } catch {
      toast.error(t("copyFailed"));
    }
  }

  const rule = data?.rule;

  return (
    <>
      <section className="dt-list-view flex min-w-0 flex-col overflow-hidden rounded-lg border bg-background max-md:!h-auto">
        <ListHeader title={t("title")} count={t("count", { count: rows.length || numbers.length })}>
          <Button variant="ghost" size="sm" onClick={onClear}>
            <X className="mr-1 size-4" aria-hidden />
            {t("clear")}
          </Button>
          {actions}
        </ListHeader>

        <div className="flex min-h-9 flex-wrap items-center gap-1.5 border-b border-[var(--border)] px-2 py-1.5">
          <span className="hidden size-7 place-items-center rounded-[5px] text-[var(--text-muted)] md:inline-grid">
            <Filter className="size-4" aria-hidden />
          </span>
          <div className="flex max-w-full gap-1.5 overflow-x-auto">
            {KOMBO_STATUS_ORDER.map((s) => (
              <button
                key={s}
                type="button"
                aria-pressed={filter === s}
                onClick={() => setFilter(filter === s ? null : s)}
                className={`inline-flex h-7 shrink-0 items-center gap-1.5 rounded-[5px] border px-2 text-[0.78rem] ${
                  filter === s
                    ? "border-[var(--primary)] bg-[var(--primary-soft)] text-foreground"
                    : s === "rejects" && counts.rejects > 0
                      ? "border-[var(--danger)]/30 bg-[var(--danger-soft)] text-[var(--danger)]"
                      : "border-[var(--border)] text-[var(--text-muted)]"
                }`}
              >
                {tStatus(s)}
                <b className="tabular-nums">{counts[s]}</b>
              </button>
            ))}
          </div>
          {rule && (
            <span className="ml-1 text-xs text-muted-foreground">
              {[
                order.fileName,
                t("rule", {
                  days: rule.reject_min_days,
                  value: plMoney(rule.reject_min_value),
                }),
                data?.import ? t("dataFrom", { date: plDate(data.import.data_date) }) : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            </span>
          )}
          <label className="ml-auto inline-flex h-7 w-full items-center gap-1 rounded-[5px] border border-[var(--border)] px-1.5 text-[var(--text-muted)] md:w-48">
            <Search className="size-4 shrink-0" aria-hidden />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t("search")}
              aria-label={t("search")}
              className="h-full min-w-0 flex-1 bg-transparent text-[0.8125rem] text-foreground outline-none"
            />
          </label>
        </div>

        {data?.import === null && (
          <div className="border-b px-3 py-2 text-sm text-amber-800 dark:text-amber-300">
            {t("noData")}
          </div>
        )}
        {data?.import?.stale && (
          <div className="border-b px-3 py-2 text-sm text-amber-800 dark:text-amber-300">
            {t("staleData", { date: plDate(data.import.data_date) })}
          </div>
        )}

        {isLoading ? (
          <div className="flex flex-1 items-center justify-center p-10 text-muted-foreground">
            <Loader2 className="size-5 animate-spin" aria-hidden />
          </div>
        ) : isError || !rule ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 p-10 text-sm">
            <span className="text-[var(--danger)]">{t("searchError")}</span>
            <Button variant="outline" size="sm" onClick={() => void refetch()}>
              {t("retry")}
            </Button>
          </div>
        ) : (
          <div className="flex min-h-0 min-w-0 flex-1">
            {/* phone: cards */}
            <ul className="flex-1 md:hidden">
              {visible.map((r) => (
                <li key={r.key} className="border-b last:border-b-0">
                  <button
                    type="button"
                    onClick={() => setSelectedKey(r.key)}
                    className="flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left"
                  >
                    <span className="min-w-0">
                      <span className="block font-mono text-sm font-medium">{r.number}</span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {[r.name, r.qty ? t("qtyShort", { qty: r.qty }) : null]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    </span>
                    <StatusBadge status={r.status} />
                  </button>
                </li>
              ))}
              {!visible.length && (
                <li className="px-3 py-6 text-center text-sm text-muted-foreground">
                  {t("nothing")}
                </li>
              )}
            </ul>

            {/* desktop: table */}
            <div className="hidden min-w-0 flex-1 overflow-auto bg-[var(--surface)] md:block">
              <table className="w-full min-w-[840px] table-fixed border-separate border-spacing-0 text-[0.8125rem] leading-5 text-[var(--text)]">
                <colgroup>
                  <col style={{ width: 40 }} />
                  <col style={{ width: 124 }} />
                  <col style={{ minWidth: 140 }} />
                  <col style={{ width: 48 }} />
                  <col style={{ width: 52 }} />
                  <col style={{ width: 140 }} />
                  <col style={{ width: 180 }} />
                  <col style={{ width: 48 }} />
                  <col style={{ width: 52 }} />
                </colgroup>
                <thead>
                  <tr>
                    <th className={`${TH} pl-3`} scope="col">
                      <input
                        type="checkbox"
                        aria-label={t("checkAll")}
                        className="size-3.5 accent-[var(--primary)]"
                        checked={allVisibleChecked}
                        onChange={() =>
                          setChecked((prev) => {
                            const next = new Set(prev);
                            for (const r of visible) {
                              if (allVisibleChecked) next.delete(r.key);
                              else next.add(r.key);
                            }
                            return next;
                          })
                        }
                      />
                    </th>
                    <th className={TH} scope="col">
                      {t("cols.number")}
                    </th>
                    <th className={TH} scope="col">
                      {t("cols.name")}
                    </th>
                    <th className={TH} scope="col">
                      {t("cols.qty")}
                    </th>
                    <th className={TH} scope="col" title={t("cols.importerTitle")}>
                      {t("cols.importer")}
                    </th>
                    <th className={TH} scope="col">
                      {t("cols.status")}
                    </th>
                    <th className={TH} scope="col">
                      {t("cols.source")}
                    </th>
                    <th className={TH} scope="col">
                      {t("cols.days")}
                    </th>
                    <th className={TH} scope="col" title={t("cols.branchesTitle")}>
                      {t("cols.branches")}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {visible.map((r) => {
                    const best = bestLot(r);
                    const own = r.status === "own";
                    return (
                      <tr
                        key={r.key}
                        onClick={() => setSelectedKey(r.key)}
                        className={`group cursor-pointer hover:bg-[var(--surface-subtle)] ${
                          r.key === selectedKey ? "bg-[var(--primary-soft)]" : ""
                        }`}
                      >
                        <td className={`${TD} pl-3`} onClick={(e) => e.stopPropagation()}>
                          <input
                            type="checkbox"
                            aria-label={t("checkRow", { number: r.number })}
                            className="size-3.5 accent-[var(--primary)]"
                            checked={checked.has(r.key)}
                            onChange={() => toggle(r.key)}
                          />
                        </td>
                        <td className={TD}>
                          <span className="font-mono text-[13px] font-medium">{r.number}</span>
                        </td>
                        <td className={TD} title={r.name ?? undefined}>
                          {r.name ?? <span className="text-muted-foreground">—</span>}
                        </td>
                        <td className={`${TD} tabular-nums`}>{r.qty ?? "—"}</td>
                        <td className={`${TD} tabular-nums text-muted-foreground`}>
                          {r.importerQty ?? "—"}
                        </td>
                        <td className={TD}>
                          <StatusBadge status={r.status} compact />
                        </td>
                        <td className={TD}>
                          {own ? (
                            <span className="text-xs text-muted-foreground">
                              {t("ownSource", {
                                warehouse: shortWarehouse(r.ownLots[0]?.warehouse ?? ""),
                                qty: plInt(r.item?.own_qty),
                              })}
                            </span>
                          ) : best ? (
                            <span className="text-xs" title={best.warehouse}>
                              {best.location ?? shortWarehouse(best.warehouse)}
                            </span>
                          ) : (
                            <span className="text-xs text-muted-foreground">—</span>
                          )}
                        </td>
                        <td className={TD}>
                          {r.item?.max_days != null && !own ? (
                            <Days days={r.item.max_days} rule={rule} />
                          ) : (
                            "—"
                          )}
                        </td>
                        <td className={`${TD} tabular-nums text-muted-foreground`}>
                          {r.locations || "—"}
                        </td>
                      </tr>
                    );
                  })}
                  {!visible.length && (
                    <tr>
                      <td colSpan={9} className="px-3 py-6 text-center text-muted-foreground">
                        {t("nothing")}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            {selected && (
              <aside className="hidden w-[400px] shrink-0 flex-col border-l border-[var(--border)] bg-background xl:flex">
                <CheckDetail
                  orgId={orgId}
                  row={selected}
                  rule={rule}
                  onClose={() => setSelectedKey(null)}
                  onRequest={onRequest}
                />
              </aside>
            )}
          </div>
        )}

        <div className="flex min-h-11 shrink-0 flex-wrap items-center gap-2 border-t border-[var(--border)] bg-[var(--primary-soft)] px-3 py-1.5 text-sm">
          {checkedRows.length ? (
            <>
              <span>{t("checked", { count: checkedRows.length })}</span>
              {branches > 0 && (
                <span className="text-muted-foreground">
                  {t("checkedBranches", { count: branches })}
                </span>
              )}
            </>
          ) : (
            <span className="text-muted-foreground">{t("checkHint")}</span>
          )}
          <Button
            size="sm"
            variant="outline"
            className="ml-auto h-8"
            disabled={!rows.length}
            onClick={() => void copy()}
          >
            <Copy className="mr-1.5 size-4" aria-hidden />
            {checkedRows.length ? t("copyChecked") : t("copyAll")}
          </Button>
          {canRequest && (
            <Button
              size="sm"
              className="h-8"
              disabled={!checkedItems.length}
              onClick={() => setRequestItems(checkedItems)}
            >
              <Send className="mr-1.5 size-4" aria-hidden />
              {t("createRequests", { count: branches })}
            </Button>
          )}
        </div>
      </section>

      {/* below xl the detail opens in a sheet */}
      <DetailSheet
        open={!!selected && !!rule}
        onClose={() => setSelectedKey(null)}
        title={selected?.number ?? ""}
      >
        {selected && rule && (
          <CheckDetail
            orgId={orgId}
            row={selected}
            rule={rule}
            onClose={() => setSelectedKey(null)}
            onRequest={onRequest}
          />
        )}
      </DetailSheet>
      <RequestDialog
        orgId={orgId}
        items={requestItems ?? []}
        ourLocation={ourLocation}
        open={!!requestItems}
        onOpenChange={(o) => !o && setRequestItems(null)}
      />
    </>
  );
}

function useMinWidth(px: number): boolean {
  const [match, setMatch] = useState(false);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const mql = window.matchMedia(`(min-width: ${px}px)`);
    const update = () => setMatch(mql.matches);
    update();
    mql.addEventListener("change", update);
    return () => mql.removeEventListener("change", update);
  }, [px]);
  return match;
}

function DetailSheet({
  open,
  onClose,
  title,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
}) {
  // The aside shows the detail on wide screens; the sheet is for the rest.
  const wide = useMinWidth(1280);
  return (
    <Sheet open={open && !wide} onOpenChange={(o) => !o && onClose()}>
      <SheetContent
        side="right"
        className="dt-tokens flex w-full flex-col gap-0 p-0 sm:max-w-md [&>button]:hidden"
      >
        <SheetTitle className="sr-only">{title}</SheetTitle>
        <SheetDescription className="sr-only">{title}</SheetDescription>
        {children}
      </SheetContent>
    </Sheet>
  );
}

/* ------------------------------------------------------------------ */

export function CheckDetail({
  orgId,
  row,
  rule,
  onClose,
  onRequest,
}: {
  orgId: string;
  row: CheckRow;
  rule: GroupStockRule;
  onClose: () => void;
  /** Opens the request window; null without kombo.import (then a plain e-mail) */
  onRequest: ((items: RequestItem[]) => void) | null;
}) {
  const t = useTranslations("modules.tools.kombo.check");
  const lots = otherLots(row);
  return (
    <>
      <div className="flex items-start justify-between gap-2 border-b px-4 py-3">
        <div className="min-w-0">
          <div className="font-mono text-sm font-semibold">{row.number}</div>
          <div className="text-sm text-muted-foreground">
            {[row.name, row.qty ? t("ordering", { qty: row.qty }) : null]
              .filter(Boolean)
              .join(" · ")}
          </div>
          <div className="mt-1.5">
            <StatusBadge status={row.status} />
          </div>
        </div>
        <Button
          variant="ghost"
          size="icon"
          className="size-7"
          onClick={onClose}
          aria-label={t("close")}
        >
          <X className="size-4" aria-hidden />
        </Button>
      </div>
      <p className="border-b px-4 py-2 text-xs text-muted-foreground">
        {t(`explain.${row.status}`, {
          days: rule.reject_min_days,
          value: plMoney(rule.reject_min_value),
          warn: rule.warn_days,
          qty: plInt(row.item?.own_qty),
        })}
      </p>
      <div className="flex-1 overflow-auto">
        {row.ownLots.length > 0 && (
          <div className="border-b px-4 py-3">
            <div className="text-xs font-medium text-muted-foreground">{t("detail.ours")}</div>
            {row.ownLots.map((l) => (
              <div key={`${l.warehouse_id}-${l.doc_number}`} className="mt-1 text-xs">
                {shortWarehouse(l.warehouse)} · {plInt(l.qty)} {t("pcs")} ·{" "}
                <span className="font-mono">{l.doc_number}</span> · {l.days} {t("daysShort")}
              </div>
            ))}
          </div>
        )}
        {lots.map(({ lot, pick }, i) => (
          <LotCard
            key={`${lot.warehouse_id}-${lot.doc_number}-${i}`}
            orgId={orgId}
            row={row}
            lot={lot}
            pick={pick}
            first={i === 0 && pick !== null}
            unavailable={rule.skip_unavailable && pick === null && lot.qty_available === 0}
            rule={rule}
            onRequest={onRequest}
          />
        ))}
      </div>
    </>
  );
}

function pickContact(contacts: GroupStockBranchContact[]): GroupStockBranchContact | null {
  const usable = contacts.filter((c) => !c.reported_at);
  return (
    usable.find((c) => c.is_primary) ??
    usable[0] ??
    contacts.find((c) => c.is_primary) ??
    contacts[0] ??
    null
  );
}

function LotCard({
  orgId,
  row,
  lot,
  pick,
  first,
  unavailable,
  rule,
  onRequest,
}: {
  orgId: string;
  row: CheckRow;
  lot: GroupStockLot;
  pick: number | null;
  first: boolean;
  unavailable: boolean;
  rule: GroupStockRule;
  onRequest: ((items: RequestItem[]) => void) | null;
}) {
  const t = useTranslations("modules.tools.kombo.check");
  const card = useBranchCard(orgId, lot.party_id ?? "", !!lot.party_id);
  const contact = card.data ? pickContact(card.data.contacts) : null;
  const mailto = contact?.email
    ? `mailto:${contact.email}?subject=${encodeURIComponent(
        t("mail.subject", { number: row.number })
      )}&body=${encodeURIComponent(
        t("mail.body", {
          number: row.number,
          name: row.name ?? "",
          qty: pick ?? row.qty ?? 1,
          warehouse: lot.warehouse,
          lot: lot.doc_number,
        })
      )}`
    : null;

  return (
    <div className="border-b px-4 py-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <Building2 className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          <span className="truncate text-sm font-medium">
            {lot.location ?? shortWarehouse(lot.warehouse)}
          </span>
          {first && (
            <Badge variant="outline" className="h-5 px-1.5 text-[10px]">
              {t("detail.recommended")}
            </Badge>
          )}
        </div>
        <span className="text-xs">
          <Days days={lot.days} rule={rule} /> {t("daysShort")}
        </span>
      </div>
      <div className="mt-1 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
        <span>{t("detail.warehouse")}</span>
        <span className="truncate text-foreground" title={lot.warehouse}>
          {shortWarehouse(lot.warehouse)}
        </span>
        <span>{t("detail.lot")}</span>
        <span className="font-mono">
          {lot.doc_number} · {plDate(lot.doc_date)}
        </span>
        <span>{t("detail.qty")}</span>
        <span className="text-foreground">
          {plInt(lot.qty)} {t("pcs")}
          {lot.qty_available !== null &&
            ` (${t("detail.available", { qty: plInt(lot.qty_available) })})`}
          {" · "}
          {plMoney(lot.value)}
          {lot.blocks && <span className="ml-1.5 text-[var(--danger)]">{t("detail.blocks")}</span>}
          {unavailable && (
            <span className="ml-1.5 text-muted-foreground">{t("detail.unavailable")}</span>
          )}
        </span>
        {pick !== null && (
          <>
            <span>{t("detail.take")}</span>
            <span className="text-foreground">
              {plInt(pick)} {t("pcs")}
            </span>
          </>
        )}
        <span>{t("detail.contact")}</span>
        <span className="flex flex-wrap items-center gap-x-2 text-foreground">
          {!lot.party_id ? (
            <span className="text-muted-foreground">{t("detail.noBranch")}</span>
          ) : card.isLoading ? (
            <Loader2 className="size-3 animate-spin text-muted-foreground" aria-hidden />
          ) : contact ? (
            <>
              <span>{contact.display_name}</span>
              <ContactState contact={contact} />
            </>
          ) : (
            <span className="text-muted-foreground">{t("detail.noContact")}</span>
          )}
        </span>
      </div>
      {(onRequest || mailto || contact?.phone) && (
        <div className="mt-2 grid grid-cols-2 gap-1.5 md:flex">
          {onRequest ? (
            <Button
              size="sm"
              variant={first ? "default" : "outline"}
              className="h-8 md:h-7"
              onClick={() =>
                onRequest([{ number: row.number, name: row.name, qty: pick ?? row.qty ?? 1, lot }])
              }
            >
              <Mail className="mr-1 size-3.5" aria-hidden />
              {t("detail.request")}
            </Button>
          ) : (
            mailto && (
              <Button
                asChild
                size="sm"
                variant={first ? "default" : "outline"}
                className="h-8 md:h-7"
              >
                <a href={mailto}>
                  <Mail className="mr-1 size-3.5" aria-hidden />
                  {t("detail.request")}
                </a>
              </Button>
            )
          )}
          {contact?.phone && (
            <Button asChild size="sm" variant="ghost" className="h-8 md:h-7">
              <a href={`tel:${contact.phone.replace(/[^\d+]/g, "")}`}>
                <Phone className="mr-1 size-3.5" aria-hidden />
                {contact.phone}
              </a>
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

function ContactState({ contact: c }: { contact: GroupStockBranchContact }) {
  const t = useTranslations("modules.tools.kombo.branch");
  if (c.reported_at)
    return (
      <span
        className="inline-flex items-center gap-0.5 text-amber-700 dark:text-amber-300"
        title={c.report_reason ?? undefined}
      >
        <AlertTriangle className="size-3" aria-hidden />{" "}
        {t("reported", { date: plDate(c.reported_at) })}
      </span>
    );
  if (c.verified_at)
    return (
      <span className="inline-flex items-center gap-0.5 text-emerald-700 dark:text-emerald-300">
        <CheckCircle2 className="size-3" aria-hidden />{" "}
        {t("verified", { date: plDate(c.verified_at) })}
      </span>
    );
  return (
    <span className="inline-flex items-center gap-0.5 text-muted-foreground">
      <Clock className="size-3" aria-hidden /> {t("notChecked")}
    </span>
  );
}
