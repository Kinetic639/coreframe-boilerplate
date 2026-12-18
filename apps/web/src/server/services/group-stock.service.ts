import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import type { GroupStockSearchResult, NdcRowPayload } from "@/lib/tools/kombo/types";

export type ServiceResult<T> = { success: true; data: T } | { success: false; error: string };

export type GroupStockImportBegin =
  | { status: "started"; import_id: string }
  | { status: "duplicate"; import_id: string; data_date: string; finished_at: string }
  | { status: "older"; latest_data_date: string };

export interface GroupStockImportSummary {
  status: "done";
  import_id: string;
  data_date: string;
  previous_import_id: string | null;
  lots: number;
  parts: number;
  warehouses: number;
  total_value: number;
  lots_added: number | null;
  lots_removed: number | null;
  qty_out: number | null;
  qty_in: number | null;
}

export interface GroupStockImportRow {
  id: string;
  file_name: string;
  data_date: string;
  status: "staging" | "done" | "failed";
  lots_count: number | null;
  parts_count: number | null;
  warehouses_count: number | null;
  total_value: number | null;
  lots_added: number | null;
  lots_removed: number | null;
  qty_out: number | null;
  qty_in: number | null;
  error: string | null;
  created_by: string;
  created_at: string;
  finished_at: string | null;
}

export interface GroupStockWarehouse {
  id: string;
  name: string;
  code: string | null;
  kind: string | null;
  unit_code: string | null;
  dealer_code: string | null;
  location_name: string | null;
  party_id: string | null;
  is_own: boolean;
  included: boolean;
  last_seen_import_id: string | null;
  party: { id: string; display_name: string } | null;
}

export interface GroupStockSettings {
  reject_min_days: number;
  reject_min_value: number;
  value_basis: "lot" | "part_warehouse";
  warn_days: number;
  stale_after_days: number;
  skip_unavailable: boolean;
  count_days_to_today: boolean;
}

export const GROUP_STOCK_DEFAULT_SETTINGS: GroupStockSettings = {
  reject_min_days: 270,
  reject_min_value: 300,
  value_basis: "lot",
  warn_days: 180,
  stale_after_days: 3,
  skip_unavailable: true,
  count_days_to_today: true,
};

/** Database errors as short codes the UI translates. */
export function mapGroupStockError(error: { code?: string; message?: string }): string {
  switch (error.code) {
    case "42501":
      return "unauthorized";
    case "28000":
      return "unauthenticated";
    case "P0002":
      return "not_found";
    case "23505":
      return "already_imported";
    case "55000":
      if (error.message?.includes("newer import")) return "older_than_latest";
      if (error.message?.includes("incomplete")) return "incomplete";
      return "import_closed";
    case "22023":
    case "22P02":
    case "23514":
      return "invalid_input";
    default:
      return "unexpected";
  }
}

const SETTINGS_COLUMNS =
  "reject_min_days, reject_min_value, value_basis, warn_days, stale_after_days, skip_unavailable, count_days_to_today";

export interface GroupStockBranchBookResult {
  head_party_id: string;
  linked: number;
  rows: {
    row: number | null;
    status: "created" | "updated" | "error";
    party_id?: string;
    contact?: "created" | "exists" | null;
    warehouses?: number;
    error?: string;
  }[];
}

export interface GroupStockBranchContact {
  link_id: string;
  contact_id: string;
  display_name: string;
  email: string | null;
  phone: string | null;
  job_title: string | null;
  relationship_type: string;
  is_primary: boolean;
  verified_at: string | null;
  last_used_at: string | null;
  reported_at: string | null;
  report_reason: string | null;
}

export interface GroupStockBranchCard {
  branch: {
    id: string;
    party_id: string;
    location_name: string;
    unit_code: string | null;
    dealer_code: string | null;
    aliases: string[];
    is_own: boolean;
  } | null;
  warehouses: {
    id: string;
    name: string;
    is_own: boolean;
    included: boolean;
    lots: number;
    value: number;
  }[];
  stale: { lots: number; value: number; min_days: number; min_value: number };
  contacts: GroupStockBranchContact[];
  data_date: string | null;
}

