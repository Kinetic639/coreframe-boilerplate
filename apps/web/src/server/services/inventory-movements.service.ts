import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { movementCrmPartyId } from "@/lib/warehouse/movement-counterparty";
import type { DataViewListParams, PaginatedResult } from "@/lib/data-view/types";
import type {
  CreateDraftMovementInput,
  InventoryMovementDetail,
  InventoryMovementListRow,
  InventoryMovementType,
  InventoryMovementAuditEntry,
  InventoryPickerItem,
  InventoryRelatedMovement,
  InventoryRelatedMovementRelation,
  LocationVariantStock,
} from "@/lib/warehouse/inventory-types";
import {
  toMovementRouteKey,
  normalizeMovementRouteKey,
  movementRouteKeyPattern,
} from "@/lib/warehouse/movement-route-key";
import { InventoryMovementFieldPoliciesService } from "./inventory-movement-field-policies.service";
export type {
  CreateDraftMovementInput,
  InventoryMovementDetail,
  InventoryMovementListRow,
} from "@/lib/warehouse/inventory-types";

export type ServiceResult<T> = { success: true; data: T } | { success: false; error: string };

/**
 * Storno (900, via original/reversal ids) and KPZ (reference_type
 * 'movement_correction' pointing at the corrected PZ) links for one header.
 */
async function loadRelatedMovements(
  supabase: SupabaseClient,
  h: any
): Promise<InventoryRelatedMovement[]> {
  const columns = "id, document_number, route_key, movement_type_code, status, posted_at";
  const directIds = [
    h.reversal_movement_id ? { id: h.reversal_movement_id, relation: "reversed_by" } : null,
    h.original_movement_id ? { id: h.original_movement_id, relation: "reversal_of" } : null,
    h.reference_type === "movement_correction" && h.reference_id
      ? { id: h.reference_id, relation: "correction_of" }
      : null,
  ].filter(Boolean) as Array<{ id: string; relation: InventoryRelatedMovementRelation }>;

  const [directRes, correctionsRes] = await Promise.all([
    directIds.length
      ? supabase
          .from("inventory_movement_headers")
          .select(columns)
          .in(
            "id",
            directIds.map((d) => d.id)
          )
      : Promise.resolve({ data: [] }),
    supabase
      .from("inventory_movement_headers")
      .select(columns)
      .eq("reference_type", "movement_correction")
      .eq("reference_id", h.id)
      .is("deleted_at", null)
      .order("created_at", { ascending: true }),
  ]);

  const byId = new Map(((directRes.data ?? []) as any[]).map((r) => [r.id, r]));
  const toRelated = (r: any, relation: InventoryRelatedMovementRelation) => ({
    id: r.id,
    relation,
    document_number: r.document_number ?? null,
    route_key: r.route_key ?? null,
    movement_type_code: r.movement_type_code ?? null,
    status: r.status,
    posted_at: r.posted_at ?? null,
  });
  return [
    ...directIds.flatMap((d) => (byId.has(d.id) ? [toRelated(byId.get(d.id), d.relation)] : [])),
    ...((correctionsRes.data ?? []) as any[]).map((r) => toRelated(r, "corrected_by")),
  ];
}

export type ReversalError =
  | "unauthorized"
  | "not_found"
  | "reason_required"
  | "not_posted"
  | "already_reversed"
  | "is_reversal"
  | "stock_moved"
  | "has_corrections"
  | "unexpected";

function mapReversalError(error: { code?: string; message?: string }): ReversalError {
  switch (error.code) {
    case "28000":
    case "42501":
      return "unauthorized";
    case "P0002":
      return "not_found";
    case "22023":
      return "reason_required";
    case "P0007":
      return "not_posted";
    case "P0006":
      return "already_reversed";
    case "P0005":
      return "is_reversal";
    case "P0003":
      return "stock_moved";
    case "55000":
      // A document with posted corrections (KPZ / KWZ) is not reversed.
      return /corrections/i.test(error.message ?? "") ? "has_corrections" : "unexpected";
    default:
      return "unexpected";
  }
}

export type CorrectionError =
  | "unauthorized"
  | "not_found"
  | "not_correctable"
  | "reason_required"
  | "too_much"
  | "stock_moved"
  | "unexpected";

function mapCorrectionError(error: { code?: string; message?: string }): CorrectionError {
  const message = error.message ?? "";
  if (error.code === "28000" || error.code === "42501") return "unauthorized";
  if (error.code === "P0002") return "not_found";
  if (error.code === "55000") return "not_correctable";
  if (error.code === "P0003") return "stock_moved";
  if (/reason is required/i.test(message)) return "reason_required";
  if (/left to correct/i.test(message)) return "too_much";
  return "unexpected";
}

/** Columns the movements list sorts by (the rest: newest first). */
const MOVEMENT_SORT_FIELDS = new Set([
  "document_number",
  "movement_type_code",
  "status",
  "posted_at",
  "created_at",
]);

export class InventoryMovementsService {
  private static async _saveRouteKey(
    supabase: SupabaseClient,
    movementId: string,
    displayNumber: string
  ) {
    const routeKey = toMovementRouteKey(displayNumber);
    const { error } = await supabase
      .from("inventory_movement_headers")
      .update({ route_key: routeKey } as any)
      .eq("id", movementId);
    if (error) console.error("[inventory] route key not saved:", movementId, error.message);
    return routeKey;
  }

