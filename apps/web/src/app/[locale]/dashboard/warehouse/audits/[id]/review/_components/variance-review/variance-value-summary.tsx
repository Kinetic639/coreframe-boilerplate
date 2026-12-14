"use client";

import { useLocale, useTranslations } from "next-intl";
import { useCountVarianceValueQuery } from "@/hooks/queries/warehouse/audits";

interface VarianceValueSummaryProps {
  sessionId: string;
}

/**
 * The value of the counted differences before posting: surplus, shortage and
 * net per currency, from the branch's average costs
 * (inventory_count_variance_value). Lines without a cost are counted and
 * named, not silently left out.
 */
export function VarianceValueSummary({ sessionId }: VarianceValueSummaryProps) {
  const t = useTranslations("warehouseInventory.audits.review");
  const locale = useLocale();
  const { data } = useCountVarianceValueQuery(sessionId);

  if (!data || data.lines_with_difference === 0) return null;

  function money(value: number, currency: string) {
    try {
      return new Intl.NumberFormat(locale, { style: "currency", currency }).format(value);
    } catch {
      return `${value.toFixed(2)} ${currency}`;
    }
  }

  return (
    <section
      data-testid="variance-value-summary"
      className="space-y-2 rounded-xl border border-border bg-card p-3 text-xs shadow-sm"
    >
      <h2 className="font-bold uppercase tracking-wide text-foreground">{t("valueTitle")}</h2>
      {data.totals.length === 0 ? (
        <p className="text-muted-foreground">{t("valueNoCosts")}</p>
      ) : (
        data.totals.map((row) => (
          <dl key={row.currency} className="grid grid-cols-3 gap-2">
            <div>
              <dt className="text-muted-foreground">{t("valueSurplus")}</dt>
              <dd className="font-mono font-bold text-emerald-600">
                {money(row.surplus_value, row.currency)}
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">{t("valueShortage")}</dt>
              <dd className="font-mono font-bold text-destructive">
                {money(row.shortage_value, row.currency)}
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">{t("valueNet")}</dt>
              <dd className="font-mono font-bold text-foreground">
                {money(row.net_value, row.currency)}
              </dd>
            </div>
          </dl>
        ))
      )}
      {data.lines_without_cost > 0 && data.totals.length > 0 && (
        <p className="text-amber-600">
          {t("valueWithoutCost", { count: data.lines_without_cost })}
        </p>
      )}
    </section>
  );
}