export type GroupStockRequestStatus =
  | "sent"
  | "confirmed"
  | "in_transit"
  | "received"
  | "rejected"
  | "cancelled";

export interface GroupStockRequestLine {
  id: string;
  position: number;
  part_number: string;
  part_name: string | null;
  qty: number;
  warehouse_name: string | null;
  doc_number: string | null;
  doc_date: string | null;
  days: number | null;
  value: number | null;
  blocks: boolean;
}

export interface GroupStockRequest {
  id: string;
  number: string;
  party_id: string | null;
  location_name: string;
  to_emails: string[];
  subject: string | null;
  order_ref: string | null;
  status: GroupStockRequestStatus;
  remind_on: string | null;
  note: string | null;
  status_changed_at: string;
  created_by: string | null;
  created_at: string;
  lines: GroupStockRequestLine[];
}

/** What group_stock_request_create takes for one branch. */
export interface GroupStockRequestDraft {
  party_id: string | null;
  location: string;
  party_contact_id: string | null;
  to: string[];
  subject: string | null;
  order_ref: string | null;
  remind_days: number | null;
  lines: {
    part_number: string;
    part_name: string | null;
    qty: number;
    warehouse_id: string | null;
    warehouse: string | null;
    doc_number: string | null;
    doc_date: string | null;
    days: number | null;
    value: number | null;
    blocks: boolean;
  }[];
}

export class GroupStockService {
  static async beginImport(
    supabase: SupabaseClient,
    organizationId: string,
    args: { fileName: string; sha256: string; dataDate: string; rows: number }
  ): Promise<ServiceResult<GroupStockImportBegin>> {
    const { data, error } = await supabase.rpc("group_stock_import_begin", {
      p_organization_id: organizationId,
      p_file_name: args.fileName,
      p_file_sha256: args.sha256,
      p_data_date: args.dataDate,
      p_rows_expected: args.rows,
    });
    if (error) return { success: false, error: mapGroupStockError(error) };
    return { success: true, data: data as GroupStockImportBegin };
  }

  static async addRows(
    supabase: SupabaseClient,
    importId: string,
    rows: NdcRowPayload[]
  ): Promise<ServiceResult<number>> {
    const { data, error } = await supabase.rpc("group_stock_import_add_rows", {
      p_import_id: importId,
      p_rows: rows,
    });
    if (error) return { success: false, error: mapGroupStockError(error) };
    return { success: true, data: Number(data) };
  }

  static async finishImport(
    supabase: SupabaseClient,
    importId: string
  ): Promise<ServiceResult<GroupStockImportSummary>> {
    const { data, error } = await supabase.rpc("group_stock_import_finish", {
      p_import_id: importId,
    });
    if (error) return { success: false, error: mapGroupStockError(error) };
    return { success: true, data: data as GroupStockImportSummary };
  }

  static async abortImport(
    supabase: SupabaseClient,
    importId: string,
    reason: string | null
  ): Promise<ServiceResult<null>> {
    const { error } = await supabase.rpc("group_stock_import_abort", {
      p_import_id: importId,
      p_error: reason,
    });
    if (error) return { success: false, error: mapGroupStockError(error) };
    return { success: true, data: null };
  }

  static async search(
    supabase: SupabaseClient,
    organizationId: string,
    numbers: string[]
  ): Promise<ServiceResult<GroupStockSearchResult>> {
    const { data, error } = await supabase.rpc("group_stock_search", {
      p_organization_id: organizationId,
      p_numbers: numbers,
    });
    if (error) return { success: false, error: mapGroupStockError(error) };
    return { success: true, data: data as GroupStockSearchResult };
  }

  static async listImports(
    supabase: SupabaseClient,
    organizationId: string,
    limit = 30
  ): Promise<ServiceResult<GroupStockImportRow[]>> {
    const { data, error } = await supabase
      .from("group_stock_imports")
      .select(
        "id, file_name, data_date, status, lots_count, parts_count, warehouses_count, total_value, lots_added, lots_removed, qty_out, qty_in, error, created_by, created_at, finished_at"
      )
      .eq("organization_id", organizationId)
      .order("created_at", { ascending: false })
      .limit(limit);
    if (error) return { success: false, error: mapGroupStockError(error) };
    return { success: true, data: (data ?? []) as GroupStockImportRow[] };
  }

