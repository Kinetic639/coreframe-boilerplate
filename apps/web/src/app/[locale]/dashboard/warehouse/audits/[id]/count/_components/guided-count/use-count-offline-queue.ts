"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "react-toastify";
import { useTranslations } from "next-intl";
import { useQueryClient } from "@tanstack/react-query";
import { updateInventoryCountLineAction } from "@/app/actions/warehouse/inventory/count-sessions";
import { auditKeys, type EnrichedCountSessionDetail } from "@/hooks/queries/warehouse/audits";
import {
  applyQueuedCountPatches,
  enqueueCountPatch,
  readCountQueue,
  removeSentCountPatch,
  writeCountQueue,
  type CountLinePatch,
  type QueuedCountLinePatch,
} from "@/lib/warehouse/count-offline-queue";
import type { EnrichedCountLine } from "./types";

/** How often waiting saves are retried while some are left. */
export const COUNT_QUEUE_RETRY_MS = 15_000;

function isOnline() {
  return typeof navigator === "undefined" || navigator.onLine !== false;
}

/**
 * Sends count saves through a queue kept on the device (see
 * count-offline-queue.ts). A save is stored before it is sent, so it
 * survives a dropped connection, a reload or a closed tab, and it goes out
 * when the connection is back. Saves go one at a time, in order.
 *
 * A send that throws (no connection, server unreachable) stays queued and is
 * retried. A send the server refuses (closed session, status move not
 * allowed) is dropped with an error toast, and the session is reloaded so
 * the screen shows what the server holds.
 */
export function useCountOfflineQueue(sessionId: string) {
  const queryClient = useQueryClient();
  const t = useTranslations("warehouseInventory.audits.feedback");
  const [entries, setEntries] = useState<QueuedCountLinePatch[]>([]);
  const [online, setOnline] = useState(true);
  const [flushing, setFlushing] = useState(false);
  const entriesRef = useRef<QueuedCountLinePatch[]>([]);
  const flushingRef = useRef<Promise<boolean> | null>(null);

  const commit = useCallback(
    (next: QueuedCountLinePatch[]) => {
      entriesRef.current = next;
      writeCountQueue(sessionId, next);
      setEntries(next);
    },
    [sessionId]
  );

  const swapSavedLine = useCallback(
    (lineId: string, patch: CountLinePatch, saved: Partial<EnrichedCountLine> | undefined) => {
      queryClient.setQueryData<EnrichedCountSessionDetail | undefined>(
        auditKeys.detail(sessionId),
        (old) =>
          old
            ? {
                ...old,
                // The server's line wins; the sent values stand in for any
                // field it did not return.
                lines: applyQueuedCountPatches(old.lines, [
                  { lineId, patch, version: 0, queuedAt: "" },
                ]).map((line) =>
                  line.id === lineId && saved?.id === lineId ? { ...line, ...saved } : line
                ),
              }
            : old
      );
    },
    [queryClient, sessionId]
  );

  /** Sends the waiting saves one by one; true when none are left. */
  const sendWaiting = useCallback(async (): Promise<boolean> => {
    setFlushing(true);
    let sentAny = false;
    try {
      while (entriesRef.current.length > 0) {
        const entry = entriesRef.current[0];
        let result: { success: boolean; data?: unknown; error?: string };
        try {
          result = (await updateInventoryCountLineAction({
            id: entry.lineId,
            ...entry.patch,
          })) as typeof result;
        } catch {
          // Unreachable: keep it for the next try.
          break;
        }
        if (result?.success) {
          sentAny = true;
          swapSavedLine(entry.lineId, entry.patch, result.data as Partial<EnrichedCountLine>);
        } else {
          toast.error(result?.error || t("lineUpdateFailed"));
          queryClient.invalidateQueries({ queryKey: auditKeys.detail(sessionId) });
        }
        commit(removeSentCountPatch(entriesRef.current, entry.lineId, entry.version));
      }
    } finally {
      setFlushing(false);
      if (sentAny) {
        queryClient.invalidateQueries({
          queryKey: auditKeys.varianceValue(sessionId),
          exact: true,
        });
      }
    }
    return entriesRef.current.length === 0;
  }, [commit, queryClient, sessionId, swapSavedLine, t]);

  /** Sends the waiting saves; resolves true when none are left. */
  const flush = useCallback((): Promise<boolean> => {
    // A send already running: wait for it rather than start a second one.
    if (flushingRef.current) return flushingRef.current;
    if (!isOnline()) return Promise.resolve(entriesRef.current.length === 0);
    const run = sendWaiting().finally(() => {
      flushingRef.current = null;
    });
    flushingRef.current = run;
    return run;
  }, [sendWaiting]);

  /** Stores a save on the device and sends it when it can. */
  const submit = useCallback(
    (lineId: string, patch: CountLinePatch) => {
      commit(enqueueCountPatch(entriesRef.current, lineId, patch));
      void flush();
    },
    [commit, flush]
  );

  // The effects below call the latest flush without re-running on each render.
  const flushRef = useRef(flush);
  useEffect(() => {
    flushRef.current = flush;
  }, [flush]);

  // Saves left from an earlier visit are shown and sent at once.
  useEffect(() => {
    const stored = readCountQueue(sessionId);
    entriesRef.current = stored;
    setEntries(stored);
    setOnline(isOnline());
    if (stored.length > 0) void flushRef.current();
  }, [sessionId]);

  useEffect(() => {
    const handleOnline = () => {
      setOnline(true);
      void flushRef.current();
    };
    const handleOffline = () => setOnline(false);
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, []);

  // Browsers do not always report a connection coming back: retry on a timer.
  const hasPending = entries.length > 0;
  useEffect(() => {
    if (!hasPending) return;
    const timer = window.setInterval(() => void flushRef.current(), COUNT_QUEUE_RETRY_MS);
    return () => window.clearInterval(timer);
  }, [hasPending]);

  return {
    entries,
    pendingCount: entries.length,
    online,
    flushing,
    submit,
    flush,
  };
}
