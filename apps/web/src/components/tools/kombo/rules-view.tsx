"use client";

import { useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { toast } from "react-toastify";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import type { GroupStockSettings } from "@/server/services/group-stock.service";
import { ListHeader } from "./ui";
import { useSaveKomboSettings, type KomboOverview } from "./use-kombo";

type Draft = Omit<
  Record<keyof GroupStockSettings, string>,
  "value_basis" | "skip_unavailable" | "count_days_to_today"
> &
  Pick<GroupStockSettings, "value_basis" | "skip_unavailable" | "count_days_to_today">;

function toDraft(s: GroupStockSettings): Draft {
  return {
    ...s,
    reject_min_days: String(s.reject_min_days),
    reject_min_value: s.reject_min_value.toLocaleString("pl-PL", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
      useGrouping: false,
    }),
    warn_days: String(s.warn_days),
    stale_after_days: String(s.stale_after_days),
  };
}

const intOf = (v: string) => (/^\s*\d+\s*$/.test(v) ? Number(v) : NaN);
const moneyOf = (v: string) => {
  const s = v.replace(/\s/g, "").replace(",", ".");
  return /^\d+(\.\d{0,2})?$/.test(s) ? Number(s) : NaN;
};

/** Parsed settings, or null when a field is out of range. */
export function parseRulesDraft(d: Draft): GroupStockSettings | null {
  const out: GroupStockSettings = {
    reject_min_days: intOf(d.reject_min_days),
    reject_min_value: moneyOf(d.reject_min_value),
    value_basis: d.value_basis,
    warn_days: intOf(d.warn_days),
    stale_after_days: intOf(d.stale_after_days),
    skip_unavailable: d.skip_unavailable,
    count_days_to_today: d.count_days_to_today,
  };
  const ok =
    out.reject_min_days >= 1 &&
    out.reject_min_days <= 3650 &&
    out.reject_min_value >= 0 &&
    out.reject_min_value <= 10_000_000 &&
    out.warn_days >= 1 &&
    out.warn_days <= 3650 &&
    out.stale_after_days >= 1 &&
    out.stale_after_days <= 60;
  return ok ? out : null;
}

export function RulesView({
  orgId,
  overview,
  canManage,
}: {
  orgId: string;
  overview: KomboOverview;
  canManage: boolean;
}) {
  const t = useTranslations("modules.tools.kombo.rules");
  const save = useSaveKomboSettings(orgId);
  const [draft, setDraft] = useState<Draft>(() => toDraft(overview.settings));
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setDraft((d) => ({ ...d, [k]: v }));
  const parsed = parseRulesDraft(draft);

  function submit() {
    if (!parsed) {
      toast.error(t("invalid"));
      return;
    }
    save.mutate(parsed, {
      onSuccess: () => toast.success(t("saved")),
      onError: (e) => toast.error(e instanceof Error ? e.message : String(e)),
    });
  }

  const field = (
    key: "reject_min_days" | "reject_min_value" | "warn_days" | "stale_after_days"
  ) => {
    const meta = {
      reject_min_days: ["minDays", "minDaysHint", "days"],
      reject_min_value: ["minValue", "minValueHint", "pln"],
      warn_days: ["warnDays", "warnDaysHint", "days"],
      stale_after_days: ["staleDays", "staleDaysHint", "days"],
    } as const;
    const [label, hint, unit] = meta[key];
    return (
      <Row id={`kombo-${key}`} label={t(label)} hint={t(hint)}>
        <div className="flex items-center gap-2">
          <Input
            id={`kombo-${key}`}
            inputMode={key === "reject_min_value" ? "decimal" : "numeric"}
            value={draft[key]}
            disabled={!canManage}
            onChange={(e) => set(key, e.target.value)}
            className="h-8 w-28 tabular-nums"
          />
          <span className="text-sm text-muted-foreground">{t(unit)}</span>
        </div>
      </Row>
    );
  };

  return (
    <section className="max-w-3xl rounded-lg border bg-background">
      <ListHeader title={t("title")}>
        {canManage && (
          <Button size="sm" onClick={submit} disabled={save.isPending || !parsed}>
            {t("save")}
          </Button>
        )}
      </ListHeader>
      <div className="flex flex-col gap-5 p-4">
        {!canManage && <p className="text-xs text-muted-foreground">{t("readOnly")}</p>}
        <h3 className="text-sm font-semibold">{t("block")}</h3>
        {field("reject_min_days")}
        {field("reject_min_value")}
        <Row id="kombo-basis" label={t("basis")}>
          <div className="flex flex-wrap gap-1" role="radiogroup" id="kombo-basis">
            {(["lot", "part_warehouse"] as const).map((b) => (
              <button
                key={b}
                type="button"
                role="radio"
                aria-checked={draft.value_basis === b}
                disabled={!canManage}
                onClick={() => set("value_basis", b)}
                className={`h-8 rounded-md border px-3 text-sm ${
                  draft.value_basis === b
                    ? "border-primary bg-[var(--primary-soft)] font-medium"
                    : "text-muted-foreground hover:text-foreground"
                } disabled:opacity-60`}
              >
                {t(b === "lot" ? "basisLot" : "basisPart")}
              </button>
            ))}
          </div>
        </Row>
        <div className="border-t" />
        <h3 className="text-sm font-semibold">{t("hints")}</h3>
        {field("warn_days")}
        {field("stale_after_days")}
        <Row id="kombo-today" label={t("toToday")} hint={t("toTodayHint")}>
          <Switch
            id="kombo-today"
            checked={draft.count_days_to_today}
            disabled={!canManage}
            onCheckedChange={(v) => set("count_days_to_today", v)}
          />
        </Row>
        <Row id="kombo-skip" label={t("skipUnavailable")} hint={t("skipUnavailableHint")}>
          <Switch
            id="kombo-skip"
            checked={draft.skip_unavailable}
            disabled={!canManage}
            onCheckedChange={(v) => set("skip_unavailable", v)}
          />
        </Row>
      </div>
    </section>
  );
}

function Row({
  id,
  label,
  hint,
  children,
}: {
  id: string;
  label: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <div className="grid gap-1.5 sm:grid-cols-[260px_1fr] sm:items-center">
      <div>
        <Label htmlFor={id} className="text-sm">
          {label}
        </Label>
        {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      </div>
      {children}
    </div>
  );
}
