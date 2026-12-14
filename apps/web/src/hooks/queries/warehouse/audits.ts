"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { toast } from "react-toastify";

import {
  addUnexpectedCountLineAction,
  approveInventoryCountSessionAction,
  bulkApproveCountLinesAction,
  cancelInventoryCountSessionAction,
  createInventoryCountSessionAction,
  getCountVarianceValueAction,
  getInventoryCountSessionAction,
  getReorderReportAction,
  listInventoryCountSessionsAction,
  setReorderSuggestionActionAction,
  updateInventoryCountLineAction,
  updateInventoryCountSessionStatusAction,
} from "@/app/actions/warehouse/inventory/count-sessions";
import type {
  CountSessionListResult,
  CountVarianceValue,
  EnrichedCountLine,
  EnrichedCountSessionDetail,
  EnrichedReorderReportRow,
} from "@/lib/warehouse/count-session-types";

export type {
  CountLineRow,
  CountSessionListResult,
  EnrichedCountLine,
  EnrichedCountSessionDetail,
  EnrichedReorderReportRow,
} from "@/lib/warehouse/count-session-types";

// ─── Discriminated result helper (mirrors src/hooks/queries/warehouse/index.ts) ─

type SR<T> = { success: true; data: T } | { success: false; error: string };

function unwrapSR<T>(result: SR<T>): T {
  if (result.success) return result.data;
  throw new Error((result as { error: string }).error);
}

// ─── Query key factory ────────────────────────────────────────────────────────

export const auditKeys = {
  all: ["warehouse", "audits"] as const,
  lists: () => [...auditKeys.all, "list"] as const,
  list: (branchId: string, params: Record<string, unknown> = {}) =>
    [...auditKeys.lists(), branchId, params] as const,
  details: () => [...auditKeys.all, "detail"] as const,
  detail: (id: string) => [...auditKeys.details(), id] as const,
  varianceValue: (id: string) => [...auditKeys.details(), id, "variance-value"] as const,
  reorderReport: (branchId: string, params: Record<string, unknown> = {}) =>
    [...auditKeys.all, "reorder-report", branchId, params] as const,
};

// ─── List sessions ────────────────────────────────────────────────────────────

export function useCountSessionsQuery(
  branchId: string | null | undefined,
  params: { search?: string; status?: string; page?: number; pageSize?: number } = {},
  initialData?: CountSessionListResult
) {
  return useQuery({
    // branchId is used only for cache-key scoping; the action derives the
    // active branch from server context, never from a client-supplied value.
    queryKey: branchId ? auditKeys.list(branchId, params) : auditKeys.lists(),
    queryFn: async () =>
      unwrapSR((await listInventoryCountSessionsAction(params)) as SR<CountSessionListResult>),
    enabled: !!branchId,
    initialData,
    staleTime: 30 * 1000,
    refetchOnWindowFocus: false,
  });
}

// ─── Session detail ───────────────────────────────────────────────────────────

export function useCountSessionDetailQuery(
  sessionId: string | null | undefined,
  initialData?: EnrichedCountSessionDetail
) {
  return useQuery({
    queryKey: sessionId ? auditKeys.detail(sessionId) : auditKeys.details(),
    queryFn: async () =>
      unwrapSR(
        (await getInventoryCountSessionAction({
          id: sessionId!,
        })) as SR<EnrichedCountSessionDetail>
      ),
    enabled: !!sessionId,
    initialData,
    staleTime: 15 * 1000,
    refetchOnWindowFocus: false,
  });
}

// ─── Value of the differences ────────────────────────────────────────────────

export function useCountVarianceValueQuery(sessionId: string | null | undefined) {
  return useQuery({
    queryKey: sessionId ? auditKeys.varianceValue(sessionId) : auditKeys.details(),
    queryFn: async () =>
      unwrapSR((await getCountVarianceValueAction({ id: sessionId! })) as SR<CountVarianceValue>),
    enabled: !!sessionId,
    staleTime: 15 * 1000,
    refetchOnWindowFocus: false,
  });
}

