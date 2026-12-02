"use client";

import { useId, useRef, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Check, Pencil, X } from "lucide-react";
import { quickEditInventoryVariantAction } from "@/app/actions/warehouse/inventory";
import { cn } from "@/lib/utils";
import { invalidateInventoryProducts } from "./inventory-product-query";

export type QuickEditField = "sales_price" | "purchase_price" | "barcode" | "reorder_point";

/** The stored value as the input shows it: Polish decimal comma for numbers. */
function inputValue(value: number | string | null | undefined) {
  if (value == null) return "";
  return typeof value === "number" ? String(value).replace(".", ",") : value;
}

function isNumber(text: string) {
  const number = Number(text.replace(/\s/g, "").replace(",", "."));
  return Number.isFinite(number) && number >= 0;
}

/**
 * A row of the card whose value changes in place: the pencil opens an input
 * on the same row, Enter (or the tick) saves it at once, Escape leaves it.
 */
export function QuickEditProp({
  label,
  display,
  value,
  field,
  productId,
  variantId,
  suffix,
  layout = "prop",
}: {
  label: string;
  /** The value as the card shows it; empty shows a dash. */
  display: ReactNode;
  /** The stored value, what the input starts with. */
  value: number | string | null | undefined;
  field: QuickEditField;
  productId: string;
  variantId: string;
  /** Text after the input, e.g. the currency or the unit. */
  suffix?: string;
  /** "code": a row of the Kody list, monospaced and without a rule below. */
  layout?: "prop" | "code";
}) {
  const t = useTranslations("warehouseInventory.card.quickEdit");
  const router = useRouter();
  const queryClient = useQueryClient();
  const inputId = useId();
  const pencil = useRef<HTMLButtonElement>(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const numeric = field !== "barcode";
  const blank = display === null || display === undefined || display === "";

  const open = () => {
    setDraft(inputValue(value));
    setError(null);
    setEditing(true);
  };
  const close = () => {
    setEditing(false);
    setError(null);
    window.requestAnimationFrame(() => pencil.current?.focus());
  };
  const save = () => {
    const text = draft.trim();
    if (text === inputValue(value)) {
      close();
      return;
    }
    if (numeric && text && !isNumber(text)) {
      setError(t("number"));
      return;
    }
    startTransition(async () => {
      const result = await quickEditInventoryVariantAction({
        product_id: productId,
        variant_id: variantId,
        field,
        value: text,
      });
      if (!result.success) {
        setError("error" in result && result.error ? result.error : t("failed"));
        return;
      }
      await invalidateInventoryProducts(queryClient);
      router.refresh();
      close();
    });
  };

  return (
    <div
      className={cn(
        "grid items-baseline gap-3 text-sm",
        layout === "code"
          ? "grid-cols-[minmax(6.5rem,0.8fr)_minmax(0,1.2fr)] py-1.5"
          : "grid-cols-[minmax(7rem,0.9fr)_minmax(0,1.1fr)] border-b py-2 last:border-b-0"
      )}
    >
      <dt className="text-muted-foreground">
        {editing ? <label htmlFor={inputId}>{label}</label> : label}
      </dt>
      <dd className="min-w-0">
        {editing ? (
          <div className="grid gap-1">
            <div className="flex items-center gap-1.5">
              <input
                id={inputId}
                autoFocus
                value={draft}
                disabled={isPending}
                inputMode={numeric ? "decimal" : "numeric"}
                maxLength={120}
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? `${inputId}-error` : undefined}
                onChange={(event) => {
                  setDraft(event.target.value);
                  if (error) setError(null);
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    save();
                  }
                  if (event.key === "Escape") {
                    event.preventDefault();
                    close();
                  }
                }}
                className={cn(
                  "h-8 w-full min-w-0 rounded-md border bg-background px-2 text-sm tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  !numeric && "font-mono",
                  error && "border-destructive"
                )}
              />
              {suffix ? <span className="shrink-0 text-muted-foreground">{suffix}</span> : null}
              <button
                type="button"
                onClick={save}
                disabled={isPending}
                aria-label={t("save", { label })}
                className="inline-grid size-8 shrink-0 place-items-center rounded-md bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-60"
              >
                <Check className="size-4" aria-hidden />
              </button>
              <button
                type="button"
                onClick={close}
                disabled={isPending}
                aria-label={t("cancel")}
                className="inline-grid size-8 shrink-0 place-items-center rounded-md border text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <X className="size-4" aria-hidden />
              </button>
            </div>
            {error ? (
              <p id={`${inputId}-error`} role="alert" className="text-xs text-destructive">
                {error}
              </p>
            ) : null}
          </div>
        ) : (
          <span className="group/quick flex min-w-0 items-baseline gap-1.5">
            <span
              className={cn(
                "min-w-0 break-words",
                layout === "code" && "break-all font-mono text-[13px]",
                blank && "text-muted-foreground"
              )}
            >
              {blank ? "—" : display}
            </span>
            <button
              ref={pencil}
              type="button"
              onClick={open}
              aria-label={t("edit", { label })}
              title={t("edit", { label })}
              className="inline-grid size-6 shrink-0 translate-y-0.5 place-items-center rounded text-muted-foreground opacity-60 hover:bg-muted hover:text-foreground hover:opacity-100 focus-visible:opacity-100 group-hover/quick:opacity-100"
            >
              <Pencil className="size-3.5" aria-hidden />
            </button>
          </span>
        )}
      </dd>
    </div>
  );
}
