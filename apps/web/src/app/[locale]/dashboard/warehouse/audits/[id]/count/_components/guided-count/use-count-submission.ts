"use client";

import { useCallback, useState } from "react";
import { toast } from "react-toastify";
import { useTranslations } from "next-intl";
import { useRouter } from "@/i18n/navigation";
import { useUpdateCountSessionStatusMutation } from "@/hooks/queries/warehouse/audits";
import { useCountOfflineQueue } from "./use-count-offline-queue";
import type { EnrichedCountLine } from "./types";

export interface SaveLineInput {
  countedQuantity: number;
  reasonCode?: string | null;
  note?: string | null;
}

/**
 * Wraps the count-line and session-status mutations with the guided-count
 * screen's specific save/skip/not-found/finish semantics, mirroring the
 * prototype's executeSaveAndNext / handleSkipAndReturn / handleNotFound /
 * onFinishCounting. variance_quantity is never sent to the server — it's a
 * DB-generated stored column derived from counted_quantity.
 *
 * Line saves go through the queue kept on the device (useCountOfflineQueue):
 * stored first, shown at once on top of the server's lines, sent in the
 * background, and kept until sent when there is no connection. The feedback
 * toast fires at call time; without a connection it says the save waits on
 * the device. Finishing the count first sends whatever is still waiting.
 */
export function useCountSubmission(sessionId: string) {
  const t = useTranslations("warehouseInventory.audits.feedback");
  const tCount = useTranslations("warehouseInventory.audits.count");
  const router = useRouter();
  const queue = useCountOfflineQueue(sessionId);
  const { submit } = queue;
  const updateSessionStatus = useUpdateCountSessionStatusMutation();
  // updateSessionStatus.isPending resets as soon as the network call settles,
  // but router.push() + the review screen's own data fetch still take a beat
  // after that — leaving a window where the button looks idle and clickable
  // again before the navigation actually lands. This stays true across that
  // whole span and is only cleared on failure (success navigates away and
  // unmounts this screen, so there's nothing left to reset it for).
  const [isNavigating, setIsNavigating] = useState(false);

  // Without a connection the toast says the save waits on the device.
  const confirmSaved = useCallback(
    (message: string, kind: "success" | "warning" | "info") => {
      if (typeof navigator !== "undefined" && navigator.onLine === false) {
        toast.info(tCount("savedOffline"));
        return;
      }
      toast[kind](message);
    },
    [tCount]
  );

  const saveLine = useCallback(
    (line: EnrichedCountLine, input: SaveLineInput) => {
      submit(line.id, {
        counted_quantity: input.countedQuantity,
        status: "counted",
        reason_code: input.reasonCode ?? null,
        note: input.note ?? null,
      });
      confirmSaved(t("lineUpdated"), "success");
    },
    [submit, t, confirmSaved]
  );

  const markNotFound = useCallback(
    (line: EnrichedCountLine) => {
      submit(line.id, {
        counted_quantity: 0,
        status: "counted",
        reason_code: "not_found",
        note: tCount("itemNotFoundNote"),
      });
      confirmSaved(tCount("lineMarkedMissing"), "warning");
    },
    [submit, tCount, confirmSaved]
  );

  const skipLine = useCallback(
    (line: EnrichedCountLine) => {
      submit(line.id, {
        status: "skipped",
      });
      confirmSaved(tCount("lineSkipped"), "info");
    },
    [submit, tCount, confirmSaved]
  );

  const saveNote = useCallback(
    (line: EnrichedCountLine, note: string) => {
      submit(line.id, {
        note: note.trim() === "" ? null : note,
      });
      confirmSaved(t("lineUpdated"), "success");
    },
    [submit, t, confirmSaved]
  );

  const finishCounting = useCallback(async () => {
    setIsNavigating(true);
    // Every count must reach the server before the session goes to review.
    if (!(await queue.flush())) {
      setIsNavigating(false);
      toast.error(tCount("finishBlockedPending"));
      return;
    }
    try {
      await updateSessionStatus.mutateAsync({ id: sessionId, status: "submitted" });
      router.push({
        pathname: "/dashboard/warehouse/audits/[id]/review",
        params: { id: sessionId },
      });
    } catch {
      setIsNavigating(false);
    }
  }, [queue, updateSessionStatus, sessionId, router, tCount]);

  const pauseSession = useCallback(() => {
    router.push({ pathname: "/dashboard/warehouse/audits" });
  }, [router]);

  return {
    saveLine,
    markNotFound,
    skipLine,
    saveNote,
    finishCounting,
    pauseSession,
    isSaving: queue.flushing,
    queue,
    isFinishing: isNavigating || updateSessionStatus.isPending,
  };
}
