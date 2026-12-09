"use client";

import { useId, useRef, useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { toast } from "react-toastify";
import { Download, FileUp, Loader2 } from "lucide-react";
import {
  exportCrmContactsCsvAction,
  exportCrmPartiesCsvAction,
  importCrmContactsAction,
  importCrmPartiesAction,
  previewCrmContactsImportAction,
  previewCrmPartiesImportAction,
  type CrmImportResult,
} from "@/app/actions/crm";
import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/forms/record-form-parts";
import { CRM_CONTACT_CSV_COLUMNS, CRM_PARTY_CSV_COLUMNS, toCrmCsv } from "@/lib/crm/csv";
import { downloadText } from "../../contacts/_components/contact-card";
import type { CrmSettingsPermissions } from "./crm-settings-client";

type Kind = "parties" | "contacts";
type Mode = "skip" | "update";

const MAX_FILE = 5 * 1024 * 1024;
const SHOWN_ERRORS = 20;

/** CSV export of everything, and import with a check of the file before anything is saved. */
export function CrmImportPanel({ can }: { can: CrmSettingsPermissions }) {
  const t = useTranslations("modules.crm.ui.settings");
  const [isPending, startTransition] = useTransition();

  const exportCsv = (kind: Kind) =>
    startTransition(async () => {
      const result =
        kind === "parties" ? await exportCrmPartiesCsvAction() : await exportCrmContactsCsvAction();
      if (!result.success) {
        toast.error("error" in result && result.error ? result.error : t("exportError"));
        return;
      }
      downloadText(result.data.filename, result.data.csv, "text/csv");
      toast.success(t("exported", { count: result.data.rows }));
    });

  return (
    <>
      <section className="grid gap-4 rounded-md border border-border bg-card p-4">
        <div>
          <h2 className="text-base font-semibold">{t("exportTitle")}</h2>
          <p className="text-sm text-muted-foreground">{t("exportDescription")}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={!can.exportParties || isPending}
            onClick={() => exportCsv("parties")}
          >
            <Download className="mr-1.5 size-4" />
            {t("exportParties")}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={!can.exportContacts || isPending}
            onClick={() => exportCsv("contacts")}
          >
            <Download className="mr-1.5 size-4" />
            {t("exportContacts")}
          </Button>
        </div>
      </section>
      {can.importParties ? <ImportSection kind="parties" canUpdate={can.updateParties} /> : null}
      {can.importContacts ? <ImportSection kind="contacts" canUpdate={can.updateContacts} /> : null}
    </>
  );
}

function ImportSection({ kind, canUpdate }: { kind: Kind; canUpdate: boolean }) {
  const t = useTranslations("modules.crm.ui.settings");
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<{ name: string; csv: string } | null>(null);
  const [mode, setMode] = useState<Mode>("skip");
  const [preview, setPreview] = useState<CrmImportResult | null>(null);
  const [done, setDone] = useState<CrmImportResult | null>(null);
  const [isPending, startTransition] = useTransition();

  const columns = kind === "parties" ? CRM_PARTY_CSV_COLUMNS : CRM_CONTACT_CSV_COLUMNS;

  const run = (commit: boolean, csv = file?.csv, onDuplicate = mode) => {
    if (!csv) return;
    startTransition(async () => {
      const input = { csv, on_duplicate: onDuplicate };
      const action =
        kind === "parties"
          ? commit
            ? importCrmPartiesAction
            : previewCrmPartiesImportAction
          : commit
            ? importCrmContactsAction
            : previewCrmContactsImportAction;
      const result = await action(input);
      if (!result.success) {
        toast.error("error" in result && result.error ? result.error : t("importError"));
        return;
      }
      if (commit) {
        setDone(result.data);
        setPreview(null);
        setFile(null);
        if (inputRef.current) inputRef.current.value = "";
        toast.success(t("imported"));
      } else {
        setPreview(result.data);
        setDone(null);
      }
    });
  };

  const pick = async (picked: File | undefined) => {
    setPreview(null);
    setDone(null);
    if (!picked) {
      setFile(null);
      return;
    }
    if (picked.size > MAX_FILE) {
      toast.error(t("fileTooBig"));
      return;
    }
    const csv = await picked.text();
    setFile({ name: picked.name, csv });
    run(false, csv);
  };

  const failedRows = done?.summary?.results.filter((row) => row.status === "error") ?? [];

  return (
    <section className="grid gap-4 rounded-md border border-border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold">{t(`import.${kind}.title`)}</h2>
          <p className="text-sm text-muted-foreground">{t(`import.${kind}.description`)}</p>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() =>
            downloadText(
              t(`import.${kind}.template`),
              toCrmCsv([columns.map((column) => column.label)]),
              "text/csv"
            )
          }
        >
          <Download className="mr-1.5 size-4" />
          {t("downloadTemplate")}
        </Button>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <label
          htmlFor={inputId}
          className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-md border border-dashed border-input px-3 text-sm hover:bg-accent focus-within:ring-2 focus-within:ring-ring"
        >
          <FileUp className="size-4" />
          <span className="max-w-64 truncate">{file?.name ?? t("chooseFile")}</span>
          <input
            ref={inputRef}
            id={inputId}
            type="file"
            accept=".csv,text/csv,text/plain"
            className="sr-only"
            onChange={(event) => void pick(event.target.files?.[0])}
          />
        </label>
        {canUpdate ? (
          <Segmented
            label={t("duplicates")}
            value={mode}
            options={[
              { value: "skip" as const, label: t("duplicatesSkip") },
              { value: "update" as const, label: t("duplicatesUpdate") },
            ]}
            onChange={(value) => {
              setMode(value);
              if (file) run(false, file.csv, value);
            }}
          />
        ) : null}
        {isPending ? (
          <Loader2 className="size-4 animate-spin text-muted-foreground" aria-hidden />
        ) : null}
      </div>

      {preview ? (
        <div className="grid gap-3 rounded-md border bg-muted/30 p-3 text-sm" role="status">
          <p>
            {t("previewSummary", {
              total: preview.total,
              ready: preview.ready,
              errors: preview.errors.length,
            })}
          </p>
          {preview.unknownColumns.length ? (
            <p className="text-xs text-muted-foreground">
              {t("unknownColumns", { columns: preview.unknownColumns.join(", ") })}
            </p>
          ) : null}
          <RowErrors
            rows={preview.errors.map((error) => ({
              row: error.row,
              field: columns.find((column) => column.key === error.field)?.label ?? error.field,
              text: error.message,
            }))}
          />
          <div className="flex justify-end">
            <Button
              type="button"
              size="sm"
              disabled={!preview.ready || isPending}
              onClick={() => run(true)}
            >
              {t("importRows", { count: preview.ready })}
            </Button>
          </div>
        </div>
      ) : null}

      {done?.summary ? (
        <div className="grid gap-3 rounded-md border bg-muted/30 p-3 text-sm" role="status">
          <p className="font-medium">
            {t("doneSummary", {
              created: done.summary.created,
              updated: done.summary.updated,
              skipped: done.summary.skipped,
              failed: done.summary.failed,
            })}
          </p>
          <RowErrors rows={failedRows.map((row) => ({ row: row.row, text: row.error ?? "" }))} />
        </div>
      ) : null}
    </section>
  );
}

function RowErrors({
  rows,
}: {
  rows: Array<{ row: number; field?: string | null; text: string }>;
}) {
  const t = useTranslations("modules.crm.ui.settings");
  const tErr = useTranslations("modules.crm.errors.db");
  if (!rows.length) return null;
  return (
    <div className="grid gap-1">
      <ul className="max-h-60 divide-y overflow-auto rounded-md border bg-background">
        {rows.slice(0, SHOWN_ERRORS).map((row, index) => (
          <li key={`${row.row}-${index}`} className="flex gap-3 px-2 py-1.5 text-xs">
            <span className="w-16 shrink-0 text-muted-foreground tabular-nums">
              {t("row", { row: row.row })}
            </span>
            <span className="text-destructive">
              {row.field ? <span className="font-medium">{row.field}: </span> : null}
              {tErr.has(row.text) ? tErr(row.text) : row.text}
            </span>
          </li>
        ))}
      </ul>
      {rows.length > SHOWN_ERRORS ? (
        <p className="text-xs text-muted-foreground">
          {t("moreErrors", { count: rows.length - SHOWN_ERRORS })}
        </p>
      ) : null}
    </div>
  );
}