// ─── Create session ───────────────────────────────────────────────────────────

export function useCreateCountSessionMutation(branchId: string | null | undefined) {
  const queryClient = useQueryClient();
  const t = useTranslations("warehouseInventory.audits.feedback");

  return useMutation({
    mutationFn: async (input: unknown) =>
      unwrapSR((await createInventoryCountSessionAction(input)) as SR<Record<string, unknown>>),
    onSuccess: () => {
      if (branchId) {
        queryClient.invalidateQueries({ queryKey: auditKeys.lists() });
      }
    },
    onError: (err: Error) => {
      toast.error(err.message || t("sessionCreateFailed"));
    },
  });
}

// ─── Update count line (optimistic) ────────────────────────────────────────────

export function useUpdateCountLineMutation(sessionId: string | null | undefined) {
  const queryClient = useQueryClient();
  const t = useTranslations("warehouseInventory.audits.feedback");

  return useMutation({
    mutationFn: async (input: { id: string } & Record<string, unknown>) =>
      unwrapSR((await updateInventoryCountLineAction(input)) as SR<EnrichedCountLine>),
    onMutate: async (input) => {
      if (!sessionId) return;
      const detailKey = auditKeys.detail(sessionId);
      await queryClient.cancelQueries({ queryKey: detailKey });

      const previousDetail = queryClient.getQueryData<EnrichedCountSessionDetail>(detailKey);
      queryClient.setQueryData<EnrichedCountSessionDetail | undefined>(detailKey, (old) => {
        if (!old) return old;
        return {
          ...old,
          lines: old.lines.map((line) => {
            if (line.id !== input.id) return line;
            // variance_quantity is a DB-generated stored column, never sent
            // in the mutation input — without recomputing it here the
            // optimistic patch left the *old* variance in place for a beat
            // (e.g. flashing "no difference" green before the real
            // shortage/surplus color landed on refetch).
            const nextCountedQuantity =
              "counted_quantity" in input
                ? (input.counted_quantity as number | null)
                : line.counted_quantity;
            const variance_quantity =
              nextCountedQuantity == null
                ? line.variance_quantity
                : nextCountedQuantity - line.expected_quantity;
            return { ...line, ...input, variance_quantity } as EnrichedCountLine;
          }),
        };
      });

      return { previousDetail };
    },
    onSuccess: (savedLine) => {
      // The server returns the saved line ready for display (book quantity at
      // counting, variance, who and when): swap it in instead of reloading
      // the whole session after every line.
      if (!sessionId || !savedLine?.id) return;
      // Only the value of the differences depends on the saved line.
      queryClient.invalidateQueries({
        queryKey: auditKeys.varianceValue(sessionId),
        exact: true,
      });
      queryClient.setQueryData<EnrichedCountSessionDetail | undefined>(
        auditKeys.detail(sessionId),
        (old) =>
          old
            ? {
                ...old,
                lines: old.lines.map((line) =>
                  line.id === savedLine.id ? { ...line, ...savedLine } : line
                ),
              }
            : old
      );
    },
    onError: (err: Error, _input, context) => {
      if (sessionId && context?.previousDetail) {
        queryClient.setQueryData(auditKeys.detail(sessionId), context.previousDetail);
      }
      if (sessionId) {
        queryClient.invalidateQueries({ queryKey: auditKeys.detail(sessionId) });
      }
      toast.error(err.message || t("lineUpdateFailed"));
    },
  });
}

// ─── Update session status (draft->counting, counting->submitted) ──────────────

export function useUpdateCountSessionStatusMutation() {
  const queryClient = useQueryClient();
  const t = useTranslations("warehouseInventory.audits.feedback");

  return useMutation({
    mutationFn: async (input: { id: string; status: "counting" | "submitted" }) =>
      unwrapSR(
        (await updateInventoryCountSessionStatusAction(input)) as SR<{
          id: string;
          status: string;
        }>
      ),
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: auditKeys.detail(variables.id) });
      queryClient.invalidateQueries({ queryKey: auditKeys.lists() });
    },
    onError: (err: Error) => {
      toast.error(err.message || t("sessionStatusUpdateFailed"));
    },
  });
}

