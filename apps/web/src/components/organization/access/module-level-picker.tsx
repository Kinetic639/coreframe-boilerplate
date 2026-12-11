"use client";

import { ACCESS_MODULES } from "@repo/contracts/access-levels";
import { cn } from "@/lib/utils";
import { useAccessLabels } from "./use-access-labels";

interface ModuleLevelPickerProps {
  moduleKey: string;
  value: string | null;
  onChange: (level: string | null) => void;
  disabled?: boolean;
  noneLabel: string;
  /** Accessible name of the group, e.g. the module's name. */
  label: string;
}

/**
 * Segmented choice of one level for a module: none, then the module's levels
 * from lowest to highest. Arrow keys move between options (radio group).
 */
export function ModuleLevelPicker({
  moduleKey,
  value,
  onChange,
  disabled,
  noneLabel,
  label,
}: ModuleLevelPickerProps) {
  const labels = useAccessLabels();
  const mod = ACCESS_MODULES.find((m) => m.key === moduleKey);
  if (!mod) return null;
  const options: { key: string | null; name: string }[] = [
    { key: null, name: noneLabel },
    ...[...mod.levels]
      .sort((a, b) => a.rank - b.rank)
      .map((l) => ({ key: l.key, name: labels.level(mod.key, l.key) ?? l.key })),
  ];
  const index = Math.max(
    0,
    options.findIndex((o) => o.key === value)
  );

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (disabled) return;
    const step =
      e.key === "ArrowRight" || e.key === "ArrowDown"
        ? 1
        : e.key === "ArrowLeft" || e.key === "ArrowUp"
          ? -1
          : 0;
    if (!step) return;
    e.preventDefault();
    const next = options[(index + step + options.length) % options.length];
    onChange(next.key);
    const group = e.currentTarget;
    requestAnimationFrame(() =>
      (group.querySelector('[aria-checked="true"]') as HTMLButtonElement | null)?.focus()
    );
  };

  return (
    <div
      role="radiogroup"
      aria-label={label}
      onKeyDown={onKeyDown}
      className="inline-flex flex-wrap rounded-md border bg-muted/40 p-0.5"
    >
      {options.map((o, i) => {
        const on = i === index;
        return (
          <button
            key={o.key ?? "none"}
            type="button"
            role="radio"
            aria-checked={on}
            tabIndex={on ? 0 : -1}
            disabled={disabled}
            onClick={() => onChange(o.key)}
            className={cn(
              "h-7 rounded px-3 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed",
              on
                ? o.key
                  ? "bg-primary text-primary-foreground shadow-sm"
                  : "bg-background text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground"
            )}
          >
            {o.name}
          </button>
        );
      })}
    </div>
  );
}