  private static async _savePartyDetails(
    supabase: SupabaseClient,
    movementId: string,
    input: {
      sender_name?: string | null;
      sender_details?: Record<string, unknown> | null;
      recipient_name?: string | null;
      recipient_details?: Record<string, unknown> | null;
    }
  ) {
    const updates: Record<string, unknown> = {
      sender_name: input.sender_name ?? null,
      sender_details: input.sender_details ?? null,
      recipient_name: input.recipient_name ?? null,
      recipient_details: input.recipient_details ?? null,
    };

    if (input.sender_details) updates.counterparty_details = input.sender_details;
    // The CRM party the document names (PZ: the supplier), by its id.
    updates.counterparty_id = movementCrmPartyId(
      input.sender_details as { crmPartyId?: unknown } | null,
      input.recipient_details as { crmPartyId?: unknown } | null
    );
    // A posted document takes these only once, from whoever posted it, within
    // 15 minutes (inventory_prevent_header_modification).
    const { error } = await supabase
      .from("inventory_movement_headers")
      .update(updates as any)
      .eq("id", movementId);
    if (error) console.error("[inventory] party details not saved:", movementId, error.message);
  }

  static async createDraft(
    supabase: SupabaseClient,
    orgId: string,
    branchId: string,
    input: CreateDraftMovementInput,
    userId: string
  ): Promise<ServiceResult<{ movement_id: string; draft_number: string; status: string }>> {
    const validation = await InventoryMovementFieldPoliciesService.validateDraftInput(
      supabase,
      orgId,
      branchId,
      input
    );
    if (!validation.success) return validation as ServiceResult<any>;

    const { data, error } = await supabase.rpc("inventory_create_draft", {
      p_organization_id: orgId,
      p_branch_id: branchId,
      p_movement_type_code: input.movement_type_code,
      p_lines: input.lines,
      p_operation_date: input.operation_date ?? null,
      p_document_date: input.document_date ?? null,
      p_counterparty_name: input.sender_name ?? null,
      p_external_reference: input.external_reference ?? null,
      p_note: input.note ?? null,
      p_idempotency_key: input.idempotency_key ?? null,
      p_actor_user_id: userId,
    });
    if (error) return { success: false, error: error.message };
    const result = data as any;
    const routeKey = await this._saveRouteKey(supabase, result.movement_id, result.draft_number);
    await this._savePartyDetails(supabase, result.movement_id, input);
    return { success: true, data: { ...result, route_key: routeKey } };
  }

  static async finalizePosting(
    supabase: SupabaseClient,
    movementId: string,
    userId: string
  ): Promise<ServiceResult<{ movement_id: string; document_number: string; status: string }>> {
    const { data, error } = await supabase.rpc("inventory_finalize_posting", {
      p_movement_id: movementId,
      p_actor_user_id: userId,
    });
    if (error) return { success: false, error: error.message };
    const result = data as any;
    if (result.document_number) {
      const routeKey = await this._saveRouteKey(
        supabase,
        result.movement_id,
        result.document_number
      );
      return { success: true, data: { ...result, route_key: routeKey } };
    }
    return { success: true, data: result };
  }

  static async createAndFinalize(
    supabase: SupabaseClient,
    orgId: string,
    branchId: string,
    input: CreateDraftMovementInput,
    userId: string
  ): Promise<ServiceResult<{ movement_id: string; document_number: string; status: string }>> {
    const validation = await InventoryMovementFieldPoliciesService.validateDraftInput(
      supabase,
      orgId,
      branchId,
      input
    );
    if (!validation.success) return validation as ServiceResult<any>;

    const { data, error } = await supabase.rpc("inventory_create_and_finalize", {
      p_organization_id: orgId,
      p_branch_id: branchId,
      p_movement_type_code: input.movement_type_code,
      p_lines: input.lines,
      p_operation_date: input.operation_date ?? null,
      p_document_date: input.document_date ?? null,
      p_counterparty_name: input.sender_name ?? null,
      p_external_reference: input.external_reference ?? null,
      p_note: input.note ?? null,
      p_idempotency_key: input.idempotency_key ?? null,
      p_actor_user_id: userId,
    });
    if (error) return { success: false, error: error.message };
    const result = data as any;
    const routeKey = await this._saveRouteKey(
      supabase,
      result.movement_id,
      result.document_number ?? result.draft_number
    );
    await this._savePartyDetails(supabase, result.movement_id, input);
    return { success: true, data: { ...result, route_key: routeKey } };
  }

  /**
   * A PZ (101) posted together with the reservations of its repair-order
   * parts, in one transaction: either both or neither. `attribution` names
   * the PZ lines (1-based, in line order) delivered for a ZL.
   */
  static async createAndFinalizeReceipt(
    supabase: SupabaseClient,
    orgId: string,
    branchId: string,
    input: CreateDraftMovementInput,
    userId: string,
    attribution: Array<{
      lineIndex: number;
      zlNumber: string | null;
      productCode: string | null;
      sourceLineId?: string | null;
    }>
  ): Promise<
    ServiceResult<{
      movement_id: string;
      document_number: string;
      status: string;
      attribution?: unknown;
    }>
  > {
    const validation = await InventoryMovementFieldPoliciesService.validateDraftInput(
      supabase,
      orgId,
      branchId,
      input
    );
    if (!validation.success) return validation as ServiceResult<any>;

    const { data, error } = await supabase.rpc("inventory_create_and_finalize_receipt", {
      p_organization_id: orgId,
      p_branch_id: branchId,
      p_lines: input.lines,
      p_operation_date: input.operation_date ?? null,
      p_document_date: input.document_date ?? null,
      p_counterparty_name: input.sender_name ?? null,
      p_external_reference: input.external_reference ?? null,
      p_note: input.note ?? null,
      p_idempotency_key: input.idempotency_key ?? null,
      p_actor_user_id: userId,
      p_attribution: attribution.map((a) => ({
        line_index: a.lineIndex,
        zl_number: a.zlNumber,
        product_code: a.productCode,
        source_line_id: a.sourceLineId ?? null,
      })),
    });
    if (error) return { success: false, error: error.message };
    const result = data as any;
    const routeKey = await this._saveRouteKey(
      supabase,
      result.movement_id,
      result.document_number ?? result.draft_number
    );
    await this._savePartyDetails(supabase, result.movement_id, input);
    return { success: true, data: { ...result, route_key: routeKey } };
  }