  static async listWarehouses(
    supabase: SupabaseClient,
    organizationId: string
  ): Promise<ServiceResult<GroupStockWarehouse[]>> {
    const { data, error } = await supabase
      .from("group_stock_warehouses")
      .select(
        "id, name, code, kind, unit_code, dealer_code, location_name, party_id, is_own, included, last_seen_import_id, party:crm_parties(id, display_name)"
      )
      .eq("organization_id", organizationId)
      .order("location_name", { ascending: true })
      .order("name", { ascending: true });
    if (error) return { success: false, error: mapGroupStockError(error) };
    return { success: true, data: (data ?? []) as unknown as GroupStockWarehouse[] };
  }

  /** Branch book: creates or updates the group branches in the CRM. */
  static async importBranchBook(
    supabase: SupabaseClient,
    organizationId: string,
    headName: string,
    rows: unknown[]
  ): Promise<ServiceResult<GroupStockBranchBookResult>> {
    const { data, error } = await supabase.rpc("group_stock_branch_book_import", {
      p_organization_id: organizationId,
      p_head_name: headName,
      p_rows: rows,
    });
    if (error) return { success: false, error: mapGroupStockError(error) };
    return { success: true, data: data as GroupStockBranchBookResult };
  }

  /** Links warehouses without a branch to the branch of their location. */
  static async autolink(
    supabase: SupabaseClient,
    organizationId: string
  ): Promise<ServiceResult<number>> {
    const { data, error } = await supabase.rpc("group_stock_autolink", {
      p_organization_id: organizationId,
    });
    if (error) return { success: false, error: mapGroupStockError(error) };
    return { success: true, data: Number(data ?? 0) };
  }

  static async markContact(
    supabase: SupabaseClient,
    organizationId: string,
    linkId: string,
    action: "verify" | "report" | "used",
    reason: string | null
  ): Promise<ServiceResult<true>> {
    const { error } = await supabase.rpc("group_stock_contact_mark", {
      p_organization_id: organizationId,
      p_party_contact_id: linkId,
      p_action: action,
      p_reason: reason,
    });
    if (error) return { success: false, error: mapGroupStockError(error) };
    return { success: true, data: true };
  }

  /** What Kombo knows about a CRM counterparty; null when it is not a group branch. */
  static async branchCard(
    supabase: SupabaseClient,
    organizationId: string,
    partyId: string
  ): Promise<ServiceResult<GroupStockBranchCard | null>> {
    const { data, error } = await supabase.rpc("group_stock_branch_card", {
      p_organization_id: organizationId,
      p_party_id: partyId,
    });
    if (error) return { success: false, error: mapGroupStockError(error) };
    if (!data) return { success: true, data: null };
    const card = data as GroupStockBranchCard;
    return {
      success: true,
      data: {
        ...card,
        warehouses: card.warehouses.map((w) => ({
          ...w,
          lots: Number(w.lots),
          value: Number(w.value),
        })),
        stale: {
          ...card.stale,
          lots: Number(card.stale.lots),
          value: Number(card.stale.value),
          min_value: Number(card.stale.min_value),
        },
      },
    };
  }

  /** Lots and value per warehouse in the current import. */
  static async warehouseTotals(
    supabase: SupabaseClient,
    organizationId: string
  ): Promise<ServiceResult<Record<string, { lots: number; value: number }>>> {
    const { data, error } = await supabase.rpc("group_stock_warehouse_totals", {
      p_organization_id: organizationId,
    });
    if (error) return { success: false, error: mapGroupStockError(error) };
    const out: Record<string, { lots: number; value: number }> = {};
    for (const row of (data ?? []) as { warehouse_id: string; lots: number; value: number }[])
      out[row.warehouse_id] = { lots: Number(row.lots), value: Number(row.value) };
    return { success: true, data: out };
  }

  /** Display names of the people who loaded the files. */
  static async createRequests(
    supabase: SupabaseClient,
    organizationId: string,
    requests: GroupStockRequestDraft[]
  ): Promise<ServiceResult<{ id: string; number: string; location: string }[]>> {
    const { data, error } = await supabase.rpc("group_stock_request_create", {
      p_organization_id: organizationId,
      p_requests: requests,
    });
    if (error) return { success: false, error: mapGroupStockError(error) };
    return { success: true, data: data as { id: string; number: string; location: string }[] };
  }

