import {
  ArrowUpRight,
  MapPin,
  ScanLine,
  Ticket,
  ListTodo,
  Activity,
  CircleCheck,
  Inbox,
} from "lucide-react";
import { Link } from "@/i18n/navigation";
import { Card, CardContent, CardHeader, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import type { HomeCopy } from "../_lib/copy";
import type { HomeAction } from "../_lib/model";

const actionConfig = {
  tools: { href: "/dashboard/tools", icon: ScanLine },
  locations: { href: "/dashboard/warehouse/locations", icon: MapPin },
  putaway: { href: "/dashboard/warehouse/putaway", icon: Inbox },
  tickets: { href: "/dashboard/help-desk/tickets", icon: Ticket },
  tasks: { href: "/dashboard/planning/tasks", icon: ListTodo },
} as const;
export interface ActionMetric {
  value: number;
  label: string;
  tone: "attention" | "default";
}

export function QuickActions({
  actions,
  copy,
  metrics = {},
}: {
  actions: HomeAction[];
  copy: HomeCopy;
  metrics?: Partial<Record<HomeAction, ActionMetric>>;
}) {
  return (
    <section aria-labelledby="home-actions">
      <h2 id="home-actions" className="sr-only">
        {copy.actions}
      </h2>
      {actions.length === 0 ? (
        <p className="text-sm text-card-foreground/80">{copy.noActions}</p>
      ) : (
        <div className="grid grid-cols-2 gap-px overflow-hidden rounded-md border bg-border md:grid-cols-[repeat(auto-fit,minmax(11rem,1fr))] max-md:[&>*:last-child:nth-child(odd)]:col-span-2">
          {actions.map((action) => {
            const { href, icon: Icon } = actionConfig[action];
            const metric = metrics[action];
            return (
              <Link
                key={action}
                href={href}
                prefetch={false}
                data-tone={metric?.tone}
                className="group flex min-w-0 flex-col gap-1.5 bg-card p-3 text-card-foreground transition-colors duration-150 hover:bg-accent/50 focus-visible:z-10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              >
                <div className="flex items-center gap-2">
                  <span className="rounded bg-primary/10 p-1 text-primary">
                    <Icon aria-hidden="true" className="size-3.5" />
                  </span>
                  <p className="min-w-0 flex-1 truncate text-sm font-medium">{copy[action]}</p>
                  <ArrowUpRight
                    aria-hidden="true"
                    className="size-3.5 shrink-0 text-muted-foreground transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-primary motion-reduce:transform-none"
                  />
                </div>
                {metric ? (
                  <p className="flex min-w-0 items-baseline gap-1.5">
                    <span
                      className={`text-xl font-semibold tabular-nums tracking-tight ${metric.tone === "attention" ? "text-amber-700 dark:text-amber-300" : ""}`}
                    >
                      {metric.value}
                    </span>
                    <span className="min-w-0 truncate text-xs text-muted-foreground">
                      {metric.label}
                    </span>
                  </p>
                ) : (
                  <p className="line-clamp-2 text-xs leading-4 text-muted-foreground">
                    {copy[`${action}Description`]}
                  </p>
                )}
              </Link>
            );
          })}
        </div>
      )}
    </section>
  );
}
export function WidgetFrame({
  id,
  title,
  description,
  children,
  count,
  tone = "default",
}: {
  id: string;
  title: string;
  description: string;
  children: React.ReactNode;
  count?: number;
  tone?: "default" | "attention";
}) {
  return (
    <section aria-labelledby={id} className="min-w-0">
      <Card
        className={`h-full rounded-md shadow-none ${tone === "attention" ? "border-l-2 border-l-amber-500/70" : ""}`}
      >
        <CardHeader className="space-y-1 p-4 pb-3">
          <div className="flex items-center gap-2">
            <h2 id={id} className="text-sm font-semibold">
              {title}
            </h2>
            {count !== undefined ? (
              <Badge
                className={
                  tone === "attention"
                    ? "bg-amber-500/10 text-amber-700 hover:bg-amber-500/10 dark:text-amber-300 tabular-nums"
                    : "bg-primary/10 text-primary hover:bg-primary/10 tabular-nums"
                }
              >
                {count}
              </Badge>
            ) : null}
          </div>
          <CardDescription className="text-xs leading-4">{description}</CardDescription>
        </CardHeader>
        <CardContent className="px-4 pb-4">{children}</CardContent>
      </Card>
    </section>
  );
}
/** One-line empty state: a zero should not take half the screen. */
export function WidgetCompactEmpty({
  icon = "check",
  title,
  children,
  ...rest
}: {
  icon?: "check" | "activity";
  title: string;
  children?: React.ReactNode;
} & Record<`data-${string}`, string | boolean>) {
  const Icon = icon === "activity" ? Activity : CircleCheck;
  return (
    <div
      {...rest}
      className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-md border bg-card px-3 py-2 text-sm"
    >
      <p className="flex min-w-0 items-center gap-2">
        <Icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0 truncate">{title}</span>
      </p>
      {children}
    </div>
  );
}
export function WidgetUnavailable({ copy }: { copy: HomeCopy }) {
  return (
    <div role="status" className="rounded-md border border-dashed p-5 text-sm">
      <p className="font-medium">{copy.unavailable}</p>
      <p className="mt-2 leading-6 text-card-foreground/80">{copy.unavailableDescription}</p>
    </div>
  );
}
export function WidgetSkeleton({ label }: { label: string }) {
  return (
    <Card role="status" aria-label={label} className="space-y-3 rounded-md p-4 shadow-none">
      <span className="sr-only">{label}</span>
      <Skeleton className="h-5 w-40" />
      {[0, 1, 2].map((i) => (
        <Skeleton key={i} className="h-9 w-full" />
      ))}
    </Card>
  );
}

export function OverviewSkeleton({ label }: { label: string }) {
  return (
    <div
      role="status"
      aria-label={label}
      className="grid grid-cols-2 gap-px overflow-hidden rounded-md border bg-border md:grid-cols-[repeat(auto-fit,minmax(11rem,1fr))]"
    >
      <span className="sr-only">{label}</span>
      {[0, 1, 2, 3].map((item) => (
        <div key={item} className="space-y-2.5 bg-card p-3">
          <Skeleton className="h-5 w-28 max-w-full" />
          <Skeleton className="h-6 w-20" />
        </div>
      ))}
    </div>
  );
}