  /**
   * A delivery of several magazyny: one PZ per magazyn, posted in one
   * transaction (every PZ or none). `documents` are the parts, each with its
   * lines and the attribution of its own lines (1-based within the part).
   */
  static async createAndFinalizeReceipts(
    supabase: SupabaseClient,
    orgId: string,
    branchId: string,
    input: Omit<CreateDraftMovementInput, "lines">,
    documents: Array<{
      lines: CreateDraftMovementInput["lines"];
      attribution: Array<{
        lineIndex: number;
        zlNumber: string | null;
        productCode: string | null;
        sourceLineId?: string | null;
      }>;
    }>,
    userId: string
  ): Promise<
    ServiceResult<
      Array<{
        movement_id: string;
        document_number: string;
        status: string;
        attribution?: unknown;
        route_key: string;
      }>
    >
  > {
    for (const doc of documents) {
      const validation = await InventoryMovementFieldPoliciesService.validateDraftInput(
        supabase,
        orgId,
        branchId,
        { ...input, lines: doc.lines } as CreateDraftMovementInput
      );
      if (!validation.success) return validation as ServiceResult<any>;
    }

    const { data, error } = await supabase.rpc("inventory_create_and_finalize_receipts", {
      p_organization_id: orgId,
      p_branch_id: branchId,
      p_documents: documents.map((doc) => ({
        lines: doc.lines,
        attribution: doc.attribution.map((a) => ({
          line_index: a.lineIndex,
          zl_number: a.zlNumber,
          product_code: a.productCode,
          source_line_id: a.sourceLineId ?? null,
        })),
      })),
      p_operation_date: input.operation_date ?? null,
      p_document_date: input.document_date ?? null,
      p_counterparty_name: input.sender_name ?? null,
      p_external_reference: input.external_reference ?? null,
      p_note: input.note ?? null,
      p_idempotency_key: input.idempotency_key ?? null,
      p_actor_user_id: userId,
    });
    if (error) return { success: false, error: error.message };
    const posted = ((data as any)?.documents ?? []) as Array<any>;
    const out = [];
    for (const result of posted) {
      const routeKey = await this._saveRouteKey(
        supabase,
        result.movement_id,
        result.document_number ?? result.draft_number
      );
      await this._savePartyDetails(supabase, result.movement_id, input as CreateDraftMovementInput);
      out.push({ ...result, route_key: routeKey });
    }
    return { success: true, data: out };
  }

  static async saveDraft(
    supabase: SupabaseClient,
    movementId: string,
    opts: {
      document_date?: string | null;
      operation_date?: string | null;
      sender_name?: string | null;
      sender_details?: Record<string, unknown> | null;
      recipient_name?: string | null;
      recipient_details?: Record<string, unknown> | null;
      external_reference?: string | null;
      note?: string | null;
      lines: Array<{
        variant_id: string;
        unit_id: string;
        quantity: number;
        source_location_id?: string | null;
        destination_location_id?: string | null;
        note?: string | null;
      }>;
    },
    userId: string
  ): Promise<ServiceResult<{ movement_id: string; status: string }>> {
    const { data: header, error: headerError } = await supabase
      .from("inventory_movement_headers")
      .select("organization_id, branch_id, movement_type_code")
      .eq("id", movementId)
      .maybeSingle();
    if (headerError) return { success: false, error: headerError.message };
    if (!header) return { success: false, error: "Movement not found" };

    const h = header as any;
    const validation = await InventoryMovementFieldPoliciesService.validateDraftInput(
      supabase,
      h.organization_id,
      h.branch_id,
      {
        movement_type_code: h.movement_type_code,
        document_date: opts.document_date,
        operation_date: opts.operation_date,
        sender_name: opts.sender_name,
        sender_details: opts.sender_details as any,
        recipient_name: opts.recipient_name,
        recipient_details: opts.recipient_details as any,
        external_reference: opts.external_reference,
        note: opts.note,
        lines: opts.lines,
      }
    );
    if (!validation.success) return validation as ServiceResult<any>;

    const { data, error } = await supabase.rpc("inventory_save_draft", {
      p_movement_id: movementId,
      p_document_date: opts.document_date ?? null,
      p_operation_date: opts.operation_date ?? null,
      p_counterparty_name: opts.sender_name ?? null,
      p_external_reference: opts.external_reference ?? null,
      p_note: opts.note ?? null,
      p_lines: opts.lines,
      p_actor_user_id: userId,
    });
    if (error) return { success: false, error: error.message };
    await this._savePartyDetails(supabase, movementId, opts);
    return { success: true, data: data as any };
  }

  static async cancelMovement(
    supabase: SupabaseClient,
    movementId: string,
    userId: string,
    reason?: string
  ): Promise<ServiceResult<{ movement_id: string; status: string }>> {
    const { data, error } = await supabase.rpc("inventory_cancel_movement", {
      p_movement_id: movementId,
      p_actor_user_id: userId,
      p_reason: reason ?? null,
    });
    if (error) return { success: false, error: error.message };
    return { success: true, data: data as any };
  }

  /**
   * Storno: inventory_reverse_movement posts a 900 with the inverse effect
   * of every line and marks the original 'reversed'; RepairOrder receipt
   * links are mirrored by the attribution trigger. Refused when the stock
   * it would take back has moved on or is committed.
   */
  static async reverseMovement(
    supabase: SupabaseClient,
    movementId: string,
    userId: string,
    reason: string
  ): Promise<ServiceResult<{ reversalMovementId: string; reversalDocumentNumber: string | null }>> {
    const { data, error } = await supabase.rpc("inventory_reverse_movement", {
      p_movement_id: movementId,
      p_actor_user_id: userId,
      p_reason: reason,
    });
    if (error) return { success: false, error: mapReversalError(error) };
    const r = (data ?? {}) as Record<string, unknown>;
    return {
      success: true,
      data: {
        reversalMovementId: String(r.reversal_movement_id),
        reversalDocumentNumber: (r.reversal_document_number as string | null) ?? null,
      },
    };
  }

