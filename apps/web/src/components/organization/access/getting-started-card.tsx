"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";
import { cn } from "@/lib/utils";

type StepKey = "org" | "branch" | "roles" | "invite" | "plan";

interface GettingStartedCardProps {
  orgId: string;
  /** Steps the data shows as done. */
  done: Partial<Record<StepKey, boolean>>;
  planName: string | null;
  firstName: string | null;
}

const STEPS: { key: StepKey; href: string }[] = [
  { key: "org", href: "/dashboard/organization/profile" },
  { key: "branch", href: "/dashboard/organization/users/branches" },
  { key: "roles", href: "/dashboard/organization/users/roles" },
  { key: "invite", href: "/dashboard/organization/users/members" },
  { key: "plan", href: "/dashboard/organization/billing" },
];

/**
 * The first steps of a new organization. Steps tick themselves when the data
 * shows them done; the rest the person ticks (kept in this browser). The card
 * can be hidden and goes away once everything is done.
 */
export function GettingStartedCard({ orgId, done, planName, firstName }: GettingStartedCardProps) {
  const t = useTranslations("modules.organizationManagement.access.start");
  const storeKey = `ambra_getting_started_${orgId}`;
  const [manual, setManual] = useState<Partial<Record<StepKey, boolean>>>({});
  const [hidden, setHidden] = useState(false);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(storeKey);
      if (raw) {
        const saved = JSON.parse(raw) as { manual?: typeof manual; hidden?: boolean };
        setManual(saved.manual ?? {});
        setHidden(!!saved.hidden);
      }
    } catch {
      // A broken entry only resets the card.
    }
    setReady(true);
  }, [storeKey]);

  const persist = (next: { manual: typeof manual; hidden: boolean }) => {
    try {
      window.localStorage.setItem(storeKey, JSON.stringify(next));
    } catch {
      // Private mode: the card still works for this visit.
    }
  };

  const isDone = (k: StepKey) => !!done[k] || !!manual[k];
  const count = STEPS.filter((s) => isDone(s.key)).length;
  if (!ready || hidden || count === STEPS.length) return null;

  const toggle = (k: StepKey) => {
    const next = { ...manual, [k]: !manual[k] };
    setManual(next);
    persist({ manual: next, hidden });
  };
  const visit = (k: StepKey) => {
    if (k === "roles" || k === "plan") {
      const next = { ...manual, [k]: true };
      setManual(next);
      persist({ manual: next, hidden });
    }
  };
  const hide = () => {
    setHidden(true);
    persist({ manual, hidden: true });
  };

  return (
    <section
      aria-labelledby="getting-started-title"
      className="mb-3 rounded-lg border bg-background p-5"
    >
      <div className="flex items-center gap-3">
        <h2 id="getting-started-title" className="flex-1 text-base font-semibold">
          {firstName ? t("titleNamed", { name: firstName }) : t("title")}
        </h2>
        <span className="text-sm tabular-nums text-muted-foreground">
          {t("progress", { done: count, total: STEPS.length })}
        </span>
      </div>
      <div
        className="mt-3 h-1.5 overflow-hidden rounded-full bg-muted"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={STEPS.length}
        aria-valuenow={count}
        aria-label={t("progressLabel")}
      >
        <div
          className="h-full bg-primary transition-[width]"
          style={{ width: `${(count / STEPS.length) * 100}%` }}
        />
      </div>
      <p className="mt-3 text-sm text-muted-foreground">{t("intro")}</p>
      <ol className="mt-2">
        {STEPS.map((s) => {
          const on = isDone(s.key);
          const auto = !!done[s.key];
          return (
            <li key={s.key} className="flex items-start gap-3 border-t py-3 first:border-t-0">
              <button
                type="button"
                onClick={() => !auto && toggle(s.key)}
                disabled={auto}
                aria-pressed={on}
                aria-label={
                  on
                    ? t("markUndone", { step: t(`steps.${s.key}.title`) })
                    : t("markDone", { step: t(`steps.${s.key}.title`) })
                }
                className={cn(
                  "mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  on
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-muted-foreground/40"
                )}
              >
                {on ? <Check className="size-3" aria-hidden /> : null}
              </button>
              <div className="min-w-0 flex-1">
                <p
                  className={cn("text-sm font-medium", on && "text-muted-foreground line-through")}
                >
                  {t(`steps.${s.key}.title`)}
                </p>
                <p className="text-sm text-muted-foreground">
                  {t(`steps.${s.key}.desc`, { plan: planName ?? "" })}
                </p>
              </div>
              {!on ? (
                <Button variant="outline" size="sm" asChild onClick={() => visit(s.key)}>
                  <Link href={s.href as "/dashboard/organization/users/roles"}>
                    {t(`steps.${s.key}.cta`)}
                  </Link>
                </Button>
              ) : null}
            </li>
          );
        })}
      </ol>
      <div className="flex justify-end">
        <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={hide}>
          {t("hide")}
        </Button>
      </div>
    </section>
  );
}
