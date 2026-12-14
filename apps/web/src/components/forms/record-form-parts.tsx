"use client";

import type { KeyboardEvent, ReactNode } from "react";
import { AlertCircle, Check, ChevronDown } from "lucide-react";
import { cn } from "@/utils";

export type SectionStatus = "done" | "error" | "empty";

/**
 * The pieces of a record form (new product, counterparty, contact): section
 * cards, fields, a segmented choice and the list of sections beside the form.
 */

/** A section of the form as a card, with an anchor the side list and errors jump to. */
export function FormCard({
  id,
  title,
  hint,
  aside,
  savesAtOnce,
  className,
  children,
}: {
  id: string;
  title: string;
  hint?: string;
  /** Shown at the end of the title row, e.g. that the section was just saved. */
  aside?: ReactNode;
  /** The section saves its own changes, so typing in it leaves the form unchanged. */
  savesAtOnce?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section
      id={`section-${id}`}
      tabIndex={-1}
      aria-labelledby={`section-${id}-title`}
      data-saves-at-once={savesAtOnce ? "" : undefined}
      className={cn(
        "grid min-w-0 scroll-mt-20 grid-cols-[minmax(0,1fr)] gap-4 rounded-xl border bg-background p-5 shadow-sm focus:outline-none",
        className
      )}
    >
      <div className="flex items-baseline gap-2">
        <h2 id={`section-${id}-title`} className="text-base font-semibold">
          {title}
          {hint ? (
            <span className="ml-2 text-xs font-normal text-muted-foreground">{hint}</span>
          ) : null}
        </h2>
        {aside ? <span className="ml-auto shrink-0">{aside}</span> : null}
      </div>
      {children}
    </section>
  );
}

/** A quiet note at a section that saves at once: its last change is stored. */
export function SavedMark({ label }: { label: string }) {
  return (
    <span
      role="status"
      className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-400"
    >
      <Check className="size-3.5" aria-hidden />
      {label}
    </span>
  );
}

/** An optional section, folded until opened (or until an error in it needs fixing). */
export function FoldCard({
  id,
  title,
  summary,
  open,
  onOpenChange,
  tone,
  aside,
  className,
  children,
}: {
  id: string;
  title: string;
  summary?: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  tone?: "error";
  aside?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <details
      id={`section-${id}`}
      open={open}
      onToggle={(event) => {
        const next = event.currentTarget.open;
        if (next !== open) onOpenChange(next);
      }}
      className={cn(
        "group scroll-mt-20 rounded-xl border bg-background shadow-sm",
        tone === "error" && "border-destructive/60",
        className
      )}
    >
      <summary className="flex cursor-pointer list-none items-center gap-3 rounded-xl px-5 py-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
        <span className="text-sm font-semibold">{title}</span>
        {summary ? (
          <span
            className={cn(
              "ml-auto truncate text-xs",
              tone === "error" ? "text-destructive" : "text-muted-foreground"
            )}
          >
            {summary}
          </span>
        ) : (
          <span className="ml-auto" />
        )}
        {aside}
        <ChevronDown
          className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180 motion-reduce:transition-none"
          aria-hidden
        />
      </summary>
      <div className="grid gap-4 border-t px-5 py-4">{children}</div>
    </details>
  );
}