  /**
   * KPZ: how much of each line of a posted PZ can still be corrected
   * (line quantity minus earlier posted KPZs).
   */
  static async getCorrectableReceiptLines(
    supabase: SupabaseClient,
    movementId: string
  ): Promise<ServiceResult<Record<string, number>>> {
    const { data, error } = await supabase
      .from("inventory_movement_correction_lines")
      .select(
        "original_line_id, quantity, correction:inventory_movement_headers!correction_movement_id(status)"
      )
      .eq("original_movement_id", movementId);
    if (error) return { success: false, error: "Failed to load corrections" };
    const corrected: Record<string, number> = {};
    for (const row of (data ?? []) as any[]) {
      const status = Array.isArray(row.correction)
        ? row.correction[0]?.status
        : row.correction?.status;
      if (status !== "posted") continue;
      corrected[row.original_line_id] =
        (corrected[row.original_line_id] ?? 0) + Number(row.quantity);
    }
    return { success: true, data: corrected };
  }

  /** KPZ: post a correction (102) against a posted PZ; see inventory_post_receipt_correction. */
  static async postReceiptCorrection(
    supabase: SupabaseClient,
    input: {
      actorUserId: string;
      organizationId: string;
      branchId: string;
      movementId: string;
      reason: string;
      lines: Array<{ originalLineId: string; quantity: number }>;
    }
  ): Promise<ServiceResult<{ movementId: string; documentNumber: string | null }>> {
    const { data, error } = await supabase.rpc("inventory_post_receipt_correction", {
      p_actor_user_id: input.actorUserId,
      p_organization_id: input.organizationId,
      p_branch_id: input.branchId,
      p_movement_id: input.movementId,
      p_lines: input.lines.map((l) => ({
        original_line_id: l.originalLineId,
        quantity: l.quantity,
      })),
      p_reason: input.reason,
    });
    if (error) return { success: false, error: mapCorrectionError(error) };
    const r = (data ?? {}) as Record<string, unknown>;
    return {
      success: true,
      data: {
        movementId: String(r.movement_id),
        documentNumber: (r.document_number as string | null) ?? null,
      },
    };
  }

  /** KWZ: post a correction / customer return (202) against a posted WZ; see inventory_post_issue_correction. */
  static async postIssueCorrection(
    supabase: SupabaseClient,
    input: {
      actorUserId: string;
      organizationId: string;
      branchId: string;
      movementId: string;
      reason: string;
      lines: Array<{ originalLineId: string; quantity: number }>;
    },
    /** KWZ for a WZ (201); ZWU, unused parts back from a WU (261) */
    rpc:
      | "inventory_post_issue_correction"
      | "inventory_post_repair_order_return" = "inventory_post_issue_correction"
  ): Promise<ServiceResult<{ movementId: string; documentNumber: string | null }>> {
    const { data, error } = await supabase.rpc(rpc, {
      p_actor_user_id: input.actorUserId,
      p_organization_id: input.organizationId,
      p_branch_id: input.branchId,
      p_movement_id: input.movementId,
      p_lines: input.lines.map((l) => ({
        original_line_id: l.originalLineId,
        quantity: l.quantity,
      })),
      p_reason: input.reason,
    });
    if (error) return { success: false, error: mapCorrectionError(error) };
    const r = (data ?? {}) as Record<string, unknown>;
    return {
      success: true,
      data: {
        movementId: String(r.movement_id),
        documentNumber: (r.document_number as string | null) ?? null,
      },
    };
  }

