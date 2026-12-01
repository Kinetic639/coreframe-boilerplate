"use client";

import { useTranslations } from "next-intl";
import { Loader2, RotateCw, TriangleAlert } from "lucide-react";
import type { InventoryImageUpload } from "@/hooks/queries/warehouse/use-inventory-image-uploads";

/**
 * What a photo tile shows while its file is on the way, like an attachment
 * of a task: a progress bar at the bottom of the photo, or, when sending
 * failed, the reason and a retry button. Nothing once the photo is in.
 */
export function ProductPhotoUploadState({
  image,
  onRetry,
}: {
  image: Pick<InventoryImageUpload, "status" | "progress" | "name"> | undefined;
  onRetry: () => void;
}) {
  const t = useTranslations("warehouseInventory.productForm.photoUpload");
  if (!image || image.status === "done") return null;
  if (image.status === "failed") {
    return (
      <div className="absolute inset-x-0 bottom-0 flex items-center gap-1.5 bg-destructive/90 px-2 py-1.5 text-[11px] text-white">
        <TriangleAlert className="size-3.5 shrink-0" aria-hidden />
        <span className="min-w-0 flex-1 truncate">{t("failed")}</span>
        <button
          type="button"
          onClick={onRetry}
          aria-label={t("retry", { name: image.name })}
          className="grid size-6 shrink-0 place-items-center rounded hover:bg-white/20"
        >
          <RotateCw className="size-3.5" />
        </button>
      </div>
    );
  }
  const percent = Math.round(image.progress * 100);
  return (
    <>
      <div className="pointer-events-none absolute inset-0 bg-background/40" aria-hidden />
      <div
        className="absolute inset-x-0 bottom-0 grid gap-1 bg-background/90 px-2 py-1.5"
        role="progressbar"
        aria-label={t("uploading", { name: image.name })}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
      >
        <span className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
          <Loader2 className="size-3 shrink-0 animate-spin" aria-hidden />
          {t("progress", { percent })}
        </span>
        <span className="h-1 overflow-hidden rounded-full bg-muted">
          <span
            className="block h-full bg-primary transition-[width]"
            style={{ width: `${percent}%` }}
          />
        </span>
      </div>
    </>
  );
}
