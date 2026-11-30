"use client";

import { Copy } from "lucide-react";
import { toast } from "react-toastify";

/** A small button that copies a code (SKU, EAN) and says so. */
export function CopyTextButton({
  value,
  label,
  copiedText,
}: {
  value: string;
  label: string;
  copiedText: string;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={() =>
        void navigator.clipboard?.writeText(value).then(
          () => toast.info(copiedText),
          () => undefined
        )
      }
      className="inline-grid size-6 place-items-center rounded text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <Copy className="size-3.5" />
    </button>
  );
}
