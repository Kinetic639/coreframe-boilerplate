"use client";

/* eslint-disable @next/next/no-img-element -- Attachment previews use private signed URLs. */

import { Check, Download, ExternalLink } from "lucide-react";
import { useLocale } from "next-intl";
import { useState } from "react";
import type { AppAttachment } from "@/server/services/attachments.service";
import { attachmentImageSrc, retryAttachmentImage } from "@/lib/attachments/image-variants";
import { cn } from "@/utils";
import { attachmentFilePath } from "./attachment-download";
import { AttachmentFileIcon, fileExtension } from "./attachment-file-icon";
import { AttachmentLightbox } from "./attachment-lightbox";
import { isImageMimeType } from "./attachment-utils";

export interface AttachmentListLabels {
  empty?: string;
  download?: string;
  remove?: string;
  preview?: string;
  previewUnavailable?: string;
  openPreviewPage?: string;
  actions?: string;
  select?: string;
}

interface AttachmentListProps {
  attachments: AppAttachment[];
  onDelete?: (attachmentId: string) => void;
  deletingId?: string | null;
  canDelete?: (attachment: AppAttachment) => boolean;
  labels?: AttachmentListLabels;
  className?: string;
  /** With these, every file gets a tick box (to download or remove several at once). */
  selectedIds?: ReadonlySet<string>;
  onToggleSelected?: (attachmentId: string) => void;
}

/** Small square buttons over a thumbnail; light so they read on any picture. */
const cornerButton =
  "inline-grid size-8 place-items-center rounded-md bg-background/90 text-foreground shadow-sm ring-1 ring-black/5 backdrop-blur-sm transition-colors hover:bg-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/**
 * The files as a grid of large thumbnails. Each thumbnail keeps its actions
 * (tick, download, open in a new tab) as small buttons in its top right
 * corner, shown on hover or focus (always on touch screens). A click opens
 * the full-screen gallery, where the file's name and details are shown and
 * every file can be reached without closing it.
 */
export function AttachmentList({
  attachments,
  onDelete,
  deletingId,
  canDelete,
  labels,
  className,
  selectedIds,
  onToggleSelected,
}: AttachmentListProps) {
  const locale = useLocale();
  const [openIndex, setOpenIndex] = useState<number | null>(null);
  const selecting = Boolean(selectedIds && selectedIds.size > 0);

  if (attachments.length === 0) {
    return (
      <p className={cn("text-sm text-muted-foreground", className)}>
        {labels?.empty ?? "No attachments."}
      </p>
    );
  }

  const removable = (attachment: AppAttachment) =>
    Boolean(onDelete) && (canDelete ? canDelete(attachment) : attachment.is_own);

  return (
    <>
      <ul className={cn("grid grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))] gap-2", className)}>
        {attachments.map((attachment, index) => {
          const selected = selectedIds?.has(attachment.id) ?? false;
          const isImage = isImageMimeType(attachment.content_type);
          const extension = fileExtension(attachment.file_name);

          return (
            <li
              key={attachment.id}
              className={cn(
                "group relative aspect-square min-w-0 overflow-hidden rounded-lg border bg-muted/40",
                selected && "border-primary ring-2 ring-primary",
                deletingId === attachment.id && "opacity-50"
              )}
            >
              <button
                type="button"
                onClick={() => {
                  // While ticking files, a click on a file ticks it too.
                  if (selecting && onToggleSelected) onToggleSelected(attachment.id);
                  else setOpenIndex(index);
                }}
                className="block size-full cursor-zoom-in focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                aria-label={`${labels?.preview ?? "Preview"}: ${attachment.file_name}`}
                title={attachment.file_name}
              >
                {isImage ? (
                  <img
                    src={attachmentImageSrc(attachment.id, "card")}
                    onError={retryAttachmentImage}
                    alt=""
                    loading="lazy"
                    decoding="async"
                    className="size-full object-cover transition-transform duration-200 motion-safe:group-hover:scale-[1.03]"
                  />
                ) : (
                  <span className="flex size-full flex-col items-center justify-center gap-2 px-3 pb-3 pt-11 text-muted-foreground">
                    <AttachmentFileIcon contentType={attachment.content_type} className="size-9" />
                    {extension ? (
                      <span className="rounded bg-background px-1.5 py-0.5 font-mono text-[11px] font-medium uppercase tracking-wide text-foreground/80 ring-1 ring-border">
                        {extension}
                      </span>
                    ) : null}
                    {/* Without a picture the name is the only way to tell files apart. */}
                    <span className="line-clamp-2 w-full break-all text-center text-xs text-foreground/80">
                      {attachment.file_name}
                    </span>
                  </span>
                )}
              </button>

              <div className="absolute right-1.5 top-1.5 flex items-center gap-1">
                <div
                  className={cn(
                    "flex items-center gap-1 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100",
                    selecting && "hidden"
                  )}
                >
                  <a
                    href={attachmentFilePath(attachment, locale, true)}
                    download={attachment.file_name}
                    className={cornerButton}
                    aria-label={`${labels?.download ?? "Download"}: ${attachment.file_name}`}
                    title={labels?.download ?? "Download"}
                  >
                    <Download className="size-4" />
                  </a>
                  <a
                    href={attachmentFilePath(attachment, locale)}
                    target="_blank"
                    rel="noreferrer"
                    className={cornerButton}
                    aria-label={`${labels?.openPreviewPage ?? "Open file"}: ${attachment.file_name}`}
                    title={labels?.openPreviewPage ?? "Open file"}
                  >
                    <ExternalLink className="size-4" />
                  </a>
                </div>
                {onToggleSelected ? (
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={selected}
                    onClick={() => onToggleSelected(attachment.id)}
                    aria-label={`${labels?.select ?? "Select"}: ${attachment.file_name}`}
                    title={labels?.select ?? "Select"}
                    className={cn(
                      cornerButton,
                      selected
                        ? "bg-primary text-primary-foreground ring-primary hover:bg-primary/90"
                        : "opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100",
                      selecting && "opacity-100"
                    )}
                  >
                    <span
                      className={cn(
                        "grid size-4 place-items-center rounded-[4px] border-2",
                        selected ? "border-transparent" : "border-foreground/60"
                      )}
                    >
                      {selected ? <Check className="size-3.5" strokeWidth={3} /> : null}
                    </span>
                  </button>
                ) : null}
              </div>
            </li>
          );
        })}
      </ul>

      <AttachmentLightbox
        attachments={attachments}
        index={openIndex}
        onIndexChange={setOpenIndex}
        onClose={() => setOpenIndex(null)}
        canRemove={removable}
        onRemove={(attachment) => {
          // The gallery stays open on the next file; it closes with the last one.
          if (attachments.length <= 1) setOpenIndex(null);
          else if (openIndex !== null && openIndex >= attachments.length - 1) {
            setOpenIndex(attachments.length - 2);
          }
          onDelete?.(attachment.id);
        }}
      />
    </>
  );
}
