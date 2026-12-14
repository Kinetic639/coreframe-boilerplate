"use client";

import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** Bottom bar of a games view: actions, full width on a phone */
export function GameFooter({ children }: { children: ReactNode }) {
  return (
    <div className="flex shrink-0 items-center gap-2 border-t px-3.5 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
      {children}
    </div>
  );
}

export function PrimaryButton({
  children,
  className,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      {...props}
      className={cn(
        "flex h-11 items-center justify-center gap-1.5 rounded-md bg-primary px-4 text-[13px] font-semibold text-primary-foreground disabled:opacity-50",
        className
      )}
    >
      {children}
    </button>
  );
}

export function SecondaryButton({
  children,
  className,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      {...props}
      className={cn(
        "flex h-11 items-center justify-center gap-1.5 rounded-md border bg-background px-4 text-[13px] hover:bg-muted disabled:opacity-50",
        className
      )}
    >
      {children}
    </button>
  );
}

/** A seat's colour as a round chip */
export function SeatDot({ color, size = 12 }: { color: string; size?: number }) {
  return (
    <span
      aria-hidden
      className="shrink-0 rounded-full shadow-[inset_-2px_-2px_0_rgba(0,0,0,0.18)]"
      style={{ width: size, height: size, background: color }}
    />
  );
}
