"use client";

import { forwardRef, useId, useState, type ComponentPropsWithoutRef, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Check, Loader2, MoreHorizontal, Plus, X, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * The pieces every CRM card (counterparty, contact, employee) is built
 * from, so the cards look and behave the same: a header with the avatar,
 * name and one "more" menu, a tab bar, and panels with label/value rows.
 */

/** Header: avatar, the name with badges, a line under it, extras and the ⋯ menu. */
export function CardHeader({
  avatar,
  title,
  badges,
  subtitle,
  children,
  menu,
  footer,
}: {
  avatar: ReactNode;
  title: ReactNode;
  badges?: ReactNode;
  subtitle?: ReactNode;
  /** Shown under the name block, e.g. tags. */
  children?: ReactNode;
  menu?: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <div className="border-b px-4 pt-4 pb-3 sm:px-5">
      <div className="flex items-start gap-3">
        {avatar}
        <div className="min-w-0 flex-1">
          {/* Name and the line under it together are as tall as the avatar. */}
          <div
            className={cn(
              "flex min-h-11 flex-col",
              subtitle ? "justify-between" : "justify-center"
            )}
          >
            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
              <h2 className="mr-1 min-w-0 text-lg leading-tight font-semibold [overflow-wrap:anywhere]">
                {title}
              </h2>
              {badges}
            </div>
            {subtitle ? (
              <p className="truncate text-xs leading-4 text-muted-foreground">{subtitle}</p>
            ) : null}
          </div>
          {children}
        </div>
        {menu}
      </div>
      {footer}
    </div>
  );
}

/** The avatar square/circle: a photo, or initials. */
export function CardAvatar({
  initials,
  src,
  className,
  children,
  badge,
}: {
  initials: string;
  src?: string | null;
  className?: string;
  children?: ReactNode;
  /** Drawn over the avatar's edge (not clipped), e.g. an online dot. */
  badge?: ReactNode;
}) {
  const face = (
    <span
      className={cn(
        "relative grid size-11 shrink-0 place-items-center overflow-hidden bg-primary/10 text-sm font-semibold text-primary",
        "rounded-lg",
        className
      )}
    >
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt="" className="size-full object-cover" />
      ) : (
        <span aria-hidden>{initials}</span>
      )}
      {children}
    </span>
  );
  if (!badge) return face;
  return (
    <span className="relative shrink-0">
      {face}
      {badge}
    </span>
  );
}

/** The ⋯ button that opens a card's menu; a spinner while something saves. */
export const CardMenuTrigger = forwardRef<
  HTMLButtonElement,
  ComponentPropsWithoutRef<typeof Button> & { label: string; pending?: boolean }
>(function CardMenuTrigger({ label, pending, className, ...props }, ref) {
  return (
    <Button
      ref={ref}
      size="sm"
      variant="outline"
      className={cn("size-8 shrink-0 p-0", className)}
      aria-label={label}
      title={label}
      {...props}
    >
      {pending ? (
        <Loader2 className="size-4 animate-spin" />
      ) : (
        <MoreHorizontal className="size-4" />
      )}
    </Button>
  );
});

export interface CardTab<T extends string> {
  id: T;
  label: string;
  count?: number;
}

/** The sticky tab bar under a card's header. */
export function CardTabs<T extends string>({
  label,
  tabs,
  active,
  onTab,
}: {
  label: string;
  tabs: CardTab<T>[];
  active: NoInfer<T>;
  onTab: (tab: NoInfer<T>) => void;
}) {
  return (
    <div
      role="tablist"
      aria-label={label}
      className="sticky top-0 z-10 flex gap-1 overflow-x-auto overflow-y-hidden [scrollbar-width:none] border-b bg-background/95 px-3 backdrop-blur-sm sm:px-4"
    >
      {tabs.map((item) => (
        <button
          key={item.id}
          type="button"
          role="tab"
          aria-selected={active === item.id}
          onClick={() => onTab(item.id)}
          className={cn(
            "-mb-px inline-flex shrink-0 items-center gap-1.5 border-b-2 px-2.5 py-2.5 text-[13px] transition-colors",
            active === item.id
              ? "border-primary font-medium text-foreground"
              : "border-transparent text-muted-foreground hover:text-foreground"
          )}
        >
          {item.label}
          {item.count ? (
            <span className="rounded bg-muted px-1 text-[10px] tabular-nums text-muted-foreground">
              {item.count}
            </span>
          ) : null}
        </button>
      ))}
    </div>
  );
}

export function Panel({
  title,
  action,
  children,
  className,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("min-w-0 rounded-lg border bg-background", className)}>
      <header className="flex items-center justify-between gap-2 border-b px-3.5 py-2">
        <h3 className="text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
          {title}
        </h3>
        {action}
      </header>
      <div className="p-3.5">{children}</div>
    </section>
  );
}

