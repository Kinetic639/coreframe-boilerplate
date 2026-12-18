"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "react-toastify";
import { Filter, Loader2, Mail, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import {
  OPEN_REQUEST_STATUSES,
  mailtoHref,
  requestDisplayStatus,
  shortWarehouse,
  type RequestStatus,
} from "@/lib/tools/kombo/requests";
import { useUserStoreV2 } from "@/lib/stores/v2/user-store";
import type { KomboRequest } from "@/app/actions/tools/kombo";
import { daysSince, plDate, plDateTime, plInt } from "./format";
import { ListHeader, TD, TH } from "./ui";
import { useKomboRequests, useSetRequestStatus } from "./use-kombo";

type Shown = RequestStatus | "overdue";

export const REQUEST_STATUS_CLASS: Record<Shown, string> = {
  sent: "border-transparent bg-secondary text-secondary-foreground",
  overdue:
    "border-transparent bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300",
  confirmed: "border-transparent bg-sky-100 text-sky-800 dark:bg-sky-500/15 dark:text-sky-300",
  in_transit: "border-transparent bg-sky-100 text-sky-800 dark:bg-sky-500/15 dark:text-sky-300",
  received:
    "border-transparent bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300",
  rejected: "border-transparent bg-[var(--danger-soft)] text-[var(--danger)]",
  cancelled: "text-muted-foreground",
};

function todayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function StatusBadge({ status }: { status: Shown }) {
  const t = useTranslations("modules.tools.kombo.requests.status");
  return (
    <Badge
      variant="outline"
      className={`shrink-0 whitespace-nowrap ${REQUEST_STATUS_CLASS[status]}`}
    >
      {t(status)}
    </Badge>
  );
}

/** "Prośby do oddziałów" (mockup 03): what we asked for and where it stands. */
export function RequestsView({ orgId, canWork }: { orgId: string; canWork: boolean }) {
  const t = useTranslations("modules.tools.kombo.requests");
  const userId = useUserStoreV2((s) => s.user?.id ?? null);
  const { data, isLoading, isError } = useKomboRequests(orgId);
  const [openOnly, setOpenOnly] = useState(true);
  const [mine, setMine] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const today = todayIso();

  const all = data ?? [];
  const rows = all.filter(
    (r) =>
      (!openOnly || OPEN_REQUEST_STATUSES.includes(r.status)) && (!mine || r.created_by === userId)
  );
  const overdue = all.filter((r) => requestDisplayStatus(r, today) === "overdue").length;
  const selected = all.find((r) => r.id === selectedId) ?? null;

  const next = (r: KomboRequest) => {
    const shown = requestDisplayStatus(r, today);
    if (shown === "overdue")
      return (
        <span className="text-amber-700 dark:text-amber-300">
          {t("overdueBy", { days: daysSince(r.remind_on) ?? 0 })}
        </span>
      );
    if (r.status === "sent" && r.remind_on) return t("remindOn", { date: plDate(r.remind_on) });
    return r.note ?? "";
  };

  const chip = (active: boolean) =>
    `inline-flex h-7 shrink-0 items-center gap-1.5 rounded-[5px] border px-2 text-[0.78rem] ${
      active
        ? "border-[var(--primary)] bg-[var(--primary-soft)] text-foreground"
        : "border-[var(--border)] text-[var(--text-muted)]"
    }`;

  return (
    <>
      <section className="dt-list-view flex min-w-0 flex-col overflow-hidden rounded-lg border bg-background max-md:!h-auto">
        <ListHeader title={t("title")} count={rows.length} />
        <div className="flex min-h-9 flex-wrap items-center gap-1.5 border-b border-[var(--border)] px-2 py-1.5">
          <span className="hidden size-7 place-items-center text-[var(--text-muted)] md:inline-grid">
            <Filter className="size-4" aria-hidden />
          </span>
          <button
            type="button"
            className={chip(openOnly)}
            aria-pressed={openOnly}
            onClick={() => setOpenOnly(!openOnly)}
          >
            {t("filterOpen")}
          </button>
          <button
            type="button"
            className={chip(mine)}
            aria-pressed={mine}
            onClick={() => setMine(!mine)}
          >
            {t("filterMine")}
          </button>
          {overdue > 0 && (
            <span className="ml-1 text-xs text-amber-700 dark:text-amber-300">
              {t("overdueCount", { count: overdue })}
            </span>
          )}
        </div>

        {isLoading ? (
          <div className="flex flex-1 items-center justify-center p-10 text-muted-foreground">
            <Loader2 className="size-5 animate-spin" aria-hidden />
          </div>
        ) : isError ? (
          <div className="p-6 text-sm text-[var(--danger)]">{t("loadError")}</div>
        ) : !rows.length ? (
          <div className="p-6 text-sm text-muted-foreground">
            {all.length ? t("nothing") : t("empty")}
          </div>
        ) : (
          <>
            <ul className="md:hidden">
              {rows.map((r) => (
                <li key={r.id} className="border-b last:border-b-0">
                  <button
                    type="button"
                    onClick={() => setSelectedId(r.id)}
                    className="flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left"
                  >
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-medium">{r.location_name}</span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {r.number} · {partsLabel(r)} · {plDate(r.created_at)}
                      </span>
                    </span>
                    <StatusBadge status={requestDisplayStatus(r, today)} />
                  </button>
                </li>
              ))}
            </ul>
            <div className="hidden min-h-0 flex-1 overflow-auto bg-[var(--surface)] md:block">
              <table className="w-full min-w-[820px] table-fixed border-separate border-spacing-0 text-[0.8125rem] leading-5">
                <colgroup>
                  <col style={{ width: 112 }} />
                  <col />
                  <col style={{ width: 170 }} />
                  <col style={{ width: 52 }} />
                  <col style={{ width: 130 }} />
                  <col style={{ width: 170 }} />
                  <col style={{ width: 180 }} />
                </colgroup>
                <thead>
                  <tr>
                    {(
                      ["number", "branch", "parts", "lines", "status", "sent", "next"] as const
                    ).map((c) => (
                      <th key={c} className={`${TH} ${c === "number" ? "pl-3" : ""}`} scope="col">
                        {t(`cols.${c}`)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr
                      key={r.id}
                      onClick={() => setSelectedId(r.id)}
                      className={`cursor-pointer hover:bg-[var(--surface-subtle)] ${
                        r.id === selectedId ? "bg-[var(--primary-soft)]" : ""
                      }`}
                    >
                      <td className={`${TD} pl-3`}>
                        <span className="font-mono text-[13px] font-medium">{r.number}</span>
                      </td>
                      <td className={TD} title={r.location_name}>
                        {r.location_name}
                      </td>
                      <td className={TD}>
                        <span className="font-mono text-xs">{partsLabel(r)}</span>
                      </td>
                      <td className={`${TD} tabular-nums`}>{r.lines.length}</td>
                      <td className={TD}>
                        <StatusBadge status={requestDisplayStatus(r, today)} />
                      </td>
                      <td className={TD} title={r.created_by_name ?? undefined}>
                        <span className="text-xs text-muted-foreground">
                          {plDateTime(r.created_at)}
                        </span>
                      </td>
                      <td className={TD} title={r.note ?? undefined}>
                        <span className="text-xs">{next(r)}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>

      <Sheet open={!!selected} onOpenChange={(o) => !o && setSelectedId(null)}>
        <SheetContent
          side="right"
          className="dt-tokens flex w-full flex-col gap-0 p-0 sm:max-w-md [&>button]:hidden"
        >
          <SheetTitle className="sr-only">{selected?.number ?? ""}</SheetTitle>
          <SheetDescription className="sr-only">{selected?.location_name ?? ""}</SheetDescription>
          {selected && (
            <RequestDetail
              key={selected.id}
              orgId={orgId}
              request={selected}
              canWork={canWork}
              today={today}
              onClose={() => setSelectedId(null)}
            />
          )}
        </SheetContent>
      </Sheet>
    </>
  );
}

function partsLabel(r: KomboRequest): string {
  const first = r.lines[0]?.part_number ?? "";
  return r.lines.length > 1 ? `${first} +${r.lines.length - 1}` : first;
}

const MOVES: RequestStatus[] = ["confirmed", "in_transit", "received", "rejected", "cancelled"];

function RequestDetail({
  orgId,
  request: r,
  canWork,
  today,
  onClose,
}: {
  orgId: string;
  request: KomboRequest;
  canWork: boolean;
  today: string;
  onClose: () => void;
}) {
  const t = useTranslations("modules.tools.kombo.requests");
  const setStatus = useSetRequestStatus(orgId);
  const [note, setNote] = useState(r.note ?? "");

  const move = (status: RequestStatus) =>
    setStatus.mutate(
      { requestId: r.id, status, note: note.trim() === (r.note ?? "") ? null : note.trim() },
      {
        onSuccess: () => toast.success(t("statusSaved")),
        onError: () => toast.error(t("statusError")),
      }
    );

  return (
    <>
      <div className="flex items-start justify-between gap-2 border-b px-4 py-3">
        <div className="min-w-0">
          <div className="font-mono text-sm font-semibold">{r.number}</div>
          <div className="truncate text-sm text-muted-foreground">{r.location_name}</div>
          <div className="mt-1.5 flex flex-wrap items-center gap-2">
            <StatusBadge status={requestDisplayStatus(r, today)} />
            <span className="text-xs text-muted-foreground">
              {t("since", { date: plDateTime(r.status_changed_at) })}
            </span>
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
      <div className="flex-1 overflow-auto">
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 border-b px-4 py-3 text-xs">
          <dt className="text-muted-foreground">{t("sentBy")}</dt>
          <dd>{[r.created_by_name, plDateTime(r.created_at)].filter(Boolean).join(" · ")}</dd>
          <dt className="text-muted-foreground">{t("to")}</dt>
          <dd className="break-all">{r.to_emails.join(", ") || "—"}</dd>
          {r.order_ref && (
            <>
              <dt className="text-muted-foreground">{t("orderRef")}</dt>
              <dd>{r.order_ref}</dd>
            </>
          )}
          {r.remind_on && (
            <>
              <dt className="text-muted-foreground">{t("remind")}</dt>
              <dd>{plDate(r.remind_on)}</dd>
            </>
          )}
        </dl>
        <ul>
          {r.lines.map((l) => (
            <li key={l.id} className="border-b px-4 py-2.5 text-xs">
              <div className="flex items-center justify-between gap-2 text-sm">
                <span className="font-mono font-medium">{l.part_number}</span>
                <span className="tabular-nums">
                  {plInt(l.qty)} {t("pcs")}
                </span>
              </div>
              <div className="truncate text-muted-foreground">
                {[
                  l.part_name,
                  l.warehouse_name ? shortWarehouse(l.warehouse_name) : null,
                  l.doc_number,
                  l.days !== null ? t("days", { days: l.days }) : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </div>
            </li>
          ))}
        </ul>
        {canWork && (
          <div className="flex flex-col gap-2 px-4 py-3">
            <label htmlFor="kombo-req-note" className="text-xs font-medium">
              {t("note")}
            </label>
            <Textarea
              id="kombo-req-note"
              rows={2}
              maxLength={500}
              value={note}
              placeholder={t("notePlaceholder")}
              onChange={(e) => setNote(e.target.value)}
            />
            <div className="flex flex-wrap gap-1.5">
              {MOVES.filter((s) => s !== r.status).map((s) => (
                <Button
                  key={s}
                  size="sm"
                  variant={s === "received" ? "default" : "outline"}
                  className="h-8"
                  disabled={setStatus.isPending}
                  onClick={() => move(s)}
                >
                  {t(`move.${s}`)}
                </Button>
              ))}
            </div>
          </div>
        )}
      </div>
      {r.to_emails.length > 0 && (
        <div className="border-t px-4 py-3">
          <Button asChild variant="outline" size="sm" className="h-8">
            <a href={mailtoHref(r.to_emails, `Re: ${r.subject ?? r.number} [${r.number}]`, "")}>
              <Mail className="mr-1.5 size-4" aria-hidden />
              {t("writeAgain")}
            </a>
          </Button>
        </div>
      )}
    </>
  );
}