// ─── Cancel session ─────────────────────────────────────────────────────────────

export function useCancelCountSessionMutation() {
  const queryClient = useQueryClient();
  const t = useTranslations("warehouseInventory.audits.feedback");

  return useMutation({
    mutationFn: async (input: { id: string; reason: string }) =>
      unwrapSR((await cancelInventoryCountSessionAction(input)) as SR<Record<string, unknown>>),
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: auditKeys.detail(variables.id) });
      queryClient.invalidateQueries({ queryKey: auditKeys.lists() });
      toast.success(t("sessionCancelled"));
    },
    onError: (err: Error) => {
      toast.error(err.message || t("sessionCancelFailed"));
    },
  });
}

// ─── Add unexpected line ────────────────────────────────────────────────────────

export function useAddUnexpectedLineMutation(sessionId: string | null | undefined) {
  const queryClient = useQueryClient();
  const t = useTranslations("warehouseInventory.audits.feedback");

  return useMutation({
    mutationFn: async (input: unknown) =>
      unwrapSR((await addUnexpectedCountLineAction(input)) as SR<{ id: string }>),
    onSuccess: () => {
      if (sessionId) {
        queryClient.invalidateQueries({ queryKey: auditKeys.detail(sessionId) });
      }
      toast.success(t("unexpectedLineAdded"));
    },
    onError: (err: Error) => {
      toast.error(err.message || t("unexpectedLineAddFailed"));
    },
  });
}

// ─── Bulk approve lines ─────────────────────────────────────────────────────────

export function useBulkApproveLinesMutation(sessionId: string | null | undefined) {
  const queryClient = useQueryClient();
  const t = useTranslations("warehouseInventory.audits.feedback");

  return useMutation({
    mutationFn: async (input: { line_ids: string[]; require_reason_for_variance?: boolean }) =>
      unwrapSR(
        (await bulkApproveCountLinesAction(input)) as SR<{
          approvedIds: string[];
          skippedIds: string[];
        }>
      ),
    // Optimistically flip the targeted lines to "approved" immediately —
    // without this, `mutation.isPending` (and the button it drives) resets
    // to false the instant the network call settles, but the invalidated
    // query's refetch (which is what actually makes eligibleCount hit 0 and
    // disable the button) lands a beat later. That gap let a fast second
    // click through to the server before the button visually caught up.
    onMutate: async (input) => {
      if (!sessionId) return;
      const detailKey = auditKeys.detail(sessionId);
      await queryClient.cancelQueries({ queryKey: detailKey });

      const previousDetail = queryClient.getQueryData<EnrichedCountSessionDetail>(detailKey);
      const targetIds = new Set(input.line_ids);
      queryClient.setQueryData<EnrichedCountSessionDetail | undefined>(detailKey, (old) => {
        if (!old) return old;
        return {
          ...old,
          lines: old.lines.map((line) =>
            targetIds.has(line.id) ? { ...line, status: "approved" as const } : line
          ),
        };
      });

      return { previousDetail };
    },
    onError: (err: Error, _input, context) => {
      if (sessionId && context?.previousDetail) {
        queryClient.setQueryData(auditKeys.detail(sessionId), context.previousDetail);
      }
      toast.error(err.message || t("bulkApproveFailed"));
    },
    onSuccess: () => {
      toast.success(t("bulkApproved"));
    },
    onSettled: () => {
      if (sessionId) {
        queryClient.invalidateQueries({ queryKey: auditKeys.detail(sessionId) });
      }
    },
  });
}

// ─── Approve (post) session ─────────────────────────────────────────────────────

/** inventory_approve_count_session's refusal when a shortage exceeds the free stock (D). */
const COUNT_SHORTAGE_PATTERN =
  /^Count shortage of ([\d.]+) for (.+) at (.+) exceeds the free stock \(D (-?[\d.]+)\): ([\d.]+) reserved \(R\) and ([\d.]+) blocked \(B\) there\./;

