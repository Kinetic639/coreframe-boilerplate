"use client";

import { useEffect, useRef, useState } from "react";
import { Loader2, X } from "lucide-react";
import { useTranslations } from "next-intl";
import {
  PRODUCT_AND_QR_FORMATS,
  QrCameraScanner,
  extractQrToken,
} from "@/components/qr/qr-camera-scanner";
import { resolveCountCodeAction } from "@/app/actions/warehouse/inventory/count-sessions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { CountCodeResolution } from "@/lib/warehouse/count-session-types";

interface CountCodeScannerProps {
  open: boolean;
  sessionId: string;
  onClose: () => void;
  /** Called with what the code is (a location or an item). An unknown code
   * keeps the scanner open with a message. */
  onResolved: (resolution: Exclude<CountCodeResolution, { kind: "unknown" }>) => void;
}

/**
 * Scan anything on a shelf: a product barcode (EAN, UPC, Code 128…), a
 * location QR, or type a SKU / code. The text field also takes a barcode
 * scanner that types like a keyboard (it ends with Enter). What the code is
 * comes from inventory_count_resolve_code.
 */
export function CountCodeScanner({ open, sessionId, onClose, onResolved }: CountCodeScannerProps) {
  const t = useTranslations("warehouseInventory.audits.count");
  const [code, setCode] = useState("");
  const [resolving, setResolving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setCode("");
      setMessage(null);
      inputRef.current?.focus();
    }
  }, [open]);

  if (!open) return null;

  async function resolve(raw: string) {
    if (resolving) return;
    const value = (extractQrToken(raw) ?? "").trim();
    if (!value) return;
    setResolving(true);
    setMessage(t("scanResolving"));
    try {
      const result = (await resolveCountCodeAction({
        count_session_id: sessionId,
        code: value,
      })) as { success: true; data: CountCodeResolution } | { success: false; error: string };
      if (!result.success) {
        setMessage(("error" in result && result.error) || t("scanFailed"));
        return;
      }
      if (result.data.kind === "unknown") {
        setMessage(t("scanUnknownCode", { code: value }));
        setCode("");
        inputRef.current?.focus();
        return;
      }
      setMessage(null);
      onResolved(result.data);
    } catch {
      setMessage(t("scanFailed"));
    } finally {
      setResolving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4 backdrop-blur-sm">
      <div
        role="dialog"
        aria-label={t("scanAnyTitle")}
        className="flex w-full max-w-md flex-col overflow-hidden rounded-xl border border-border bg-card shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-border p-4">
          <span className="font-mono text-sm font-bold uppercase tracking-wider text-foreground">
            {t("scanAnyTitle")}
          </span>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("close")}
            className="cursor-pointer rounded-lg p-1 text-muted-foreground transition-colors hover:text-foreground"
          >
            <X size={16} />
          </button>
        </div>
        <div className="space-y-3 p-4">
          <QrCameraScanner
            onDecode={(text) => void resolve(text)}
            paused={resolving}
            formats={PRODUCT_AND_QR_FORMATS}
          />
          <form
            className="flex gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              void resolve(code);
            }}
          >
            <Input
              ref={inputRef}
              value={code}
              onChange={(event) => setCode(event.target.value)}
              placeholder={t("scanCodePlaceholder")}
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              data-testid="count-code-input"
            />
            <Button type="submit" disabled={resolving || code.trim() === ""}>
              {resolving ? <Loader2 size={14} className="animate-spin" /> : t("scanCodeSubmit")}
            </Button>
          </form>
          <p className="text-xs text-muted-foreground">{t("scanAnyHint")}</p>
          <p
            className="min-h-4 text-center text-xs text-foreground"
            data-testid="count-code-message"
          >
            {message ?? ""}
          </p>
        </div>
        <div className="flex justify-end border-t border-border p-4">
          <Button type="button" variant="secondary" onClick={onClose}>
            {t("close")}
          </Button>
        </div>
      </div>
    </div>
  );
}
