"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  komboImportAbortAction,
  komboImportAddRowsAction,
  komboImportBeginAction,
  komboImportFinishAction,
  komboOverviewAction,
  komboSaveSettingsAction,
  komboUpdateWarehouseAction,
  komboBranchCardAction,
  komboImportBranchBookAction,
  komboMarkContactAction,
  komboSearchAction,
  komboCreateRequestsAction,
  komboRequestsAction,
  komboSetRequestStatusAction,
  type KomboOverviewData,
} from "@/app/actions/tools/kombo";
import type { BranchBookRow } from "@/lib/tools/kombo/branch-book";
import { sha256Hex } from "@/lib/tools/kombo/file-hash";
import { NDC_CHUNK_SIZE, chunk, toImportPayload } from "@/lib/tools/kombo/ndc-parser";
import { normalizePartNumber } from "@/lib/tools/kombo/normalize";
import type { GroupStockSearchResult } from "@/lib/tools/kombo/types";
import type {
  GroupStockRequestDraft,
  GroupStockRequestStatus,
} from "@/server/services/group-stock.service";
import type {
  GroupStockImportSummary,
  GroupStockSettings,
} from "@/server/services/group-stock.service";
import { parseNdcFile } from "./parse-ndc";

export const komboKeys = {
  overview: (orgId: string | null) => ["kombo", "overview", orgId] as const,
};

export type KomboOverview = KomboOverviewData;
export type KomboWarehouse = KomboOverviewData["warehouses"][number];
export type KomboImport = KomboOverviewData["imports"][number];

type Result<T> = { success: true; data: T } | { success: false; error: string };

/** The data of an action result, or a thrown error code. */
export function unwrap<T>(r: Result<T>): T {
  if (r.success) return r.data;
  throw new Error((r as { error: string }).error);
}

export function useKomboOverview(orgId: string | null) {
  return useQuery({
    queryKey: komboKeys.overview(orgId),
    enabled: !!orgId,
    queryFn: async () => {
      return unwrap(await komboOverviewAction());
    },
  });
}

export function useSaveKomboSettings(orgId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (settings: Partial<GroupStockSettings>) => {
      return unwrap(await komboSaveSettingsAction(settings));
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: komboKeys.overview(orgId) }),
  });
}

export function useUpdateKomboWarehouse(orgId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (args: {
      warehouseId: string;
      changes: { party_id?: string | null; is_own?: boolean; included?: boolean };
    }) => {
      return unwrap(await komboUpdateWarehouseAction(args));
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: komboKeys.overview(orgId) }),
  });
}

export type ImportStep =
  | { step: "idle" }
  | { step: "hashing"; fileName: string }
  | { step: "parsing"; fileName: string }
  | { step: "starting"; fileName: string; stats: ParsedStats }
  | { step: "uploading"; fileName: string; stats: ParsedStats; done: number; total: number }
  | { step: "finishing"; fileName: string; stats: ParsedStats }
  | { step: "done"; fileName: string; stats: ParsedStats; summary: GroupStockImportSummary }
  | { step: "duplicate"; fileName: string; dataDate: string }
  | { step: "older"; fileName: string; latestDate: string }
  | { step: "error"; fileName: string; code: string; missing?: string[] };

export interface ParsedStats {
  rows: number;
  parts: number;
  value: number;
  dataDate: string;
  skipped: number;
}

/**
 * The whole import of the NDC file: fingerprint, parse (in a worker),
 * begin, chunks, finish. A file already loaded stops after the fingerprint
 * check, without parsing or sending anything.
 */