export function useApproveCountSessionMutation() {
  const queryClient = useQueryClient();
  const t = useTranslations("warehouseInventory.audits.feedback");

  return useMutation({
    mutationFn: async (input: { id: string; warehouseId?: string | null }) =>
      unwrapSR((await approveInventoryCountSessionAction(input)) as SR<Record<string, unknown>>),
    onSuccess: (data, variables) => {
      queryClient.invalidateQueries({ queryKey: auditKeys.detail(variables.id) });
      queryClient.invalidateQueries({ queryKey: auditKeys.lists() });
      // Stock that moved after it was counted: the difference was booked
      // against the stock at the moment of counting, worth telling.
      const movedAfterCount = Number(data?.lines_moved_after_count ?? 0);
      if (movedAfterCount > 0) {
        toast.info(t("sessionApprovedMovedAfterCount", { count: movedAfterCount }));
      }
      // No success toast — navigating to the report screen already confirms
      // the post succeeded; a toast the user has to dismiss on top of a
      // full screen change is redundant.
    },
    onError: (err: Error) => {
      // A shortage that would take reserved (R) or blocked (B) parts: the
      // same facts, in the user's language.
      const shortage = COUNT_SHORTAGE_PATTERN.exec(err.message ?? "");
      if (shortage) {
        const [, missing, sku, location, free, reserved, blocked] = shortage;
        toast.error(
          t("sessionApproveShortage", {
            shortage: Number(missing),
            sku,
            location,
            free: Number(free),
            reserved: Number(reserved),
            blocked: Number(blocked),
          })
        );
        return;
      }
      // The chosen magazyn (or the stock without one) holds less than the
      // shortage takes (2026-12-10).
      if (/^The magazyn holds only/.test(err.message ?? "")) {
        toast.error(t("sessionApproveWarehouseShort"));
        return;
      }
      if (/^Stock without magazyn holds only/.test(err.message ?? "")) {
        toast.error(t("sessionApproveWithoutWarehouse"));
        return;
      }
      // Surfaces the RPC's own rejection reason unchanged (all-or-nothing
      // posting gate, or missing warehouse.inventory.adjust) — never
      // generalized to a fixed message.
      toast.error(err.message || t("sessionApproveFailed"));
    },
  });
}

// ─── Reorder report ─────────────────────────────────────────────────────────────

export function useReorderReportQuery(
  branchId: string | null | undefined,
  params: { locationId?: string; supplierId?: string } = {},
  initialData?: EnrichedReorderReportRow[]
) {
  const t = useTranslations("warehouseInventory.audits.feedback");

  return useQuery({
    queryKey: branchId ? auditKeys.reorderReport(branchId, params) : auditKeys.all,
    queryFn: async () => {
      const result = (await getReorderReportAction(params)) as SR<EnrichedReorderReportRow[]>;
      if (!result.success) {
        toast.error(
          (result as { success: false; error: string }).error || t("reorderReportFailed")
        );
      }
      return unwrapSR(result);
    },
    enabled: !!branchId,
    initialData,
    staleTime: 60 * 1000,
    refetchOnWindowFocus: false,
  });
}

// ─── Accept/ignore a reorder suggestion ─────────────────────────────────────────

export function useSetReorderSuggestionActionMutation(branchId: string | null | undefined) {
  const queryClient = useQueryClient();
  const t = useTranslations("warehouseInventory.audits.feedback");

  return useMutation({
    mutationFn: async (input: {
      variant_id: string;
      location_id: string | null;
      status: "accepted" | "ignored";
      count_session_id?: string | null;
    }) => unwrapSR((await setReorderSuggestionActionAction(input)) as SR<{ id: string }>),
    onSuccess: () => {
      if (branchId) {
        // Shorter prefix (no params) so this invalidates every params variant
        // of the reorder-report query for this branch, not just the {} case.
        queryClient.invalidateQueries({ queryKey: [...auditKeys.all, "reorder-report", branchId] });
      }
    },
    onError: (err: Error) => {
      toast.error(err.message || t("reorderReportFailed"));
    },
  });
}