/** A label/value list; put `Row`s in it. */
export function Rows({ children }: { children: ReactNode }) {
  return (
    <dl className="grid gap-x-4 gap-y-2 text-sm sm:grid-cols-[140px_minmax(0,1fr)]">{children}</dl>
  );
}

export function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-xs text-muted-foreground sm:pt-0.5">{label}</dt>
      <dd className="min-w-0 break-words">{children || "—"}</dd>
    </>
  );
}

/**
 * A phone number or e-mail with small icon buttons after it (call, write).
 * The value stays a link too.
 */
export function ReachValue({
  value,
  href,
  actions,
}: {
  value: string;
  href: string;
  actions: Array<{ href: string; icon: LucideIcon; label: string }>;
}) {
  return (
    <span className="-my-1 inline-flex max-w-full min-w-0 items-center gap-1">
      <a href={href} className="min-w-0 truncate hover:underline" title={value}>
        {value}
      </a>
      {actions.map((action) => (
        <Button
          key={action.href}
          asChild
          variant="ghost"
          size="icon"
          className="size-7 shrink-0 text-muted-foreground hover:text-foreground"
        >
          <a href={action.href} aria-label={action.label} title={action.label}>
            <action.icon className="size-3.5" />
          </a>
        </Button>
      ))}
    </span>
  );
}

/** A small initials avatar with a name and a line under it (lists in panels). */
export function PersonLine({
  initials,
  name,
  detail,
  tone = "muted",
  trailing,
}: {
  initials: string;
  name: ReactNode;
  detail?: ReactNode;
  tone?: "muted" | "primary";
  trailing?: ReactNode;
}) {
  return (
    <span className="flex min-w-0 items-center gap-2.5">
      <span
        aria-hidden
        className={cn(
          "grid size-8 shrink-0 place-items-center rounded-md text-[11px] font-medium",
          tone === "primary" ? "bg-primary/10 text-primary" : "bg-muted"
        )}
      >
        {initials}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">{name}</span>
        {detail ? (
          <span className="block truncate text-xs text-muted-foreground">{detail}</span>
        ) : null}
      </span>
      {trailing}
    </span>
  );
}

/** Tags shown as chips; "+ tag" opens a field in place, Enter saves. */
export function InlineTags({
  tags,
  suggestions,
  editable,
  onSave,
}: {
  tags: string[];
  suggestions: string[];
  editable: boolean;
  onSave: (tags: string[]) => void;
}) {
  const t = useTranslations("modules.crm.ui");
  const [adding, setAdding] = useState(false);
  const [text, setText] = useState("");
  const listId = useId();
  if (!tags.length && !editable) return null;
  const add = () => {
    const value = text.trim().slice(0, 40);
    setText("");
    setAdding(false);
    if (value && !tags.includes(value)) onSave([...tags, value]);
  };
  return (
    <div className="mt-2 flex flex-wrap items-center gap-1">
      {tags.map((tag) => (
        <span
          key={tag}
          className="inline-flex items-center gap-1 rounded-full border bg-muted/50 px-2 py-0.5 text-[11px]"
        >
          {tag}
          {editable ? (
            <button
              type="button"
              aria-label={t("form.removeTag", { tag })}
              className="text-muted-foreground hover:text-foreground"
              onClick={() => onSave(tags.filter((item) => item !== tag))}
            >
              <X className="size-3" />
            </button>
          ) : null}
        </span>
      ))}
      {editable ? (
        adding ? (
          <span className="inline-flex items-center gap-1">
            <input
              autoFocus
              list={listId}
              value={text}
              maxLength={40}
              aria-label={t("form.tags")}
              onChange={(event) => setText(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  add();
                }
                if (event.key === "Escape") {
                  event.stopPropagation();
                  setAdding(false);
                }
              }}
              onBlur={add}
              className="h-6 w-28 rounded-full border bg-background px-2 text-[11px] outline-none focus:ring-2 focus:ring-ring"
            />
            <datalist id={listId}>
              {suggestions
                .filter((item) => !tags.includes(item))
                .map((item) => (
                  <option key={item} value={item} />
                ))}
            </datalist>
            <Check className="size-3 text-muted-foreground" aria-hidden />
          </span>
        ) : (
          <button
            type="button"
            onClick={() => setAdding(true)}
            className="inline-flex items-center gap-0.5 rounded-full border border-dashed px-2 py-0.5 text-[11px] text-muted-foreground hover:border-solid hover:text-foreground"
          >
            <Plus className="size-3" />
            {t("card.tag")}
          </button>
        )
      ) : null}
    </div>
  );
}