  static async setRequestStatus(
    supabase: SupabaseClient,
    organizationId: string,
    args: {
      requestId: string;
      status: GroupStockRequestStatus;
      note?: string | null;
      remindOn?: string | null;
    }
  ): Promise<ServiceResult<null>> {
    const { error } = await supabase.rpc("group_stock_request_set_status", {
      p_organization_id: organizationId,
      p_request_id: args.requestId,
      p_status: args.status,
      p_note: args.note ?? null,
      p_remind_on: args.remindOn ?? null,
    });
    if (error) return { success: false, error: mapGroupStockError(error) };
    return { success: true, data: null };
  }

  static async listRequests(
    supabase: SupabaseClient,
    organizationId: string,
    limit = 300
  ): Promise<ServiceResult<GroupStockRequest[]>> {
    const { data, error } = await supabase
      .from("group_stock_requests")
      .select(
        "id, number, party_id, location_name, to_emails, subject, order_ref, status, remind_on, note, status_changed_at, created_by, created_at, lines:group_stock_request_lines(id, position, part_number, part_name, qty, warehouse_name, doc_number, doc_date, days, value, blocks)"
      )
      .eq("organization_id", organizationId)
      .order("created_at", { ascending: false })
      .limit(limit);
    if (error) return { success: false, error: mapGroupStockError(error) };
    const rows = (data ?? []) as unknown as GroupStockRequest[];
    for (const r of rows) {
      r.lines = [...(r.lines ?? [])].sort((a, b) => a.position - b.position);
      for (const l of r.lines) {
        l.qty = Number(l.qty);
        if (l.value !== null) l.value = Number(l.value);
      }
    }
    return { success: true, data: rows };
  }

  static async userNames(
    supabase: SupabaseClient,
    userIds: string[]
  ): Promise<Record<string, string>> {
    if (userIds.length === 0) return {};
    const { data } = await supabase
      .from("users")
      .select("id, first_name, last_name")
      .in("id", [...new Set(userIds)]);
    const out: Record<string, string> = {};
    for (const u of (data ?? []) as {
      id: string;
      first_name: string | null;
      last_name: string | null;
    }[]) {
      const name = [u.first_name, u.last_name].filter(Boolean).join(" ").trim();
      if (name) out[u.id] = name;
    }
    return out;
  }

  static async getSettings(
    supabase: SupabaseClient,
    organizationId: string
  ): Promise<ServiceResult<GroupStockSettings>> {
    const { data, error } = await supabase
      .from("group_stock_settings")
      .select(SETTINGS_COLUMNS)
      .eq("organization_id", organizationId)
      .maybeSingle();
    if (error) return { success: false, error: mapGroupStockError(error) };
    return {
      success: true,
      data: data
        ? { ...(data as GroupStockSettings), reject_min_value: Number(data.reject_min_value) }
        : GROUP_STOCK_DEFAULT_SETTINGS,
    };
  }

  static async saveSettings(
    supabase: SupabaseClient,
    organizationId: string,
    settings: Partial<GroupStockSettings>
  ): Promise<ServiceResult<GroupStockSettings>> {
    const { data, error } = await supabase.rpc("group_stock_settings_upsert", {
      p_organization_id: organizationId,
      p_settings: settings,
    });
    if (error) return { success: false, error: mapGroupStockError(error) };
    const row = data as GroupStockSettings;
    return { success: true, data: { ...row, reject_min_value: Number(row.reject_min_value) } };
  }

  static async updateWarehouse(
    supabase: SupabaseClient,
    warehouseId: string,
    changes: { party_id?: string | null; is_own?: boolean; included?: boolean }
  ): Promise<ServiceResult<GroupStockWarehouse>> {
    const { data, error } = await supabase.rpc("group_stock_warehouse_update", {
      p_warehouse_id: warehouseId,
      p_changes: changes,
    });
    if (error) return { success: false, error: mapGroupStockError(error) };
    return { success: true, data: data as GroupStockWarehouse };
  }
}
