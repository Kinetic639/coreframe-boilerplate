"use client";

import { useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "react-toastify";
import { Copy, Plus, X } from "lucide-react";
import {
  addInventoryVariantCodeAction,
  removeInventoryVariantCodeAction,
} from "@/app/actions/warehouse/inventory";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type {
  InventoryProductVariantListRow,
  InventoryVariantCodeRow,
} from "@/lib/warehouse/inventory-types";
import { invalidateInventoryProducts } from "./inventory-product-query";

/**
 * Every code the product is known by: the SKU, EAN and the other codes (old
 * supplier codes, OE numbers). The quick import finds the product by any of
 * them, so a delivery with an old code lands on this card.
 */
export function ProductCodesSection({
  productId,
  sku,
  variants,
  codes,
  canManage,
  eanRow,
}: {
  productId: string;
  sku: string;
  variants: Pick<
    InventoryProductVariantListRow,
    "id" | "sku" | "name" | "barcode" | "is_default"
  >[];
  codes: InventoryVariantCodeRow[];
  canManage: boolean;
  /** The EAN as a row of its own (changed in place), for a product without variants. */
  eanRow?: ReactNode;
}) {
  const t = useTranslations("warehouseInventory.productCodes");
  const router = useRouter();
  const queryClient = useQueryClient();
  const [rows, setRows] = useState(codes);
  const [adding, setAdding] = useState(false);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const defaultVariant = variants.find((variant) => variant.is_default) ?? variants[0];
  const [variantId, setVariantId] = useState(defaultVariant?.id ?? "");
  const [isPending, startTransition] = useTransition();
  const showVariant = variants.length > 1;
  const barcodes = variants.filter((variant) => variant.barcode);

  const refresh = () => {
    router.refresh();
    void invalidateInventoryProducts(queryClient);
  };

  const add = () => {
    const value = code.trim();
    if (!value) {
      setError(t("codeRequired"));
      return;
    }
    startTransition(async () => {
      const result = await addInventoryVariantCodeAction({
        product_id: productId,
        variant_id: variantId,
        code: value,
      });
      if (!result.success || !("data" in result)) {
        setError("error" in result ? result.error : t("addFailed"));
        return;
      }
      setRows((current) => [...current, result.data]);
      setCode("");
      setError(null);
      setAdding(false);
      toast.success(t("added", { code: result.data.code }));
      refresh();
    });
  };

  const remove = (row: InventoryVariantCodeRow) => {
    startTransition(async () => {
      const result = await removeInventoryVariantCodeAction({
        product_id: productId,
        code_id: row.id,
      });
      if (!result.success) {
        toast.error("error" in result ? result.error : t("removeFailed"));
        return;
      }
      setRows((current) => current.filter((item) => item.id !== row.id));
      toast.success(t("removed", { code: row.code }));
      refresh();
    });
  };

  const copy = (value: string) => {
    void navigator.clipboard?.writeText(value).then(
      () => toast.info(t("copied", { code: value })),
      () => undefined
    );
  };

  return (
    <div className="grid gap-1">
      <dl className="grid gap-0.5 text-sm">
        <CodeRow label={t("sku")} value={sku} onCopy={copy} copyLabel={t("copy")} />
        {eanRow && !showVariant ? eanRow : null}
        {(eanRow && !showVariant ? [] : barcodes).map((variant) => (
          <CodeRow
            key={`ean-${variant.id}`}
            label={showVariant ? `${t("ean")} · ${variant.sku}` : t("ean")}
            value={variant.barcode!}
            onCopy={copy}
            copyLabel={t("copy")}
          />
        ))}
        {rows.map((row) => {
          const variant = variants.find((item) => item.id === row.variant_id);
          return (
            <CodeRow
              key={row.id}
              label={showVariant && variant ? `${t("other")} · ${variant.sku}` : t("other")}
              value={row.code}
              note={row.note}
              onCopy={copy}
              copyLabel={t("copy")}
              onRemove={canManage ? () => remove(row) : undefined}
              removeLabel={t("remove", { code: row.code })}
              disabled={isPending}
            />
          );
        })}
      </dl>
      {rows.length === 0 && !adding ? (
        <p className="text-xs text-muted-foreground">{t("emptyHint")}</p>
      ) : null}

      {canManage ? (
        adding ? (
          <form
            className="mt-2 grid gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              add();
            }}
          >
            <Label htmlFor="product-other-code" className="text-xs">
              {t("newCode")}
            </Label>
            <div className="flex gap-2">
              <Input
                id="product-other-code"
                value={code}
                maxLength={100}
                autoFocus
                className="h-8 font-mono"
                aria-invalid={!!error}
                aria-describedby={error ? "product-other-code-error" : undefined}
                onChange={(event) => {
                  setCode(event.target.value);
                  if (error) setError(null);
                }}
              />
              <Button type="submit" size="sm" disabled={isPending}>
                {t("add")}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => {
                  setAdding(false);
                  setError(null);
                }}
              >
                {t("cancel")}
              </Button>
            </div>
            {showVariant ? (
              <select
                aria-label={t("variant")}
                className="h-8 rounded-md border border-input bg-background px-2 text-sm"
                value={variantId}
                onChange={(event) => setVariantId(event.target.value)}
              >
                {variants.map((variant) => (
                  <option key={variant.id} value={variant.id}>
                    {variant.sku} · {variant.name}
                  </option>
                ))}
              </select>
            ) : null}
            {error ? (
              <p id="product-other-code-error" className="text-xs text-destructive">
                {error}
              </p>
            ) : (
              <p className="text-xs text-muted-foreground">{t("newCodeHint")}</p>
            )}
          </form>
        ) : (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="mt-1 h-8 justify-self-start px-2 text-muted-foreground"
            onClick={() => setAdding(true)}
          >
            <Plus className="mr-1.5 size-3.5" />
            {t("addCode")}
          </Button>
        )
      ) : null}
    </div>
  );
}

function CodeRow({
  label,
  value,
  note,
  onCopy,
  copyLabel,
  onRemove,
  removeLabel,
  disabled,
}: {
  label: string;
  value: string;
  note?: string | null;
  onCopy: (value: string) => void;
  copyLabel: string;
  onRemove?: () => void;
  removeLabel?: string;
  disabled?: boolean;
}) {
  return (
    <div className="group grid grid-cols-[minmax(6.5rem,0.8fr)_minmax(0,1.2fr)_auto] items-center gap-3 py-1.5">
      <dt className="truncate text-muted-foreground">{label}</dt>
      <dd className="min-w-0">
        <span className="break-all font-mono text-[13px]">{value}</span>
        {note ? <span className="block text-xs text-muted-foreground">{note}</span> : null}
      </dd>
      <div className="flex items-center">
        <button
          type="button"
          onClick={() => onCopy(value)}
          aria-label={`${copyLabel}: ${value}`}
          className="inline-grid size-7 place-items-center rounded-md text-muted-foreground opacity-0 hover:bg-muted hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100"
        >
          <Copy className="size-3.5" />
        </button>
        {onRemove ? (
          <button
            type="button"
            onClick={onRemove}
            disabled={disabled}
            aria-label={removeLabel}
            className="inline-grid size-7 place-items-center rounded-md text-muted-foreground opacity-0 hover:bg-muted hover:text-destructive focus-visible:opacity-100 group-hover:opacity-100"
          >
            <X className="size-3.5" />
          </button>
        ) : null}
      </div>
    </div>
  );
}
