"use client";

import { useRef, useState, type DragEvent } from "react";
import { useTranslations } from "next-intl";
import {
  AlertTriangle,
  CheckCircle2,
  FileSpreadsheet,
  Loader2,
  Upload,
  XCircle,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { daysSince, plDate, plDateTime, plInt, plMoney } from "./format";
import { ListHeader, TD, TH } from "./ui";
import { useNdcImport, type ImportStep, type KomboOverview } from "./use-kombo";

const ACCEPT = ".xlsx,.xlsm,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

export function ImportsView({
  orgId,
  overview,
  canImport,
}: {
  orgId: string;
  overview: KomboOverview;
  canImport: boolean;
}) {
  return (
    <div className="flex flex-col gap-3">
      <div className="grid gap-3 lg:grid-cols-[1fr_360px]">
        <UploadCard orgId={orgId} canImport={canImport} />
        <DataState overview={overview} />
      </div>
      <ImportHistory overview={overview} />
    </div>
  );
}

function UploadCard({ orgId, canImport }: { orgId: string; canImport: boolean }) {
  const t = useTranslations("modules.tools.kombo.upload");
  const input = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const { state, run, busy } = useNdcImport(orgId);
  const disabled = !canImport || busy;

  function pick(files: FileList | null) {
    const file = files?.[0];
    if (file && !disabled) void run(file);
  }

  function onDrop(e: DragEvent) {
    e.preventDefault();
    setDragging(false);
    pick(e.dataTransfer.files);
  }

  return (
    <section className="rounded-lg border bg-background p-4">
      <div className="flex flex-wrap items-center justify-between gap-1">
        <h2 className="text-base font-semibold">{t("title")}</h2>
        <span className="text-xs text-muted-foreground">{t("hint")}</span>
      </div>
      <div
        onDragOver={(e) => {
          e.preventDefault();
          if (!disabled) setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        className={`mt-3 flex flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed px-6 py-8 text-center transition-colors ${
          dragging
            ? "border-primary bg-[var(--primary-soft)]"
            : "border-[var(--border)] bg-[var(--surface-subtle)]"
        } ${disabled && !busy ? "opacity-60" : ""}`}
      >
        <Upload className="size-6 text-muted-foreground" aria-hidden />
        <div className="text-sm font-medium">{t("drop")}</div>
        <div className="text-xs text-muted-foreground">{t("dropHint")}</div>
        <div className="mt-1">
          <Button size="sm" disabled={disabled} onClick={() => input.current?.click()}>
            {t("choose")}
          </Button>
          <input
            ref={input}
            type="file"
            accept={ACCEPT}
            className="hidden"
            onChange={(e) => {
              pick(e.target.files);
              e.target.value = "";
            }}
          />
        </div>
        {!canImport && <div className="text-xs text-muted-foreground">{t("noPermission")}</div>}
      </div>
      <ImportProgress state={state} />
    </section>
  );
}

function ImportProgress({ state }: { state: ImportStep }) {
  const t = useTranslations("modules.tools.kombo.upload");
  if (state.step === "idle") return null;

  const stats = "stats" in state ? state.stats : null;
  let pct = 5;
  let label = "";
  switch (state.step) {
    case "hashing":
    case "parsing":
    case "starting":
    case "finishing":
      pct = { hashing: 5, parsing: 20, starting: 35, finishing: 92 }[state.step];
      label = t(`steps.${state.step}`);
      break;
    case "uploading":
      pct = 40 + Math.round((state.done / Math.max(state.total, 1)) * 50);
      label = t("steps.uploading", { done: state.done + 1, total: state.total });
      break;
    default:
      pct = 100;
  }

  return (
    <div className="mt-4 rounded-md border p-3" aria-live="polite">
      <div className="flex items-center justify-between gap-2 text-sm">
        <span className="inline-flex min-w-0 items-center gap-1.5 font-medium">
          <FileSpreadsheet className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          <span className="truncate">{state.fileName}</span>
        </span>
        {label && (
          <span className="inline-flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
            <Loader2 className="size-3 animate-spin" aria-hidden />
            {label}
          </span>
        )}
      </div>
      {label && (
        <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted">
          <div
            className="h-full rounded-full bg-primary transition-[width]"
            style={{ width: `${pct}%` }}
          />
        </div>
      )}
      {stats && (
        <div className="mt-2 grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
          {(
            [
              ["rows", plInt(stats.rows)],
              ["parts", plInt(stats.parts)],
              ["value", plMoney(stats.value)],
              ["date", plDate(stats.dataDate)],
            ] as const
          ).map(([k, v]) => (
            <div key={k}>
              <div className="text-muted-foreground">{t(`stats.${k}`)}</div>
              <div className="font-medium tabular-nums">{v}</div>
            </div>
          ))}
        </div>
      )}
      <ImportResult state={state} />
    </div>
  );
}

function ImportResult({ state }: { state: ImportStep }) {
  const t = useTranslations("modules.tools.kombo.upload");
  if (state.step === "done") {
    const s = state.summary;
    return (
      <div className="mt-3 flex items-start gap-2 rounded-md bg-emerald-50 p-3 text-sm text-emerald-900 dark:bg-emerald-500/10 dark:text-emerald-200">
        <CheckCircle2 className="mt-0.5 size-4 shrink-0" aria-hidden />
        <div>
          {t("doneSummary", {
            date: plDate(s.data_date),
            lots: plInt(s.lots),
            parts: plInt(s.parts),
          })}
          {s.previous_import_id && (
            <div className="text-xs opacity-80">
              {t("doneChanges", { out: plInt(s.qty_out), in: plInt(s.qty_in) })}
            </div>
          )}
          {state.stats.skipped > 0 && (
            <div className="text-xs opacity-80">
              {t("skippedRows", { count: state.stats.skipped })}
            </div>
          )}
        </div>
      </div>
    );
  }
  if (state.step === "duplicate" || state.step === "older") {
    return (
      <div className="mt-3 flex items-start gap-2 rounded-md border p-3 text-sm">
        <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
        {state.step === "duplicate"
          ? t("duplicate", { date: plDate(state.dataDate) })
          : t("older", { date: plDate(state.latestDate) })}
      </div>
    );
  }
  if (state.step === "error") {
    const known = [
      "no_sheet",
      "no_header",
      "missing_columns",
      "no_rows",
      "no_date",
      "read_failed",
      "unauthorized",
      "older_than_latest",
      "already_imported",
    ];
    const code = known.includes(state.code) ? state.code : "unexpected";
    return (
      <div className="mt-3 flex items-start gap-2 rounded-md bg-[var(--danger-soft)] p-3 text-sm text-[var(--danger)]">
        <XCircle className="mt-0.5 size-4 shrink-0" aria-hidden />
        {t(`errors.${code}`, { columns: (state.missing ?? []).join(", ") })}
      </div>
    );
  }
  return null;
}

function DataState({ overview }: { overview: KomboOverview }) {
  const t = useTranslations("modules.tools.kombo.state");
  const latest = overview.imports.find((i) => i.status === "done");
  const doneCount = overview.imports.filter((i) => i.status === "done").length;
  const staleAfter = overview.settings.stale_after_days;
  const age = latest ? daysSince(latest.data_date) : null;
  const stale = age !== null && age > staleAfter;

  return (
    <section className="flex flex-col gap-3 rounded-lg border bg-background p-4">
      <h2 className="text-base font-semibold">{t("title")}</h2>
      {!latest ? (
        <div className="flex items-start gap-2 rounded-md border p-3 text-sm">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
          {t("empty")}
        </div>
      ) : stale ? (
        <div className="flex items-start gap-2 rounded-md bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
          <div>
            {t("staleTitle", { days: age ?? 0 })}
            <div className="text-xs opacity-80">{t("staleHint")}</div>
          </div>
        </div>
      ) : (
        <div className="flex items-start gap-2 rounded-md bg-emerald-50 p-3 text-sm text-emerald-900 dark:bg-emerald-500/10 dark:text-emerald-200">
          <CheckCircle2 className="mt-0.5 size-4 shrink-0" aria-hidden />
          <div>
            {t("fresh", {
              date: plDate(latest.data_date),
              at: plDateTime(latest.finished_at ?? latest.created_at),
            })}
            <div className="text-xs opacity-80">{t("warnAfter", { days: staleAfter })}</div>
          </div>
        </div>
      )}
      {doneCount > 0 && (
        <div className="text-xs text-muted-foreground">{t("history", { count: doneCount })}</div>
      )}
    </section>
  );
}

function ImportHistory({ overview }: { overview: KomboOverview }) {
  const t = useTranslations("modules.tools.kombo.history");
  const rows = overview.imports;
  return (
    <section
      className="dt-list-view flex min-w-0 flex-col overflow-hidden rounded-lg border bg-background"
      style={{ height: "auto", minHeight: 0 }}
    >
      <ListHeader title={t("title")} count={rows.length} />
      <div className="overflow-auto bg-[var(--surface)]">
        <table className="w-full min-w-[760px] table-fixed border-separate border-spacing-0 text-[0.8125rem] leading-5">
          <colgroup>
            <col style={{ width: "30%" }} />
            <col style={{ width: "12%" }} />
            <col style={{ width: "10%" }} />
            <col style={{ width: "18%" }} />
            <col style={{ width: "16%" }} />
            <col style={{ width: "14%" }} />
          </colgroup>
          <thead>
            <tr>
              {(["file", "date", "lots", "changes", "by", "status"] as const).map((h) => (
                <th key={h} scope="col" className={`${TH} ${h === "file" ? "pl-3" : ""}`}>
                  {t(h)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={6} className={`${TD} text-center text-muted-foreground`}>
                  {t("empty")}
                </td>
              </tr>
            )}
            {rows.map((r) => (
              <tr key={r.id} className="hover:bg-[var(--surface-subtle)]">
                <td className={`${TD} pl-3`} title={r.file_name}>
                  <span className="inline-flex max-w-full items-center gap-1.5">
                    <FileSpreadsheet
                      className="size-3.5 shrink-0 text-muted-foreground"
                      aria-hidden
                    />
                    <span className="truncate">{r.file_name}</span>
                  </span>
                </td>
                <td className={`${TD} tabular-nums`}>{plDate(r.data_date)}</td>
                <td className={`${TD} tabular-nums`}>
                  {r.lots_count == null ? "—" : plInt(r.lots_count)}
                </td>
                <td className={`${TD} tabular-nums`}>
                  <span className="font-mono text-xs">
                    {r.qty_out == null || r.qty_in == null
                      ? "—"
                      : `−${plInt(r.qty_out)} / +${plInt(r.qty_in)}`}
                  </span>
                </td>
                <td className={TD}>{r.created_by_name ?? "—"}</td>
                <td className={TD}>
                  <Badge
                    variant={r.status === "done" ? "secondary" : "outline"}
                    className={`font-medium ${r.status === "failed" ? "text-[var(--danger)]" : ""}`}
                  >
                    {t(`statuses.${r.status}`)}
                  </Badge>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
