"use client";

import { Barcode, CloudOff, FilterX, FolderOpen, Loader2, RefreshCw } from "lucide-react";
import { useTranslations } from "next-intl";
import type { EnrichedCountLine } from "./types";
import { CountPositionTracker } from "./count-position-tracker";
import type { CountProgressStats } from "./count-navigation";

interface CountProgressHeaderProps {
  overallStats: CountProgressStats;
  currentLine: EnrichedCountLine | null;
  locationFilterActive: boolean;
  onClearLocationFilter: () => void;
  onOpenLocationSheet: () => void;
  onScanItem: () => void;
  lines: EnrichedCountLine[];
  currentIndex: number;
  showExpectedQuantity: boolean;
  onSelectIndex: (index: number) => void;
  onPrevious: () => void;
  onNext: () => void;
  /** Saves kept on the device until the server has them. */
  saveQueue?: {
    pendingCount: number;
    online: boolean;
    sending: boolean;
    onRetry: () => void;
  };
}

/** Sticky progress + location header, ported from the prototype's fixed-top
 * bar. Structural colors converted to Ambra tokens; the progress bar itself
 * stays `bg-primary` (this app's --primary is already amber/orange). Only
 * one scan trigger lives here (item/barcode) — matching the prototype
 * exactly; the location QR scan trigger lives in the location jump sheet,
 * not duplicated here. */
export function CountProgressHeader({
  overallStats,
  currentLine,
  locationFilterActive,
  onClearLocationFilter,
  onOpenLocationSheet,
  onScanItem,
  lines,
  currentIndex,
  showExpectedQuantity,
  onSelectIndex,
  onPrevious,
  onNext,
  saveQueue,
}: CountProgressHeaderProps) {
  const t = useTranslations("warehouseInventory.audits.count");

  return (
    <div className="sticky top-0 z-40 w-full border-b border-border bg-card shadow-sm">
      <div className="relative flex h-[18px] w-full items-center justify-center overflow-hidden border-b border-border bg-muted">
        <div
          className="absolute left-0 top-0 h-full bg-primary transition-all duration-300"
          style={{ width: `${overallStats.percent}%` }}
        />
        <span className="relative z-10 font-mono text-[9px] font-black uppercase tracking-widest text-foreground">
          {t("progress", {
            percent: overallStats.percent,
            counted: overallStats.counted,
            total: overallStats.total,
          })}
        </span>
      </div>

      {saveQueue && (!saveQueue.online || saveQueue.pendingCount > 0) && (
        <div
          data-testid="count-save-queue"
          role="status"
          className={`flex items-center justify-between gap-2 border-b px-4 py-1 text-xs font-medium ${
            saveQueue.online
              ? "border-primary/30 bg-primary/10 text-foreground"
              : "border-destructive/30 bg-destructive/10 text-destructive"
          }`}
        >
          <span className="flex min-w-0 items-center gap-1.5">
            {saveQueue.online ? (
              saveQueue.sending ? (
                <Loader2 size={13} className="shrink-0 animate-spin" />
              ) : (
                <RefreshCw size={13} className="shrink-0" />
              )
            ) : (
              <CloudOff size={13} className="shrink-0" />
            )}
            <span className="truncate">
              {saveQueue.online
                ? t("saveQueuePending", { count: saveQueue.pendingCount })
                : t("saveQueueOffline", { count: saveQueue.pendingCount })}
            </span>
          </span>
          {saveQueue.online && saveQueue.pendingCount > 0 && !saveQueue.sending && (
            <button
              type="button"
              onClick={saveQueue.onRetry}
              className="shrink-0 rounded px-2 py-0.5 font-semibold underline-offset-2 hover:underline"
            >
              {t("saveQueueRetry")}
            </button>
          )}
        </div>
      )}

      {currentLine && (
        <div className="flex items-center justify-between gap-3 border-b border-border/60 bg-background px-4 py-1.5">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onOpenLocationSheet}
              title={t("changeZone")}
              className="-ml-1.5 flex min-w-0 cursor-pointer items-center gap-1.5 rounded px-1.5 py-1 transition-colors hover:bg-muted"
            >
              <FolderOpen size={16} className="shrink-0 text-primary" />
              <span className="truncate font-mono text-sm font-black uppercase tracking-tight text-foreground">
                {currentLine.locationCode}
              </span>
              <span
                className="hidden max-w-[200px] truncate font-mono text-xs text-muted-foreground md:inline"
                title={currentLine.locationName}
              >
                ({currentLine.locationName})
              </span>
            </button>
            {locationFilterActive && (
              <button
                type="button"
                onClick={onClearLocationFilter}
                title={t("clearLocationFilter")}
                className="flex items-center justify-center rounded-lg border border-primary/30 bg-primary/10 p-1.5 text-primary transition-all hover:bg-primary/20"
              >
                <FilterX size={14} className="stroke-[2.5]" />
              </button>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={onScanItem}
              title={t("scanItem")}
              className="flex cursor-pointer items-center justify-center rounded-lg bg-primary p-2 text-primary-foreground shadow-sm transition-colors hover:bg-primary/90"
            >
              <Barcode size={14} className="stroke-[2.5]" />
            </button>
          </div>
        </div>
      )}

      <CountPositionTracker
        lines={lines}
        currentIndex={currentIndex}
        showExpectedQuantity={showExpectedQuantity}
        onSelectIndex={onSelectIndex}
        onPrevious={onPrevious}
        onNext={onNext}
      />
    </div>
  );
}