export function useNdcImport(orgId: string | null) {
  const qc = useQueryClient();
  const [state, setState] = useState<ImportStep>({ step: "idle" });

  async function run(file: File) {
    const fileName = file.name;
    let importId: string | null = null;
    try {
      setState({ step: "hashing", fileName });
      const buffer = await file.arrayBuffer();
      const sha256 = await sha256Hex(buffer);

      setState({ step: "parsing", fileName });
      const parsed = await parseNdcFile(buffer);
      if (!parsed.ok) {
        const failed = parsed as { code: string; missing?: string[] };
        setState({ step: "error", fileName, code: failed.code, missing: failed.missing });
        return;
      }
      const stats: ParsedStats = {
        rows: parsed.rows.length,
        parts: new Set(parsed.rows.map((r) => normalizePartNumber(r.partNumber))).size,
        value: parsed.rows.reduce((s, r) => s + r.value, 0),
        dataDate: parsed.dataDate,
        skipped: parsed.skipped,
      };

      setState({ step: "starting", fileName, stats });
      const begin = unwrap(
        await komboImportBeginAction({
          fileName,
          sha256,
          dataDate: parsed.dataDate,
          rows: parsed.rows.length,
        })
      );
      if (begin.status === "duplicate") {
        setState({ step: "duplicate", fileName, dataDate: begin.data_date });
        return;
      }
      if (begin.status === "older") {
        setState({ step: "older", fileName, latestDate: begin.latest_data_date });
        return;
      }
      importId = begin.import_id;

      const parts = chunk(toImportPayload(parsed.rows), NDC_CHUNK_SIZE);
      for (let i = 0; i < parts.length; i++) {
        setState({ step: "uploading", fileName, stats, done: i, total: parts.length });
        unwrap(await komboImportAddRowsAction({ importId, rows: parts[i] }));
      }

      setState({ step: "finishing", fileName, stats });
      const summary = unwrap(await komboImportFinishAction({ importId }));
      setState({ step: "done", fileName, stats, summary });
    } catch (e) {
      const code = e instanceof Error && e.message ? e.message : "unexpected";
      if (importId) await komboImportAbortAction({ importId, reason: code }).catch(() => null);
      setState({ step: "error", fileName, code });
    } finally {
      await qc.invalidateQueries({ queryKey: komboKeys.overview(orgId) });
    }
  }

  const busy = ["hashing", "parsing", "starting", "uploading", "finishing"].includes(state.step);
  return { state, run, busy, reset: () => setState({ step: "idle" }) };
}

export function useBranchCard(orgId: string | null, partyId: string, enabled: boolean) {
  return useQuery({
    queryKey: ["kombo", "branch-card", orgId, partyId],
    enabled: enabled && !!orgId,
    staleTime: 60_000,
    queryFn: async () => unwrap(await komboBranchCardAction({ partyId })),
  });
}

export function useMarkContact(orgId: string | null, partyId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (args: { linkId: string; action: "verify" | "report"; reason?: string }) =>
      unwrap(await komboMarkContactAction(args)),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["kombo", "branch-card", orgId, partyId] }),
  });
}

export function useImportBranchBook(_orgId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (args: { headName: string; rows: BranchBookRow[] }) =>
      unwrap(await komboImportBranchBookAction(args)),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["kombo"] }),
  });
}

/** Searches the group's stock for the numbers, 1000 at a time (the database limit). */
export function useKomboSearch(orgId: string | null, numbers: string[]) {
  return useQuery({
    queryKey: ["kombo", "search", orgId, numbers],
    enabled: !!orgId && numbers.length > 0,
    staleTime: 60_000,
    queryFn: async (): Promise<GroupStockSearchResult> => {
      let result: GroupStockSearchResult | null = null;
      for (let i = 0; i < numbers.length; i += 1000) {
        const part = unwrap(await komboSearchAction({ numbers: numbers.slice(i, i + 1000) }));
        result = result ? { ...result, items: [...result.items, ...part.items] } : part;
      }
      return result!;
    },
  });
}

export const komboRequestsKey = (orgId: string | null) => ["kombo", "requests", orgId] as const;

export function useKomboRequests(orgId: string | null) {
  return useQuery({
    queryKey: komboRequestsKey(orgId),
    enabled: !!orgId,
    queryFn: async () => unwrap(await komboRequestsAction()),
  });
}

export function useCreateRequests(orgId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (requests: GroupStockRequestDraft[]) =>
      unwrap(await komboCreateRequestsAction({ requests })),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: komboRequestsKey(orgId) });
      // the contact was used: branch cards show it
      void qc.invalidateQueries({ queryKey: ["kombo", "branch-card", orgId] });
    },
  });
}

export function useSetRequestStatus(orgId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (args: {
      requestId: string;
      status: GroupStockRequestStatus;
      note?: string | null;
      remindOn?: string | null;
    }) => unwrap(await komboSetRequestStatusAction(args)),
    onSuccess: () => qc.invalidateQueries({ queryKey: komboRequestsKey(orgId) }),
  });
}