/** A label above its control, with a hint or an error below. */
export function FormField({
  id,
  label,
  required,
  hint,
  error,
  errorExtra,
  children,
}: {
  id?: string;
  label: string;
  required?: boolean;
  hint?: ReactNode;
  error?: string;
  errorExtra?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="grid content-start gap-1.5">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
        {required ? (
          <span className="ml-0.5 text-destructive" aria-hidden>
            *
          </span>
        ) : null}
      </label>
      {children}
      {error ? (
        <FieldError id={id ? `${id}-error` : undefined}>
          {error} {errorExtra}
        </FieldError>
      ) : hint ? (
        <p id={id ? `${id}-hint` : undefined} className="text-xs text-muted-foreground">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

export function FieldError({ id, children }: { id?: string; children: ReactNode }) {
  return (
    <p id={id} className="mt-1 flex items-start gap-1.5 text-xs text-destructive">
      <AlertCircle className="mt-px size-3.5 shrink-0" aria-hidden />
      <span>{children}</span>
    </p>
  );
}

/** A choice of a few options shown side by side (a radio group). */
export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
  disabled = false,
}: {
  label: string;
  value: T;
  options: Array<{ value: T; label: string }>;
  onChange: (value: T) => void;
  disabled?: boolean;
}) {
  const move = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const step =
      event.key === "ArrowRight" || event.key === "ArrowDown"
        ? 1
        : event.key === "ArrowLeft" || event.key === "ArrowUp"
          ? -1
          : 0;
    if (!step) return;
    event.preventDefault();
    const next = options[(index + step + options.length) % options.length];
    onChange(next.value);
    const group = event.currentTarget.parentElement;
    window.requestAnimationFrame(() =>
      group?.querySelector<HTMLButtonElement>(`[data-value="${CSS.escape(next.value)}"]`)?.focus()
    );
  };

  return (
    <div
      role="radiogroup"
      aria-label={label}
      aria-disabled={disabled || undefined}
      className={cn(
        "inline-flex max-w-full flex-wrap gap-0.5 justify-self-start rounded-lg bg-muted p-1",
        disabled && "opacity-60"
      )}
    >
      {options.map((option, index) => {
        const selected = option.value === value;
        return (
          <button
            key={option.value || "none"}
            type="button"
            role="radio"
            aria-checked={selected}
            tabIndex={selected ? 0 : -1}
            data-value={option.value}
            disabled={disabled}
            onClick={() => onChange(option.value)}
            onKeyDown={(event) => move(event, index)}
            className={cn(
              "rounded-md px-3 py-1.5 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none",
              selected
                ? "bg-background font-medium text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground",
              disabled && "cursor-not-allowed"
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

/** The list of sections beside the form: where each one stands, a click jumps to it. */
export function SectionNav({
  title,
  optionalLabel,
  sections,
  statusLabels,
  onSelect,
}: {
  title: string;
  optionalLabel: string;
  statusLabels: Record<SectionStatus, string>;
  sections: Array<{ id: string; label: string; status: SectionStatus; optional?: boolean }>;
  onSelect: (id: string) => void;
}) {
  const required = sections.filter((section) => !section.optional);
  const optional = sections.filter((section) => section.optional);
  const item = (section: (typeof sections)[number]) => (
    <li key={section.id}>
      <button
        type="button"
        onClick={() => onSelect(section.id)}
        className="flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <StatusDot status={section.status} />
        <span className={cn(section.status === "error" && "text-destructive")}>
          {section.label}
        </span>
        <span className="sr-only">, {statusLabels[section.status]}</span>
      </button>
    </li>
  );
  return (
    <nav aria-label={title} className="grid gap-2">
      <p className="px-2 text-sm font-semibold">{title}</p>
      <ul className="grid gap-0.5">{required.map(item)}</ul>
      {optional.length > 0 ? (
        <>
          <p className="mt-2 px-2 text-xs text-muted-foreground">{optionalLabel}</p>
          <ul className="grid gap-0.5">{optional.map(item)}</ul>
        </>
      ) : null}
    </nav>
  );
}

function StatusDot({ status }: { status: SectionStatus }) {
  if (status === "done") {
    return (
      <span className="grid size-4 shrink-0 place-items-center rounded-full bg-emerald-600 text-white">
        <Check className="size-3" aria-hidden />
      </span>
    );
  }
  if (status === "error") {
    return (
      <span className="grid size-4 shrink-0 place-items-center rounded-full bg-destructive text-destructive-foreground">
        <AlertCircle className="size-3" aria-hidden />
      </span>
    );
  }
  return (
    <span
      className="size-4 shrink-0 rounded-full border-2 border-muted-foreground/30"
      aria-hidden
    />
  );
}
