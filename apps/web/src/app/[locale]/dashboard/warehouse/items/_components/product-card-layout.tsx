import type React from "react";
import { cn } from "@/lib/utils";

/** One titled block of the card's overview. */
export function CardSection({
  title,
  aside,
  children,
  className,
}: {
  title: string;
  aside?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section
      className={cn(
        "min-w-0 rounded-lg border bg-card px-4 py-3.5 shadow-surface-raised",
        className
      )}
    >
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">{title}</h3>
        {aside}
      </div>
      {children}
    </section>
  );
}

/**
 * A label and its value. An empty value leaves the row out (the card lists
 * what is missing in one line instead), unless `empty` says what to show.
 */
export function Prop({
  label,
  children,
  empty,
}: {
  label: string;
  children?: React.ReactNode;
  empty?: string;
}) {
  const blank = children === null || children === undefined || children === "";
  if (blank && empty === undefined) return null;
  return (
    <div className="grid grid-cols-[minmax(7rem,0.9fr)_minmax(0,1.1fr)] items-baseline gap-3 border-b py-2 text-sm last:border-b-0">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className={cn("min-w-0 break-words", blank && "text-muted-foreground")}>
        {blank ? empty : children}
      </dd>
    </div>
  );
}
