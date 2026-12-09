import { cn } from "@/lib/utils";

/**
 * Chips in one line for a table cell: at most `max` shown, the rest as
 * "+n" (with all of them in the tooltip). Long chips are cut with "…",
 * so a narrow column never wraps and the row keeps its height.
 */
export function ChipList({
  items,
  max = 2,
  chipClassName,
}: {
  items: Array<{ key: string; label: string }>;
  max?: number;
  chipClassName?: string;
}) {
  if (!items.length) return <>—</>;
  const shown = items.slice(0, max);
  const rest = items.length - shown.length;
  return (
    <span
      className="flex min-w-0 flex-nowrap items-center gap-1 overflow-hidden"
      title={items.map((item) => item.label).join(", ")}
    >
      {shown.map((item) => (
        <span
          key={item.key}
          className={cn(
            "min-w-0 shrink truncate rounded-full border bg-muted/50 px-1.5 text-[11px] leading-5",
            chipClassName
          )}
        >
          {item.label}
        </span>
      ))}
      {rest > 0 ? (
        <span className="shrink-0 rounded-full bg-muted px-1.5 text-[11px] leading-5 text-muted-foreground tabular-nums">
          +{rest}
        </span>
      ) : null}
    </span>
  );
}