  static async listMovements(
    supabase: SupabaseClient,
    orgId: string,
    branchId: string,
    params: DataViewListParams
  ): Promise<ServiceResult<PaginatedResult<InventoryMovementListRow>>> {
    const page = params.page ?? 1;
    const pageSize = params.pageSize ?? 25;
    const offset = (page - 1) * pageSize;

    // Sortable header columns; anything else keeps the newest first.
    const sortField =
      params.sort?.field && MOVEMENT_SORT_FIELDS.has(params.sort.field)
        ? params.sort.field
        : "created_at";
    const ascending = sortField !== "created_at" && params.sort?.direction === "asc";

    let query = supabase
      .from("inventory_movement_headers")
      .select(
        "*, warehouse:unit_warehouses!inventory_movement_headers_warehouse_id_fkey(code, name, unit:branch_warehouses!unit_warehouses_unit_id_fkey(code))",
        { count: "exact" }
      )
      .eq("organization_id", orgId)
      .eq("branch_id", branchId)
      .is("deleted_at", null)
      .order(sortField, { ascending, nullsFirst: false });
    if (sortField !== "created_at") query = query.order("created_at", { ascending: false });
    query = query.range(offset, offset + pageSize - 1);

    // Quoted for PostgREST's or(), so numbers like PZ(115)/1/26 match as typed.
    const search = (params.search ?? "").trim().replace(/[\\"]/g, "");
    if (search) {
      const like = `"%${search}%"`;
      query = query.or(
        [
          "draft_number",
          "document_number",
          "sender_name",
          "recipient_name",
          "counterparty_name",
          "external_reference",
        ]
          .map((column) => `${column}.ilike.${like}`)
          .join(",")
      );
    }

    // Each filter takes one value (the older list) or several (the new one).
    const values = (value: unknown) =>
      (Array.isArray(value) ? value : typeof value === "string" ? [value] : []).filter(
        (v): v is string => typeof v === "string" && v.length > 0
      );
    const statuses = values(params.filters?.status);
    if (statuses.length) query = query.in("status", statuses);
    const types = values(params.filters?.movement_type_code);
    if (types.length) query = query.in("movement_type_code", types);
    // U5: by AutoStacja magazyn or jednostka of the document
    const warehouses = values(params.filters?.warehouse_id);
    if (warehouses.length) query = query.in("warehouse_id", warehouses);
    const units = values(params.filters?.unit_id);
    if (units.length) {
      const { data: unitWarehouses } = await supabase
        .from("unit_warehouses")
        .select("id")
        .eq("organization_id", orgId)
        .in("unit_id", units);
      const ids = ((unitWarehouses ?? []) as Array<{ id: string }>).map((w) => w.id);
      query = query.in(
        "warehouse_id",
        ids.length > 0 ? ids : ["00000000-0000-0000-0000-000000000000"]
      );
    }
    // Posted between two days (inclusive, UTC).
    const postedFrom = values(params.filters?.posted_from)[0];
    if (postedFrom && /^\d{4}-\d{2}-\d{2}$/.test(postedFrom)) {
      query = query.gte("posted_at", `${postedFrom}T00:00:00Z`);
    }
    const postedTo = values(params.filters?.posted_to)[0];
    if (postedTo && /^\d{4}-\d{2}-\d{2}$/.test(postedTo)) {
      query = query.lte("posted_at", `${postedTo}T23:59:59.999Z`);
    }

    const { data, error, count } = await query;
    if (error) return { success: false, error: error.message };

    const headers = (data ?? []) as any[];
    if (headers.length === 0) {
      return { success: true, data: { rows: [], totalCount: count ?? 0, page, pageSize } };
    }

    const movementIds = headers.map((h: any) => h.id);
    const typeIds = [...new Set(headers.map((h: any) => h.movement_type_id).filter(Boolean))];

    const [linesRes, typesRes] = await Promise.all([
      supabase
        .from("inventory_movement_lines")
        .select("movement_id, variant_id")
        .in("movement_id", movementIds)
        .is("deleted_at", null),
      typeIds.length
        ? supabase
            .from("inventory_movement_types")
            .select("id, code, name, name_pl")
            .in("id", typeIds)
        : Promise.resolve({ data: [], error: null }),
    ]);

    const lineCountByMovement = new Map<string, number>();
    for (const line of (linesRes.data ?? []) as any[]) {
      lineCountByMovement.set(
        line.movement_id,
        (lineCountByMovement.get(line.movement_id) ?? 0) + 1
      );
    }

    const typesById = new Map(((typesRes.data ?? []) as any[]).map((t: any) => [t.id, t]));

    const items: InventoryMovementListRow[] = headers.map((h: any) => {
      const mvtType = typesById.get(h.movement_type_id);
      return {
        id: h.id,
        draft_number: h.draft_number,
        document_number: h.document_number,
        route_key: h.route_key ?? toMovementRouteKey(h.document_number ?? h.draft_number ?? h.id),
        document_type_code: h.document_type_code,
        movement_type_code: h.movement_type_code ?? "",
        movement_type_name: mvtType?.name_pl ?? mvtType?.name ?? h.movement_type_code ?? "",
        status: h.status,
        line_count: lineCountByMovement.get(h.id) ?? 0,
        product_names: "",
        sender_name: h.sender_name ?? h.counterparty_name ?? null,
        recipient_name: h.recipient_name ?? null,
        external_reference: h.external_reference,
        created_by: h.created_by,
        created_at: h.created_at,
        posted_at: h.posted_at,
        warehouse_code: h.warehouse?.code ?? null,
        warehouse_name: h.warehouse?.name ?? null,
        unit_code: h.warehouse?.unit?.code ?? null,
      };
    });

    return { success: true, data: { rows: items, totalCount: count ?? 0, page, pageSize } };
  }

  static async getMovementDetail(
    supabase: SupabaseClient,
    orgId: string,
    branchId: string,
    movementIdentifier: string
  ): Promise<ServiceResult<InventoryMovementDetail>> {
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      movementIdentifier
    );
    let query = supabase
      .from("inventory_movement_headers")
      .select("*")
      .eq("organization_id", orgId)
      .eq("branch_id", branchId)
      .is("deleted_at", null);
    if (isUuid) {
      query = query.eq("id", movementIdentifier);
    } else {
      // A posted header is immutable, so the route_key saved after posting
      // is often missing; fall back to the number it was derived from:
      // PZ(115)-1-26-3112 <- PZ(115)/1/26/3112, PZ-2026-000006 <- PZ/2026/000006.
      const key = normalizeMovementRouteKey(movementIdentifier).replace(/[^A-Z0-9()+\-_]/g, "");
      const pattern = movementRouteKeyPattern(movementIdentifier);
      if (!pattern) return { success: false, error: "Movement not found" };
      query = query
        .or(
          `route_key.eq."${key}",draft_number.eq."${key}",document_number.like."${pattern}",draft_number.like."${pattern}"`
        )
        .limit(10);
    }
    const { data: found, error: headerError } = isUuid ? await query.limit(1) : await query;

    if (headerError) return { success: false, error: headerError.message };
    const candidates = (found ?? []) as any[];
    // The exact one first: a "-" in the key matches any one character.
    const wanted = normalizeMovementRouteKey(movementIdentifier);
    const header =
      candidates.find(
        (c) =>
          c.id === movementIdentifier ||
          c.route_key === wanted ||
          (c.document_number && toMovementRouteKey(c.document_number) === wanted) ||
          (c.draft_number && toMovementRouteKey(c.draft_number) === wanted)
      ) ?? candidates[0];
    if (!header) return { success: false, error: "Movement not found" };

    const h = header as any;

    // Resolve branch name and created_by user name
    const [branchRes, creatorRes] = await Promise.all([
      supabase.from("branches").select("id, name").eq("id", h.branch_id).maybeSingle(),
      h.created_by
        ? supabase
            .from("users")
            .select("id, first_name, last_name, email")
            .eq("id", h.created_by)
            .maybeSingle()
        : Promise.resolve({ data: null }),
    ]);
    const branchName = (branchRes.data as any)?.name ?? null;
    const creatorData = creatorRes.data as any;
    const createdByName = creatorData
      ? [creatorData.first_name, creatorData.last_name].filter(Boolean).join(" ") ||
        creatorData.email ||
        null
      : null;

    const [linesRes, typeRes, auditRes] = await Promise.all([
      supabase
        .from("inventory_movement_lines")
        .select(
          "id, line_number, variant_id, unit_id, quantity, unit_cost, source_location_id, destination_location_id, note, snapshot_product_name, snapshot_sku, snapshot_unit_code, snapshot_source_location_name, snapshot_destination_location_name, warehouse:unit_warehouses!inventory_movement_lines_warehouse_id_fkey(code, name), destination_warehouse:unit_warehouses!inventory_movement_lines_destination_warehouse_id_fkey(code, name)"
        )
        .eq("movement_id", h.id)
        .is("deleted_at", null)
        .order("line_number"),
      h.movement_type_id
        ? supabase
            .from("inventory_movement_types")
            .select("id, code, name, name_pl")
            .eq("id", h.movement_type_id)
            .maybeSingle()
        : Promise.resolve({ data: null, error: null }),
      (supabase as any)
        .from("inventory_movement_audit_log")
        .select("id, action, old_status, new_status, actor_user_id, actor_user_name, created_at")
        .eq("movement_id", h.id)
        .order("created_at", { ascending: true }),
    ]);

    // A failed line query must not look like a document without lines.
    if (linesRes.error) return { success: false, error: linesRes.error.message };
    const lines = (linesRes.data ?? []) as any[];
    const mvtType = typeRes.data as any;
    const auditEntries = (auditRes.data ?? []) as any[];

    const variantIds = [...new Set(lines.map((l: any) => l.variant_id))];
    const unitIds = [...new Set(lines.map((l: any) => l.unit_id))];
    const locationIds = [
      ...new Set(
        lines.flatMap((l: any) => [l.source_location_id, l.destination_location_id]).filter(Boolean)
      ),
    ];

    const [variantsRes, unitsRes, locationsRes] = await Promise.all([
      variantIds.length
        ? supabase
            .from("inventory_variants")
            .select("id, sku, product_id")
            .eq("organization_id", orgId)
            .in("id", variantIds)
        : Promise.resolve({ data: [] }),
      unitIds.length
        ? supabase
            .from("inventory_units")
            .select("id, code")
            .eq("organization_id", orgId)
            .in("id", unitIds)
        : Promise.resolve({ data: [] }),
      locationIds.length
        ? supabase.from("warehouse_locations").select("id, name").in("id", locationIds)
        : Promise.resolve({ data: [] }),
    ]);

    const auditActorIds = [
      ...new Set(auditEntries.map((e: any) => e.actor_user_id).filter(Boolean)),
    ] as string[];
    const auditActorsRes = auditActorIds.length
      ? await supabase
          .from("users")
          .select("id, first_name, last_name, email")
          .in("id", auditActorIds)
      : { data: [] };
    const auditActorsById = new Map(
      ((auditActorsRes.data ?? []) as any[]).map((u: any) => [u.id, u])
    );

    const variants = (variantsRes.data ?? []) as any[];
    const productIds = [...new Set(variants.map((v: any) => v.product_id))];
    const productsRes = productIds.length
      ? await supabase
          .from("inventory_products")
          .select("id, name")
          .eq("organization_id", orgId)
          .in("id", productIds)
      : { data: [] };

    const variantsById = new Map(variants.map((v: any) => [v.id, v]));
    const productsById = new Map(((productsRes.data ?? []) as any[]).map((p: any) => [p.id, p]));
    const unitsById = new Map(((unitsRes.data ?? []) as any[]).map((u: any) => [u.id, u]));
    const locationsById = new Map(((locationsRes.data ?? []) as any[]).map((l: any) => [l.id, l]));

    const enrichedLines = lines.map((l: any) => {
      const variant = variantsById.get(l.variant_id);
      const product = variant ? productsById.get(variant.product_id) : null;
      const unit = unitsById.get(l.unit_id);
      const isPosted = h.status === "posted" || h.status === "reversed";
      return {
        id: l.id,
        line_number: l.line_number,
        variant_id: l.variant_id,
        sku: isPosted ? (l.snapshot_sku ?? variant?.sku ?? "") : (variant?.sku ?? ""),
        product_name: isPosted
          ? (l.snapshot_product_name ?? product?.name ?? "")
          : (product?.name ?? ""),
        quantity: Number(l.quantity),
        unit_code: isPosted ? (l.snapshot_unit_code ?? unit?.code ?? "") : (unit?.code ?? ""),
        unit_cost: l.unit_cost ? Number(l.unit_cost) : null,
        source_location_id: l.source_location_id,
        source_location_name: isPosted
          ? (l.snapshot_source_location_name ??
            locationsById.get(l.source_location_id)?.name ??
            null)
          : (locationsById.get(l.source_location_id)?.name ?? null),
        destination_location_id: l.destination_location_id,
        destination_location_name: isPosted
          ? (l.snapshot_destination_location_name ??
            locationsById.get(l.destination_location_id)?.name ??
            null)
          : (locationsById.get(l.destination_location_id)?.name ?? null),
        warehouse_code: l.warehouse?.code ?? null,
        warehouse_name: l.warehouse?.name ?? null,
        destination_warehouse_code: l.destination_warehouse?.code ?? null,
        note: l.note ?? null,
      };
    });

    return {
      success: true,
      data: {
        id: h.id,
        draft_number: h.draft_number,
        document_number: h.document_number,
        route_key: h.route_key ?? toMovementRouteKey(h.document_number ?? h.draft_number ?? h.id),
        document_type_code: h.document_type_code,
        movement_type_code: h.movement_type_code ?? "",
        movement_type_name: mvtType?.name_pl ?? mvtType?.name ?? h.movement_type_code ?? "",
        status: h.status,
        line_count: enrichedLines.length,
        product_names: enrichedLines
          .map((l) => l.product_name)
          .filter(Boolean)
          .join(", "),
        sender_name: h.sender_name ?? h.counterparty_name ?? null,
        recipient_name: h.recipient_name ?? null,
        sender_details: (h as any).sender_details ?? (h as any).counterparty_details ?? null,
        recipient_details: (h as any).recipient_details ?? null,
        external_reference: h.external_reference,
        created_by: h.created_by,
        created_at: h.created_at,
        posted_at: h.posted_at,
        note: h.note,
        operation_date: h.operation_date,
        document_date: h.document_date,
        branch_name: branchName,
        created_by_name: createdByName,
        lines: enrichedLines,
        related_movements: await loadRelatedMovements(supabase, h),
        audit_log: auditEntries.map((e: any) => {
          const actor = e.actor_user_id ? auditActorsById.get(e.actor_user_id) : null;
          const actorName = actor
            ? [actor.first_name, actor.last_name].filter(Boolean).join(" ") || actor.email
            : e.actor_user_name;
          return {
            id: e.id,
            action: e.action,
            old_status: e.old_status,
            new_status: e.new_status,
            actor_user_id: e.actor_user_id ?? null,
            actor_user_name: actorName ?? null,
            created_at: e.created_at,
          };
        }),
      },
    };
  }

  static async listMovementTypes(
    supabase: SupabaseClient,
    orgId: string
  ): Promise<ServiceResult<InventoryMovementType[]>> {
    const { data, error } = await supabase
      .from("inventory_movement_types")
      .select(
        "id, code, name, name_pl, name_en, category, document_type_id, requires_source_location, requires_destination_location, requires_reference, requires_note, cost_impact"
      )
      .eq("organization_id", orgId)
      .eq("is_active", true)
      .is("deleted_at", null)
      .order("code");

    if (error) return { success: false, error: error.message };

    const types = (data ?? []) as any[];
    if (types.length === 0) return { success: true, data: [] };

    const docTypeIds = [...new Set(types.map((t: any) => t.document_type_id))];
    const { data: docTypes } = await supabase
      .from("inventory_document_types")
      .select("id, code")
      .in("id", docTypeIds);

    const docTypesById = new Map(((docTypes ?? []) as any[]).map((dt: any) => [dt.id, dt]));

    return {
      success: true,
      data: types.map((t: any) => ({
        id: t.id,
        code: t.code,
        name: t.name,
        name_pl: t.name_pl,
        name_en: t.name_en,
        document_type_code: docTypesById.get(t.document_type_id)?.code ?? "",
        category: t.category,
        requires_source_location: t.requires_source_location,
        requires_destination_location: t.requires_destination_location,
        requires_reference: t.requires_reference,
        requires_note: t.requires_note,
        cost_impact: t.cost_impact,
      })),
    };
  }

  static async listVariantsInLocation(
    supabase: SupabaseClient,
    orgId: string,
    branchId: string,
    locationId: string,
    search?: string
  ): Promise<ServiceResult<LocationVariantStock[]>> {
    const { data: balances, error: balError } = await supabase
      .from("inventory_balances")
      .select("variant_id, on_hand_quantity")
      .eq("organization_id", orgId)
      .eq("branch_id", branchId)
      .eq("location_id", locationId)
      .gt("on_hand_quantity", 0);

    if (balError) return { success: false, error: balError.message };
    if (!balances || balances.length === 0) return { success: true, data: [] };

    const variantIds = (balances as any[]).map((b) => b.variant_id);
    const onHandByVariant = new Map(
      (balances as any[]).map((b) => [b.variant_id, Number(b.on_hand_quantity)])
    );

    const variantQuery = supabase
      .from("inventory_variants")
      .select("id, sku, product_id")
      .eq("organization_id", orgId)
      .eq("status", "active")
      .is("deleted_at", null)
      .in("id", variantIds);

    const { data: variants, error: varError } = await variantQuery;
    if (varError) return { success: false, error: varError.message };

    const productIds = [...new Set((variants as any[]).map((v) => v.product_id))];
    const [productsRes, unitsRes] = await Promise.all([
      productIds.length
        ? supabase
            .from("inventory_products")
            .select("id, name, base_unit_id")
            .eq("organization_id", orgId)
            .in("id", productIds)
        : Promise.resolve({ data: [] }),
      supabase.from("inventory_units").select("id, code").eq("organization_id", orgId),
    ]);

    const productsById = new Map(((productsRes.data ?? []) as any[]).map((p) => [p.id, p]));
    const unitsById = new Map(((unitsRes.data ?? []) as any[]).map((u) => [u.id, u]));

    let results: LocationVariantStock[] = (variants as any[])
      .map((v) => {
        const product = productsById.get(v.product_id);
        if (!product) return null;
        const unit = unitsById.get(product.base_unit_id);
        return {
          variant_id: v.id,
          product_name: product.name as string,
          sku: v.sku as string,
          unit_id: product.base_unit_id as string,
          unit_code: (unit?.code ?? "") as string,
          on_hand_quantity: onHandByVariant.get(v.id) ?? 0,
        };
      })
      .filter((r): r is LocationVariantStock => r !== null);

    if (search) {
      const q = search.toLowerCase();
      results = results.filter(
        (r) => r.sku.toLowerCase().includes(q) || r.product_name.toLowerCase().includes(q)
      );
    }

    return { success: true, data: results };
  }

  static async searchPickerItems(
    supabase: SupabaseClient,
    orgId: string,
    branchId: string,
    opts: {
      query?: string;
      sourceLocationId?: string | null;
      limit?: number;
    }
  ): Promise<ServiceResult<InventoryPickerItem[]>> {
    const limit = opts.limit ?? 50;
    const isLocationMode = !!opts.sourceLocationId;

    let variantIds: string[] | null = null;
    const locationOnHand = new Map<string, number>();

    if (isLocationMode) {
      const { data: balances, error: balError } = await supabase
        .from("inventory_balances")
        .select("variant_id, on_hand_quantity, reserved_quantity, allocated_quantity, blocked")
        .eq("organization_id", orgId)
        .eq("branch_id", branchId)
        .eq("location_id", opts.sourceLocationId!)
        .gt("on_hand_quantity", 0);

      if (balError) return { success: false, error: balError.message };

      // Only what is free can be moved: reserved (for a ZL, ZW or transfer),
      // allocated (in a container) and blocked stock stays where it is --
      // the engine refuses to strand it. Reserved parts move by putaway.
      const free = ((balances ?? []) as any[])
        .map((b) => ({
          variantId: b.variant_id as string,
          free:
            Number(b.on_hand_quantity) -
            Number(b.reserved_quantity ?? 0) -
            Number(b.allocated_quantity ?? 0) -
            Number(b.blocked ?? 0),
        }))
        .filter((b) => b.free > 0);
      if (free.length === 0) return { success: true, data: [] };

      variantIds = free.map((b) => b.variantId);
      for (const b of free) locationOnHand.set(b.variantId, b.free);
    }

    let vQuery = supabase
      .from("inventory_variants")
      .select("id, sku, barcode, product_id")
      .eq("organization_id", orgId)
      .eq("status", "active")
      .is("deleted_at", null)
      .order("sku")
      .limit(limit);

    if (variantIds) {
      vQuery = vQuery.in("id", variantIds);
    }

    if (opts.query) {
      vQuery = vQuery.or(`sku.ilike.%${opts.query}%,barcode.ilike.%${opts.query}%`);
    }

    const { data: variantsRaw, error: vError } = await vQuery;
    if (vError) return { success: false, error: vError.message };

    const variants = (variantsRaw ?? []) as any[];
    if (variants.length === 0) return { success: true, data: [] };

    const productIds = [...new Set(variants.map((v: any) => v.product_id))];

    const { data: productsRaw, error: pError } = await supabase
      .from("inventory_products")
      .select("id, name, base_unit_id, brand_name, manufacturer_name")
      .eq("organization_id", orgId)
      .in("id", productIds);

    if (pError) return { success: false, error: pError.message };
    const products = (productsRaw ?? []) as any[];

    if (opts.query) {
      const q = opts.query.toLowerCase();
      const nameMatchProductIds = new Set(
        products
          .filter((p: any) => (p.name as string).toLowerCase().includes(q))
          .map((p: any) => p.id)
      );
      const skuMatchVariantIds = new Set(variants.map((v: any) => v.id));
      const allMatchVariantIds = new Set([
        ...skuMatchVariantIds,
        ...variants.filter((v: any) => nameMatchProductIds.has(v.product_id)).map((v: any) => v.id),
      ]);
      // re-filter to include product name matches too
      // Already have all needed data, just include them all since DB filtered by SKU
    }

    const productsById = new Map(products.map((p: any) => [p.id, p]));
    const unitIds = [...new Set(products.map((p: any) => p.base_unit_id))];

    const { data: unitsRaw } = unitIds.length
      ? await supabase
          .from("inventory_units")
          .select("id, code")
          .eq("organization_id", orgId)
          .in("id", unitIds)
      : { data: [] };
    const unitsById = new Map(((unitsRaw ?? []) as any[]).map((u: any) => [u.id, u]));

    const totalOnHandMap = new Map<string, number>();
    if (!isLocationMode) {
      const vIds = variants.map((v: any) => v.id);
      const { data: totals, error: totalsError } = await supabase
        .from("inventory_balances")
        .select("variant_id, on_hand_quantity")
        .eq("organization_id", orgId)
        .eq("branch_id", branchId)
        .in("variant_id", vIds)
        .gt("on_hand_quantity", 0);
      // Otherwise every item would show 0 on hand.
      if (totalsError) return { success: false, error: totalsError.message };

      for (const t of (totals ?? []) as any[]) {
        totalOnHandMap.set(
          t.variant_id,
          (totalOnHandMap.get(t.variant_id) ?? 0) + Number(t.on_hand_quantity)
        );
      }
    }

    let items: InventoryPickerItem[] = variants.map((v: any) => {
      const product = productsById.get(v.product_id);
      const unit = product ? unitsById.get(product.base_unit_id) : null;
      return {
        variant_id: v.id,
        product_id: v.product_id,
        sku: v.sku,
        barcode: v.barcode ?? null,
        product_name: product?.name ?? "",
        brand_name: product?.brand_name ?? null,
        manufacturer_name: product?.manufacturer_name ?? null,
        unit_id: product?.base_unit_id ?? "",
        unit_code: unit?.code ?? "",
        total_on_hand: totalOnHandMap.get(v.id) ?? null,
        source_location_on_hand: locationOnHand.get(v.id) ?? null,
      };
    });

    if (opts.query) {
      const q = opts.query.toLowerCase();
      items = items.filter(
        (item) =>
          item.sku.toLowerCase().includes(q) ||
          item.product_name.toLowerCase().includes(q) ||
          (item.barcode && item.barcode.toLowerCase().includes(q)) ||
          (item.brand_name && item.brand_name.toLowerCase().includes(q))
      );

      items.sort((a, b) => {
        const aExact = a.sku.toLowerCase() === q ? -1 : 0;
        const bExact = b.sku.toLowerCase() === q ? -1 : 0;
        return aExact - bExact;
      });
    }

    return { success: true, data: items.slice(0, limit) };
  }
}
