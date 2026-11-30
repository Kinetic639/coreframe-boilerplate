"use client";

import { useCallback, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { ChevronLeft, ChevronRight, Maximize2, Package, X } from "lucide-react";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { InventoryImage } from "@/components/warehouse/inventory-image";
import { cn } from "@/lib/utils";

export type GalleryImage = { id: string; url: string; alt: string };

/**
 * The product's main picture with its thumbnails. A click on the picture
 * opens all pictures full screen (arrows or swipe-free buttons to move, Esc
 * to close). `thumbnails` renders the row elsewhere, e.g. next to actions.
 */
export function ProductGallery({
  images,
  name,
  className,
  showThumbnails = true,
  index: controlledIndex,
  onIndexChange,
}: {
  images: GalleryImage[];
  name: string;
  className?: string;
  showThumbnails?: boolean;
  index?: number;
  onIndexChange?: (index: number) => void;
}) {
  const t = useTranslations("warehouseInventory.gallery");
  const [ownIndex, setOwnIndex] = useState(0);
  const index = Math.min(controlledIndex ?? ownIndex, Math.max(images.length - 1, 0));
  const setIndex = onIndexChange ?? setOwnIndex;
  const [open, setOpen] = useState(false);
  const current = images[index];

  return (
    <div className={cn("grid min-w-0 gap-2", className)}>
      <div className="group relative aspect-square overflow-hidden rounded-lg border bg-muted/30">
        {current ? (
          <button
            type="button"
            onClick={() => setOpen(true)}
            className="block size-full cursor-zoom-in focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            aria-label={t("open", { name })}
          >
            <InventoryImage
              src={current.url}
              variant="card"
              alt={current.alt}
              width={480}
              height={480}
              eager
              className="size-full object-contain"
            />
            <span className="absolute right-2 bottom-2 inline-grid size-8 place-items-center rounded-md bg-background/85 text-foreground shadow-sm opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
              <Maximize2 className="size-4" aria-hidden />
            </span>
          </button>
        ) : (
          <div className="grid size-full place-items-center text-muted-foreground">
            <Package className="size-10" aria-hidden />
            <span className="sr-only">{t("noImages")}</span>
          </div>
        )}
      </div>
      {showThumbnails ? (
        <GalleryThumbnails images={images} index={index} onSelect={setIndex} />
      ) : null}
      <ProductLightbox
        images={images}
        name={name}
        open={open}
        index={index}
        onIndexChange={setIndex}
        onOpenChange={setOpen}
      />
    </div>
  );
}

export function GalleryThumbnails({
  images,
  index,
  onSelect,
  size = 44,
}: {
  images: GalleryImage[];
  index: number;
  onSelect: (index: number) => void;
  size?: number;
}) {
  const t = useTranslations("warehouseInventory.gallery");
  if (images.length < 2) return null;
  return (
    <div className="flex flex-wrap gap-2" role="group" aria-label={t("thumbnails")}>
      {images.map((image, position) => (
        <button
          key={image.id}
          type="button"
          onClick={() => onSelect(position)}
          aria-label={t("show", { number: position + 1, total: images.length })}
          aria-pressed={position === index}
          className={cn(
            "overflow-hidden rounded-md border-2 bg-muted/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            position === index ? "border-primary" : "border-transparent hover:border-border"
          )}
          style={{ width: size, height: size }}
        >
          <InventoryImage
            src={image.url}
            variant="thumb"
            alt=""
            width={size}
            height={size}
            className="size-full object-cover"
          />
        </button>
      ))}
    </div>
  );
}

export function ProductLightbox({
  images,
  name,
  open,
  index,
  onIndexChange,
  onOpenChange,
}: {
  images: GalleryImage[];
  name: string;
  open: boolean;
  index: number;
  onIndexChange: (index: number) => void;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations("warehouseInventory.gallery");
  const count = images.length;
  const move = useCallback(
    (step: number) => {
      if (count < 2) return;
      onIndexChange((index + step + count) % count);
    },
    [count, index, onIndexChange]
  );

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "ArrowRight") move(1);
      if (event.key === "ArrowLeft") move(-1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, move]);

  const current = images[index];
  if (!current) return null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        hideClose
        className="flex h-[100dvh] max-h-none w-screen max-w-none flex-col gap-0 rounded-none border-0 bg-neutral-950 p-0 text-neutral-50 sm:rounded-none"
      >
        <DialogTitle className="sr-only">{name}</DialogTitle>
        <DialogDescription className="sr-only">{t("hint")}</DialogDescription>
        <header className="flex h-14 shrink-0 items-center gap-3 px-4">
          <span className="min-w-0 truncate text-sm">{name}</span>
          <span className="text-sm text-neutral-400 tabular-nums">
            {index + 1} / {count}
          </span>
          <DialogClose
            className="ml-auto inline-grid size-9 place-items-center rounded-md text-neutral-300 hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
            aria-label={t("close")}
          >
            <X className="size-5" />
          </DialogClose>
        </header>
        <div className="relative flex min-h-0 flex-1 items-center justify-center px-4 sm:px-16">
          {/* The full file, not a small version: this is where details are read. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            key={current.id}
            src={current.url}
            alt={current.alt}
            className="max-h-full max-w-full object-contain"
          />
          {count > 1 ? (
            <>
              <button
                type="button"
                onClick={() => move(-1)}
                aria-label={t("previous")}
                className="absolute left-2 top-1/2 inline-grid size-11 -translate-y-1/2 place-items-center rounded-full bg-white/10 text-white hover:bg-white/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60 sm:left-4"
              >
                <ChevronLeft className="size-6" />
              </button>
              <button
                type="button"
                onClick={() => move(1)}
                aria-label={t("next")}
                className="absolute right-2 top-1/2 inline-grid size-11 -translate-y-1/2 place-items-center rounded-full bg-white/10 text-white hover:bg-white/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60 sm:right-4"
              >
                <ChevronRight className="size-6" />
              </button>
            </>
          ) : null}
        </div>
        {count > 1 ? (
          <div className="flex shrink-0 justify-center gap-2 overflow-x-auto px-4 py-4">
            {images.map((image, position) => (
              <button
                key={image.id}
                type="button"
                onClick={() => onIndexChange(position)}
                aria-label={t("show", { number: position + 1, total: count })}
                aria-pressed={position === index}
                className={cn(
                  "size-14 shrink-0 overflow-hidden rounded-md border-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60",
                  position === index
                    ? "border-white"
                    : "border-transparent opacity-60 hover:opacity-100"
                )}
              >
                <InventoryImage
                  src={image.url}
                  variant="thumb"
                  alt=""
                  width={56}
                  height={56}
                  className="size-full object-cover"
                />
              </button>
            ))}
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

/** The product's own pictures (not a variant's), primary first, as gallery images. */
export function productGalleryImages(
  images: Array<{
    id: string;
    variant_id: string | null;
    public_url: string | null;
    storage_path: string | null;
    file_name: string | null;
    sort_order: number;
    is_primary: boolean;
  }>,
  name: string
): GalleryImage[] {
  return images
    .filter((image) => !image.variant_id && (image.public_url ?? image.storage_path))
    .sort((a, b) => Number(b.is_primary) - Number(a.is_primary) || a.sort_order - b.sort_order)
    .map((image, position) => ({
      id: image.id,
      url: (image.public_url ?? image.storage_path)!,
      alt: image.file_name ? `${name}: ${image.file_name}` : `${name} ${position + 1}`,
    }));
}
