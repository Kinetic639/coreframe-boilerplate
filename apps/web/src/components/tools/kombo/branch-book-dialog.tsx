"use client";

import { useMemo, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "react-toastify";
import { AlertTriangle, CheckCircle2, FileSpreadsheet, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { parseBranchBook, type BranchBookRow } from "@/lib/tools/kombo/branch-book";
import type { GroupStockBranchBookResult } from "@/server/services/group-stock.service";
import { TD, TH } from "./ui";
import { useImportBranchBook, type KomboOverview } from "./use-kombo";

/** Excel saves Polish CSV in Windows-1250 more often than in UTF-8. */
export function decodeCsv(buffer: ArrayBuffer): string {
  const utf8 = new TextDecoder("utf-8").decode(buffer);
  if (!utf8.includes("\uFFFD")) return utf8;
  try {
    return new TextDecoder("windows-1250").decode(buffer);
  } catch {
    return utf8;
  }
}

type Parsed =
  | { ok: true; fileName: string; rows: BranchBookRow[]; skipped: number[] }
  | { ok: false; fileName: string; code: string; missing?: string[] };

export function BranchBookDialog({
  orgId,
  overview,
  open,
  onOpenChange,
}: {
  orgId: string;
  overview: KomboOverview;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations("modules.tools.kombo.branchBook");
  const input = useRef<HTMLInputElement>(null);
  const [parsed, setParsed] = useState<Parsed | null>(null);
  const [headName, setHeadName] = useState(() => t("headDefault"));
  const [result, setResult] = useState<GroupStockBranchBookResult | null>(null);
  const save = useImportBranchBook(orgId);

  const known = useMemo(
    () => new Set(overview.warehouses.map((w) => w.name.trim().toLowerCase())),
    [overview.warehouses]
  );

  function reset() {
    setParsed(null);
    setResult(null);
    save.reset();
  }

  async function pick(file: File | undefined) {
    if (!file) return;
    reset();
    try {
      const r = parseBranchBook(decodeCsv(await file.arrayBuffer()));
      setParsed(r.ok ? { ...r, fileName: file.name } : { ...r, fileName: file.name });
    } catch {
      setParsed({ ok: false, fileName: file.name, code: "read_failed" });
    }
  }

  function submit() {
    if (!parsed?.ok) return;
    save.mutate(
      { headName: headName.trim() || t("headDefault"), rows: parsed.rows },
      {
        onSuccess: (data) => {
          setResult(data);
          toast.success(summary(data));
        },
        onError: (e) => {
          const code = e instanceof Error ? e.message : "unexpected";
          toast.error(t(`errors.${code === "unauthorized" ? "unauthorized" : "unexpected"}`));
        },
      }
    );
  }

  function summary(data: GroupStockBranchBookResult) {
    const count = (s: string) => data.rows.filter((r) => r.status === s).length;
    return t("done", {
      created: count("created"),
      updated: count("updated"),
      contacts: data.rows.filter((r) => r.contact === "created").length,
      linked: data.rows.reduce((s, r) => s + (r.warehouses ?? 0), 0) + data.linked,
    });
  }

  function failure(p: Parsed) {
    const f = p as { code: string; missing?: string[] };
    return t(`errors.${f.code}`, { columns: (f.missing ?? []).join(", ") });
  }

  const errors = result?.rows.filter((r) => r.status === "error") ?? [];

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        if (!v) reset();
        onOpenChange(v);
      }}
    >
      <DialogContent className="dt-tokens flex max-h-[92dvh] max-w-4xl flex-col overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription>{t("description")}</DialogDescription>
        </DialogHeader>

        <div className="flex flex-wrap items-end gap-3">
          <div className="grid gap-1.5">
            <Label htmlFor="kombo-head">{t("head")}</Label>
            <Input
              id="kombo-head"
              value={headName}
              onChange={(e) => setHeadName(e.target.value)}
              className="h-9 w-64"
              maxLength={200}
            />
            <p className="text-xs text-muted-foreground">{t("headHint")}</p>
          </div>
          <div className="ml-auto flex items-center gap-2">
            {parsed && (
              <span className="inline-flex items-center gap-1.5 text-sm">
                <FileSpreadsheet className="size-4 text-muted-foreground" aria-hidden />
                {parsed.fileName}
              </span>
            )}
            <Button variant="outline" size="sm" onClick={() => input.current?.click()}>
              {t("choose")}
            </Button>
            <input
              ref={input}
              type="file"
              accept=".csv,text/csv"
              className="hidden"
              onChange={(e) => {
                void pick(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
          </div>
        </div>

        {parsed && !parsed.ok && (
          <div className="flex items-start gap-2 rounded-md bg-[var(--danger-soft)] p-3 text-sm text-[var(--danger)]">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
            {failure(parsed)}
          </div>
        )}

        {parsed?.ok && (
          <section
            className="dt-list-view flex min-w-0 shrink-0 flex-col overflow-hidden rounded-lg border"
            style={{ height: "auto", minHeight: 0 }}
          >
            <div className="flex items-center justify-between border-b px-3 py-2 text-xs text-muted-foreground">
              <span>{t("rows", { count: parsed.rows.length })}</span>
              {parsed.skipped.length > 0 && (
                <span>{t("skipped", { rows: parsed.skipped.join(", ") })}</span>
              )}
            </div>
            <div className="max-h-[45vh] overflow-auto bg-[var(--surface)]">
              <table className="w-full min-w-[720px] table-fixed border-separate border-spacing-0 text-[0.8125rem] leading-5">
                <colgroup>
                  <col style={{ width: "28%" }} />
                  <col style={{ width: "16%" }} />
                  <col style={{ width: "18%" }} />
                  <col style={{ width: "16%" }} />
                  <col style={{ width: "22%" }} />
                </colgroup>
                <thead>
                  <tr>
                    {(["location", "codes", "warehouses", "contact", "email"] as const).map((h) => (
                      <th key={h} scope="col" className={`${TH} ${h === "location" ? "pl-3" : ""}`}>
                        {t(h)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {parsed.rows.map((r) => {
                    const found = r.warehouses.filter((w) =>
                      known.has(w.trim().toLowerCase())
                    ).length;
                    return (
                      <tr key={r.row}>
                        <td className={`${TD} pl-3`} title={r.location}>
                          {r.location}
                        </td>
                        <td className={`${TD} tabular-nums`}>
                          {[r.unit_code, r.dealer_code].filter(Boolean).join(" · ") || "—"}
                        </td>
                        <td
                          className={`${TD} tabular-nums ${
                            r.warehouses.length && found < r.warehouses.length
                              ? "text-amber-700 dark:text-amber-300"
                              : ""
                          }`}
                          title={r.warehouses.join("\n")}
                        >
                          {r.warehouses.length
                            ? t("warehousesFound", { found, total: r.warehouses.length })
                            : "—"}
                        </td>
                        <td className={TD}>{r.contact ?? "—"}</td>
                        <td className={TD} title={r.email ?? undefined}>
                          {r.email ?? "—"}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {result && (
          <div className="flex flex-col gap-2">
            <div className="flex items-start gap-2 rounded-md bg-emerald-50 p-3 text-sm text-emerald-900 dark:bg-emerald-500/10 dark:text-emerald-200">
              <CheckCircle2 className="mt-0.5 size-4 shrink-0" aria-hidden />
              {summary(result)}
            </div>
            {errors.length > 0 && (
              <div className="rounded-md border p-3 text-xs">
                <div className="font-medium">{t("errorsTitle")}</div>
                <ul className="mt-1 list-disc pl-4">
                  {errors.map((e) => (
                    <li key={e.row ?? e.error}>
                      {t("errorRow", { row: e.row ?? "?", error: e.error ?? "" })}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}

        <DialogFooter>
          {result ? (
            <Button onClick={() => onOpenChange(false)}>{t("close")}</Button>
          ) : (
            <>
              <Button variant="outline" onClick={() => onOpenChange(false)}>
                {t("cancel")}
              </Button>
              <Button onClick={submit} disabled={!parsed?.ok || save.isPending}>
                {save.isPending && <Loader2 className="mr-1.5 size-4 animate-spin" />}
                {t("import")}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
