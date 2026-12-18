"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "react-toastify";
import { AlertTriangle, CheckCircle2, Clock, UserRound } from "lucide-react";
import "@/components/data-table/ambra-list.css";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import type {
  GroupStockBranchCard,
  GroupStockBranchContact,
} from "@/server/services/group-stock.service";
import { plDate, plInt, plMoney } from "./format";
import { useMarkContact } from "./use-kombo";

/** The Kombo tab of a group branch's CRM card (mockup 07). */
export function PartyKomboTab({
  orgId,
  partyId,
  card,
  canMark,
}: {
  orgId: string;
  partyId: string;
  card: GroupStockBranchCard;
  canMark: boolean;
}) {
  const t = useTranslations("modules.tools.kombo.branch");
  const b = card.branch;

  return (
    <div className="dt-tokens flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
        <Badge variant="secondary">{t("badge")}</Badge>
        {b ? (
          <>
            <span className="font-medium text-foreground">{b.location_name}</span>
            {(b.unit_code || b.dealer_code) && (
              <span>{t("codes", { unit: b.unit_code ?? "—", dealer: b.dealer_code ?? "—" })}</span>
            )}
          </>
        ) : (
          <span>{t("notBranch")}</span>
        )}
      </div>

      <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
        <div className="flex flex-col gap-4">
          <section className="rounded-md border">
            <h3 className="border-b px-3 py-2 text-sm font-semibold">{t("contacts")}</h3>
            {card.contacts.length === 0 ? (
              <p className="px-3 py-3 text-sm text-muted-foreground">{t("noContacts")}</p>
            ) : (
              card.contacts.map((c) => (
                <ContactRow
                  key={c.link_id}
                  orgId={orgId}
                  partyId={partyId}
                  contact={c}
                  canMark={canMark}
                />
              ))
            )}
          </section>

          <section className="rounded-md border">
            <h3 className="border-b px-3 py-2 text-sm font-semibold">{t("warehouses")}</h3>
            {card.warehouses.length === 0 ? (
              <p className="px-3 py-3 text-sm text-muted-foreground">{t("noWarehouses")}</p>
            ) : (
              card.warehouses.map((w) => (
                <div
                  key={w.id}
                  className={`flex items-center justify-between gap-3 border-b px-3 py-2 text-sm last:border-b-0 ${
                    w.included ? "" : "opacity-60"
                  }`}
                >
                  <span className="min-w-0 truncate font-mono text-xs" title={w.name}>
                    {w.name}
                  </span>
                  <span className="flex shrink-0 items-center gap-2 text-xs tabular-nums text-muted-foreground">
                    {w.is_own && <Badge variant="outline">{t("own")}</Badge>}
                    {!w.included && <Badge variant="outline">{t("excluded")}</Badge>}
                    {t("lotsValue", { lots: plInt(w.lots), value: plMoney(w.value) })}
                  </span>
                </div>
              ))
            )}
          </section>
        </div>

        <div className="flex flex-col gap-3">
          <section className="rounded-md border p-3">
            <h3 className="text-sm font-semibold">{t("stale")}</h3>
            <div className="mt-2 grid grid-cols-2 gap-3 text-sm">
              <div>
                <div className="text-xs text-muted-foreground">
                  {t("staleRule", {
                    days: card.stale.min_days,
                    value: plMoney(card.stale.min_value),
                  })}
                </div>
                <div className="text-lg font-semibold tabular-nums">
                  {t("staleLots", { lots: plInt(card.stale.lots) })}
                </div>
              </div>
              <div>
                <div className="text-xs text-muted-foreground">{t("staleValue")}</div>
                <div className="text-lg font-semibold tabular-nums">
                  {plMoney(card.stale.value)}
                </div>
              </div>
            </div>
            {card.data_date && (
              <p className="mt-2 text-xs text-muted-foreground">
                {t("dataDate", { date: plDate(card.data_date) })}
              </p>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}

function ContactRow({
  orgId,
  partyId,
  contact: c,
  canMark,
}: {
  orgId: string;
  partyId: string;
  contact: GroupStockBranchContact;
  canMark: boolean;
}) {
  const t = useTranslations("modules.tools.kombo.branch");
  const mark = useMarkContact(orgId, partyId);
  const [reportOpen, setReportOpen] = useState(false);
  const [reason, setReason] = useState("");

  const run = (action: "verify" | "report", r?: string) =>
    mark.mutate(
      { linkId: c.link_id, action, reason: r },
      {
        onSuccess: () => {
          toast.success(t("saved"));
          setReportOpen(false);
          setReason("");
        },
        onError: (e) => toast.error(e instanceof Error ? e.message : String(e)),
      }
    );

  const state = c.reported_at
    ? {
        ok: false,
        text: t("reported", { date: plDate(c.reported_at) }),
        title: c.report_reason ?? undefined,
      }
    : c.verified_at
      ? { ok: true, text: t("verified", { date: plDate(c.verified_at) }) }
      : c.last_used_at
        ? { ok: true, text: t("used", { date: plDate(c.last_used_at) }) }
        : null;

  return (
    <div className="flex flex-wrap items-center gap-3 border-b px-3 py-2.5 last:border-b-0">
      <div className="grid size-8 shrink-0 place-items-center rounded-full bg-muted">
        <UserRound className="size-4 text-muted-foreground" aria-hidden />
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2 text-sm font-medium">
          {c.display_name}
          {c.is_primary && (
            <Badge variant="outline" className="h-5 px-1.5 text-[10px]">
              {t("primary")}
            </Badge>
          )}
        </div>
        <div className="truncate text-xs text-muted-foreground">
          {[c.job_title, c.email, c.phone].filter(Boolean).join(" · ")}
        </div>
      </div>
      <span
        title={state?.title}
        className={`inline-flex items-center gap-1 text-xs ${
          !state
            ? "text-muted-foreground"
            : state.ok
              ? "text-emerald-700 dark:text-emerald-300"
              : "text-amber-700 dark:text-amber-300"
        }`}
      >
        {!state ? (
          <Clock className="size-3.5" aria-hidden />
        ) : state.ok ? (
          <CheckCircle2 className="size-3.5" aria-hidden />
        ) : (
          <AlertTriangle className="size-3.5" aria-hidden />
        )}
        {state?.text ?? t("notChecked")}
      </span>
      {canMark && (
        <div className="flex gap-1.5">
          <Button
            variant="outline"
            size="sm"
            className="h-7"
            disabled={mark.isPending}
            onClick={() => run("verify")}
          >
            {t("verify")}
          </Button>
          <Popover open={reportOpen} onOpenChange={setReportOpen}>
            <PopoverTrigger asChild>
              <Button variant="ghost" size="sm" className="h-7" disabled={mark.isPending}>
                {t("report")}
              </Button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-72 p-3">
              <form
                className="flex flex-col gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  run("report", reason.trim() || undefined);
                }}
              >
                <label htmlFor={`kombo-report-${c.link_id}`} className="text-sm font-medium">
                  {t("reportPrompt")}
                </label>
                <Input
                  id={`kombo-report-${c.link_id}`}
                  value={reason}
                  maxLength={300}
                  placeholder={t("reportPlaceholder")}
                  onChange={(e) => setReason(e.target.value)}
                  autoFocus
                />
                <Button type="submit" size="sm" disabled={mark.isPending}>
                  {t("send")}
                </Button>
              </form>
            </PopoverContent>
          </Popover>
        </div>
      )}
    </div>
  );
}
