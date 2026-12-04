"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import {
  ChevronLeft,
  ChevronRight,
  ImageIcon,
  Maximize2,
  Package,
  Plus,
  RotateCcw,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  MAX_ZOOM,
  ZoomableImage,
  type ZoomableImageHandle,
} from "@/components/primitives/attachments/zoomable-image";
import { InventoryImage } from "@/components/warehouse/inventory-image";
import { cn } from "@/lib/utils";

import type { GalleryImage } from "./product-gallery-images";

export type { GalleryImage };
export { productGalleryImages } from "./product-gallery-images";

/**
 * The product's main picture with its thumbnails. A click on the picture or
 * on a thumbnail opens all pictures full screen at that picture (arrows,
 * buttons or a swipe to move, wheel or pinch to zoom, Esc to close).
 * `showThumbnails={false}` leaves the row to the parent (e.g. next to
 * actions); it then passes `open`/`onOpenChange` so its row opens it too.
 */
export function ProductGallery({
  images,
  name,
  className,
  showThumbnails = true,
  index: controlledIndex,
  onIndexChange,
  open: controlledOpen,
  onOpenChange,
  add,
}: {
  images: GalleryImage[];
  name: string;
  className?: string;
  showThumbnails?: boolean;
  index?: number;
  onIndexChange?: (index: number) => void;
  /** Whether the full-screen gallery is open, for a parent that renders the thumbnails. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Shown in the first free thumbnail place, e.g. a link to add photos. */
  add?: ReactNode;
}) {
  const t = useTranslations("warehouseInventory.gallery");
  const [ownIndex, setOwnIndex] = useState(0);
  const index = Math.min(controlledIndex ?? ownIndex, Math.max(images.length - 1, 0));
  const setIndex = onIndexChange ?? setOwnIndex;
  const [ownOpen, setOwnOpen] = useState(false);
  const open = controlledOpen ?? ownOpen;
  const setOpen = onOpenChange ?? setOwnOpen;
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
        <GalleryThumbnails
          images={images}
          index={index}
          onSelect={(position) => {
            setIndex(position);
            setOpen(true);
          }}
          add={add}
        />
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

/**
 * A row of four thumbnail places under the main picture; a click on one
 * should open that picture full screen. Places without a picture stay as
 * quiet outlines, so the card never has a hole there; with
 * more than four pictures the last place says how many more there are.
 */
export function GalleryThumbnails({
  images,
  index,
  onSelect,
  add,
  slots = 4,
}: {
  images: GalleryImage[];
  index: number;
  onSelect: (index: number) => void;
  /** Shown in the first free place, e.g. a link to add photos. */
  add?: ReactNode;
  slots?: number;
}) {
  const t = useTranslations("warehouseInventory.gallery");
  const overflow = images.length > slots;
  const shown = images.slice(0, overflow ? slots - 1 : slots);
  const free = Math.max(slots - shown.length - (overflow ? 1 : 0), 0);
  const cell = "aspect-square overflow-hidden rounded-md";

  return (
    <div
      className="grid gap-2"
      style={{ gridTemplateColumns: `repeat(${slots}, minmax(0, 1fr))` }}
      role="group"
      aria-label={t("thumbnails")}
    >
      {shown.map((image, position) => (
        <button
          key={image.id}
          type="button"
          onClick={() => onSelect(position)}
          aria-label={t("show", { number: position + 1, total: images.length })}
          aria-pressed={position === index}
          className={cn(
            cell,
            "border-2 bg-muted/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            position === index ? "border-primary" : "border-transparent hover:border-border"
          )}
        >
          <InventoryImage
            src={image.url}
            variant="thumb"
            alt=""
            width={64}
            height={64}
            className="size-full object-cover"
          />
        </button>
      ))}
      {overflow ? (
        <button
          type="button"
          onClick={() => onSelect(slots - 1)}
          aria-label={t("more", { count: images.length - shown.length })}
          aria-pressed={index >= slots - 1}
          className={cn(
            cell,
            "grid place-items-center border-2 bg-muted text-xs font-medium text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            index >= slots - 1 ? "border-primary" : "border-transparent hover:border-border"
          )}
        >
          +{images.length - shown.length}
        </button>
      ) : null}
      {Array.from({ length: free }, (_, position) =>
        position === 0 && add ? (
          <div
            key="add"
            className={cn(
              cell,
              "grid border border-dashed text-muted-foreground hover:border-foreground/40 hover:bg-muted/50 hover:text-foreground [&>*]:grid [&>*]:size-full [&>*]:place-items-center"
            )}
          >
            {add}
          </div>
        ) : (
          <div
            key={`free-${position}`}
            aria-hidden
            className={cn(
              cell,
              "grid place-items-center border border-dashed text-muted-foreground/40"
            )}
          >
            <ImageIcon className="size-4" />
          </div>
        )
      )}
    </div>
  );
}

/** What the "add photos" place shows; the parent wraps it in a link to the edit form. */
export function GalleryAddContent() {
  const t = useTranslations("warehouseInventory.gallery");
  return (
    <>
      <Plus className="size-4" aria-hidden />
      <span className="sr-only">{t("add")}</span>
    </>
  );
}

const toolButton =
  "inline-grid size-9 shrink-0 place-items-center rounded-md text-neutral-300 hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60 disabled:pointer-events-none disabled:opacity-40";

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
  const zoom = useRef<ZoomableImageHandle>(null);
  const [scale, setScale] = useState(1);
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
      if (event.key === "+" || event.key === "=") zoom.current?.zoomIn();
      if (event.key === "-") zoom.current?.zoomOut();
      if (event.key === "0") zoom.current?.reset();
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
          <div className="ml-auto flex items-center gap-1">
            <button
              type="button"
              className={cn(toolButton, "hidden sm:inline-grid")}
              onClick={() => zoom.current?.zoomOut()}
              disabled={scale <= 1}
              aria-label={t("zoomOut")}
              title={t("zoomOut")}
            >
              <ZoomOut className="size-[18px]" />
            </button>
            <button
              type="button"
              className={cn(toolButton, "hidden sm:inline-grid")}
              onClick={() => zoom.current?.zoomIn()}
              disabled={scale >= MAX_ZOOM}
              aria-label={t("zoomIn")}
              title={t("zoomIn")}
            >
              <ZoomIn className="size-[18px]" />
            </button>
            {scale > 1 ? (
              <button
                type="button"
                className={cn(
                  toolButton,
                  "inline-flex w-auto items-center gap-1 px-2 text-xs tabular-nums"
                )}
                onClick={() => zoom.current?.reset()}
                aria-label={t("zoomReset")}
                title={t("zoomReset")}
              >
                <RotateCcw className="size-3.5" />
                {Math.round(scale * 100)}%
              </button>
            ) : null}
            <DialogClose
              className="inline-grid size-9 place-items-center rounded-md text-neutral-300 hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
              aria-label={t("close")}
            >
              <X className="size-5" />
            </DialogClose>
          </div>
        </header>
        <div className="relative flex min-h-0 flex-1 items-center justify-center px-2 sm:px-20">
          {/* The full file, not a small version: this is where details are read.
              A new picture starts whole, not zoomed like the one before. */}
          <ZoomableImage
            key={current.id}
            ref={zoom}
            src={current.url}
            alt={current.alt}
            onScaleChange={setScale}
            onSwipe={move}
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
