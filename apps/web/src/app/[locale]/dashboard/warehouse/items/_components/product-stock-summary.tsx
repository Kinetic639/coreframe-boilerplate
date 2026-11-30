import { cn } from "@/lib/utils";

/**
 * On hand split into available, reserved and blocked, as numbers and as one
 * bar. Colours follow the stock legend used elsewhere (available green,
 * reserved blue, blocked red).
 */
export function ProductStockSummary({
  onHand,
  available,
  reserved,
  blocked,
  unit,
  labels,
  className,
}: {
  onHand: number;
  available: number;
  reserved: number;
  blocked: number;
  unit: string;
  labels: { onHand: string; available: string; reserved: string; blocked: string };
  className?: string;
}) {
  const parts = [
    {
      key: "available",
      value: Math.max(available, 0),
      label: labels.available,
      color: "bg-emerald-600",
      text: "text-emerald-700 dark:text-emerald-400",
    },
    {
      key: "reserved",
      value: Math.max(reserved, 0),
      label: labels.reserved,
      color: "bg-indigo-500",
      text: "text-indigo-600 dark:text-indigo-400",
    },
    {
      key: "blocked",
      value: Math.max(blocked, 0),
      label: labels.blocked,
      color: "bg-red-600",
      text: "text-red-600 dark:text-red-400",
    },
  ];
  const total = parts.reduce((sum, part) => sum + part.value, 0);

  return (
    <div className={cn("grid gap-3", className)}>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4">
        <div className="min-w-0">
          <dd className="text-3xl font-semibold tabular-nums leading-none">
            {onHand}
            <span className="ml-1 text-sm font-normal text-muted-foreground">{unit}</span>
          </dd>
          <dt className="mt-1.5 truncate text-xs text-muted-foreground">{labels.onHand}</dt>
        </div>
        {parts.map((part) => (
          <div key={part.key} className="min-w-0">
            <dd
              className={cn(
                "text-3xl font-semibold tabular-nums leading-none",
                part.value ? part.text : "text-muted-foreground"
              )}
            >
              {part.value}
            </dd>
            <dt className="mt-1.5 flex items-center gap-1.5 truncate text-xs text-muted-foreground">
              <span className={cn("size-2 shrink-0 rounded-sm", part.color)} aria-hidden />
              {part.label}
            </dt>
          </div>
        ))}
      </dl>
      <div className="flex h-2 gap-0.5 overflow-hidden rounded-full bg-muted" aria-hidden>
        {total > 0
          ? parts
              .filter((part) => part.value > 0)
              .map((part) => (
                <span
                  key={part.key}
                  className={part.color}
                  style={{ width: `${(part.value / total) * 100}%` }}
                />
              ))
          : null}
      </div>
    </div>
  );
}
