"use client";

/* eslint-disable @next/next/no-img-element -- Attachment previews use private signed URLs. */

import {
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  RotateCcw,
  Trash2,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { attachmentImageSrc, retryAttachmentImage } from "@/lib/attachments/image-variants";
import type { AppAttachment } from "@/server/services/attachments.service";
import { cn } from "@/utils";
import { attachmentFilePath } from "./attachment-download";
import { AttachmentFileIcon, fileExtension } from "./attachment-file-icon";
import { formatFileSize, isImageMimeType } from "./attachment-utils";
import { MAX_ZOOM, ZoomableImage, type ZoomableImageHandle } from "./zoomable-image";

const iconButton =
  "inline-grid size-9 shrink-0 place-items-center rounded-md text-neutral-300 hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60 disabled:pointer-events-none disabled:opacity-40";

function imageSize(attachment: AppAttachment): string | null {
  const { width, height } = (attachment.metadata ?? {}) as { width?: unknown; height?: unknown };
  return typeof width === "number" && typeof height === "number" ? `${width} × ${height}` : null;
}

/**
 * All files of one thing full screen, like the product card's gallery: the
 * file large in the middle, arrows (keys, buttons or a swipe) to move between
 * files, a row of thumbnails below, and the file's details under the
 * picture. Pictures zoom (wheel, pinch, double click or the buttons).
 */
export function AttachmentLightbox({
  attachments,
  index,
  onIndexChange,
  onClose,
  canRemove,
  onRemove,
}: {
  attachments: AppAttachment[];
  /** The file shown; null keeps the gallery closed. */
  index: number | null;
  onIndexChange: (index: number) => void;
  onClose: () => void;
  canRemove?: (attachment: AppAttachment) => boolean;
  onRemove?: (attachment: AppAttachment) => void;
}) {
  const t = useTranslations("components.attachments");
  const locale = useLocale();
  const zoom = useRef<ZoomableImageHandle>(null);
  const [scale, setScale] = useState(1);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const count = attachments.length;
  const open = index !== null && count > 0;
  const position = open ? Math.min(index, count - 1) : 0;
  const current = open ? attachments[position] : null;
  const isImage = current ? isImageMimeType(current.content_type) : false;

  const move = useCallback(
    (step: number) => {
      if (count < 2) return;
      onIndexChange((position + step + count) % count);
    },
    [count, position, onIndexChange]
  );

  useEffect(() => {
    if (!open || confirmRemove) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.target instanceof HTMLElement && event.target.closest("input, textarea")) return;
      if (event.key === "ArrowRight") move(1);
      else if (event.key === "ArrowLeft") move(-1);
      else if (event.key === "+" || event.key === "=") zoom.current?.zoomIn();
      else if (event.key === "-") zoom.current?.zoomOut();
      else if (event.key === "0") zoom.current?.reset();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, confirmRemove, move]);

  // A thumbnail row longer than the screen follows the file shown.
  const strip = useRef<HTMLDivElement>(null);
  useEffect(() => {
    strip.current
      ?.querySelector<HTMLElement>('[aria-current="true"]')
      ?.scrollIntoView?.({ block: "nearest", inline: "center" });
  }, [position, open]);

  const removable = Boolean(current && onRemove && (canRemove ? canRemove(current) : false));
  const details = current
    ? [
        formatFileSize(current.size_bytes),
        imageSize(current),
        [
          current.author?.name,
          new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(
            new Date(current.created_at)
          ),
        ]
          .filter(Boolean)
          .join(", "),
      ].filter(Boolean)
    : [];

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent
        hideClose
        className="flex h-[100dvh] max-h-none w-screen max-w-none flex-col gap-0 rounded-none border-0 bg-neutral-950 p-0 text-neutral-50 sm:rounded-none"
      >
        {current ? (
          <>
            <DialogTitle className="sr-only">{current.file_name}</DialogTitle>
            <DialogDescription className="sr-only">{t("galleryHint")}</DialogDescription>

            <header className="flex h-14 shrink-0 items-center gap-2 pl-4 pr-2 sm:gap-3 sm:pr-3">
              <span className="shrink-0 text-sm text-neutral-400 tabular-nums">
                {position + 1} / {count}
              </span>
              <span className="min-w-0 truncate text-sm font-medium">{current.file_name}</span>
              <div className="ml-auto flex shrink-0 items-center gap-0.5 sm:gap-1">
                {isImage ? (
                  <>
                    <button
                      type="button"
                      className={cn(iconButton, "hidden sm:inline-grid")}
                      onClick={() => zoom.current?.zoomOut()}
                      disabled={scale <= 1}
                      aria-label={t("zoomOut")}
                      title={t("zoomOut")}
                    >
                      <ZoomOut className="size-[18px]" />
                    </button>
                    <button
                      type="button"
                      className={cn(iconButton, "hidden sm:inline-grid")}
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
                          iconButton,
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
                  </>
                ) : null}
                <a
                  href={attachmentFilePath(current, locale, true)}
                  download={current.file_name}
                  className={iconButton}
                  aria-label={t("download")}
                  title={t("download")}
                >
                  <Download className="size-[18px]" />
                </a>
                <a
                  href={attachmentFilePath(current, locale)}
                  target="_blank"
                  rel="noreferrer"
                  className={iconButton}
                  aria-label={t("openInNewTab")}
                  title={t("openInNewTab")}
                >
                  <ExternalLink className="size-[18px]" />
                </a>
                {removable ? (
                  <button
                    type="button"
                    className={cn(iconButton, "hover:bg-red-500/20 hover:text-red-300")}
                    onClick={() => setConfirmRemove(true)}
                    aria-label={t("remove")}
                    title={t("remove")}
                  >
                    <Trash2 className="size-[18px]" />
                  </button>
                ) : null}
                <DialogClose
                  className={cn(iconButton, "ml-1 bg-white/5")}
                  aria-label={t("closeGallery")}
                  title={t("closeGallery")}
                >
                  <X className="size-5" />
                </DialogClose>
              </div>
            </header>

            <div className="relative flex min-h-0 flex-1 items-center justify-center px-2 sm:px-20">
              {isImage ? (
                <ZoomableImage
                  // A new file starts whole, not zoomed like the one before.
                  key={current.id}
                  ref={zoom}
                  src={attachmentImageSrc(current.id)}
                  alt={current.file_name}
                  onError={retryAttachmentImage}
                  onScaleChange={setScale}
                  onSwipe={move}
                />
              ) : current.content_type === "application/pdf" ? (
                <iframe
                  key={current.id}
                  src={attachmentFilePath(current, locale)}
                  title={current.file_name}
                  className="size-full max-w-5xl rounded-md bg-white"
                />
              ) : (
                <div className="flex flex-col items-center gap-4 px-6 text-center">
                  <div className="grid size-28 place-items-center rounded-2xl bg-white/5 text-neutral-300">
                    <AttachmentFileIcon contentType={current.content_type} className="size-12" />
                  </div>
                  {fileExtension(current.file_name) ? (
                    <span className="rounded bg-white/10 px-2 py-0.5 font-mono text-xs uppercase tracking-wide text-neutral-300">
                      {fileExtension(current.file_name)}
                    </span>
                  ) : null}
                  <p className="max-w-sm text-sm text-neutral-400">{t("previewUnavailable")}</p>
                  <a
                    href={attachmentFilePath(current, locale, true)}
                    download={current.file_name}
                    className="inline-flex h-9 items-center gap-2 rounded-md bg-white px-4 text-sm font-medium text-neutral-950 hover:bg-neutral-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
                  >
                    <Download className="size-4" />
                    {t("download")}
                  </a>
                </div>
              )}
              {count > 1 ? (
                <>
                  <button
                    type="button"
                    onClick={() => move(-1)}
                    aria-label={t("previousFile")}
                    className="absolute left-2 top-1/2 hidden size-11 -translate-y-1/2 place-items-center rounded-full bg-white/10 text-white hover:bg-white/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60 sm:inline-grid sm:left-4"
                  >
                    <ChevronLeft className="size-6" />
                  </button>
                  <button
                    type="button"
                    onClick={() => move(1)}
                    aria-label={t("nextFile")}
                    className="absolute right-2 top-1/2 hidden size-11 -translate-y-1/2 place-items-center rounded-full bg-white/10 text-white hover:bg-white/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60 sm:inline-grid sm:right-4"
                  >
                    <ChevronRight className="size-6" />
                  </button>
                </>
              ) : null}
            </div>

            <p className="shrink-0 truncate px-4 pt-3 pb-2 text-sm text-neutral-400 sm:px-6">
              {details.join(" · ")}
            </p>

            {count > 1 ? (
              <div
                ref={strip}
                className="flex shrink-0 gap-2 overflow-x-auto border-t border-white/10 px-4 py-3 [scrollbar-width:thin] sm:justify-center"
                role="group"
                aria-label={t("thumbnails")}
              >
                {attachments.map((attachment, at) => (
                  <button
                    key={attachment.id}
                    type="button"
                    onClick={() => onIndexChange(at)}
                    aria-label={t("showFile", {
                      number: at + 1,
                      total: count,
                      name: attachment.file_name,
                    })}
                    aria-current={at === position}
                    className={cn(
                      "grid size-14 shrink-0 place-items-center overflow-hidden rounded-md border-2 bg-white/5 text-neutral-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60",
                      at === position
                        ? "border-white"
                        : "border-transparent opacity-60 hover:opacity-100"
                    )}
                  >
                    {isImageMimeType(attachment.content_type) ? (
                      <img
                        src={attachmentImageSrc(attachment.id, "thumb")}
                        onError={retryAttachmentImage}
                        alt=""
                        width={56}
                        height={56}
                        loading="lazy"
                        decoding="async"
                        className="size-full object-cover"
                      />
                    ) : (
                      <AttachmentFileIcon
                        contentType={attachment.content_type}
                        className="size-5"
                      />
                    )}
                  </button>
                ))}
              </div>
            ) : null}

            <AlertDialog open={confirmRemove} onOpenChange={setConfirmRemove}>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>{t("removeOneTitle")}</AlertDialogTitle>
                  <AlertDialogDescription>{current.file_name}</AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>{t("cancel")}</AlertDialogCancel>
                  <AlertDialogAction
                    className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                    onClick={() => {
                      setConfirmRemove(false);
                      onRemove?.(current);
                    }}
                  >
                    {t("remove")}
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
