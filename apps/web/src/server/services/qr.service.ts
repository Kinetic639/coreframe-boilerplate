/**
 * QR Platform Service
 *
 * Manages QR code identity records (qr_codes) and typed target assignments
 * (qr_assignments) for the platform-wide QR domain.
 *
 * Constraints:
 * - server-only (never import from client components)
 * - uses authenticated Supabase client only (no service role)
 * - never bypasses RLS
 * - fail-closed: returns ServiceResult<T>, never throws to callers
 *
 * Assignment invariant:
 * - organization_id and branch_id on every assignment are always derived
 *   from the QR record and validated target — never trusted from caller input.
 * - A qr_assignments row always satisfies:
 *     assignment.organization_id === qr_codes.organization_id (for the referenced QR)
 *     assignment.branch_id       === target.branch_id (from registry validation)
 *
 * Bidirectional uniqueness (enforced at DB via partial unique indexes):
 * - One active assignment per QR code (qra_one_active_per_qr_idx)
 * - One active QR per target (qra_one_active_per_target_idx)
 */

import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import type { PermissionSnapshot } from "@/lib/types/permissions";
import { checkPermission } from "@/lib/utils/permissions";
import { QR_READ, QR_CREATE, QR_ASSIGN, QR_REVOKE } from "@/lib/constants/permissions";
import { recordActivity } from "@/server/audit/record-activity";

/** First 4 token characters: enough to find the code, not enough to scan it. */
const tokenPrefix = (token: string | null | undefined) => (token ?? "").slice(0, 4);
import { generateQrToken } from "@/lib/qr/token";
import { getTargetDescriptor, isSupportedTargetType } from "@/server/qr/target-registry";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type ServiceResult<T> = { success: true; data: T } | { success: false; error: string };

export interface QrCode {
  id: string;
  organization_id: string;
  token: string;
  label: string | null;
  notes: string | null;
  status: "active" | "revoked" | "expired";
  created_by: string | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  /** Print run that created the code (null for codes made by an assignment). */
  batch_id?: string | null;
  /** Latest print run of the code (its layout is reused for a reprint). */
  last_print_batch_id?: string | null;
  last_scanned_at?: string | null;
  scan_count?: number;
  expired_at?: string | null;
  /** Start of the expiry clock (creation, migration or restore). */
  unused_since?: string | null;
}

export interface QrSettings {
  /** Days after which a never assigned, never scanned code expires; 0 = never. */
  unused_expiry_days: number;
}

export const DEFAULT_QR_SETTINGS: QrSettings = { unused_expiry_days: 180 };

export interface QrAssignment {
  id: string;
  qr_code_id: string;
  organization_id: string;
  branch_id: string | null;
  target_type: string;
  target_id: string;
  assigned_by: string | null;
  assigned_at: string;
  revoked_by: string | null;
  revoked_at: string | null;
  revocation_reason: string | null;
}

export interface QrCodeWithAssignment {
  qr: QrCode;
  assignment: QrAssignment | null;
}

export interface QrCodeWithStatus extends QrCode {
  /** Active assignment summary, or null if unassigned. */
  assignment: { target_type: string; target_id: string; assigned_at?: string } | null;
  /** The print batch the code came from, if any. */
  batch?: { id: string; name: string | null; created_at: string } | null;
}

export interface CreateQrInput {
  label?: string | null;
  notes?: string | null;
  createdBy?: string | null;
}

export interface AssignQrInput {
  qrCodeId: string;
  targetType: string;
  targetId: string;
  assignedBy: string;
  permissionSnapshot: PermissionSnapshot;
}

export interface CreateAndAssignQrInput {
  targetType: string;
  targetId: string;
  assignedBy: string;
  permissionSnapshot: PermissionSnapshot;
  label?: string | null;
  notes?: string | null;
}

export interface RevokeQrInput {
  revokedBy: string;
  reason?: string | null;
}

// ---------------------------------------------------------------------------
// Typed assignment error codes
// ---------------------------------------------------------------------------

export const QR_ASSIGN_ERRORS = {
  QR_ALREADY_ASSIGNED:
    "This QR code is already assigned to another target. Revoke the existing assignment first.",
  TARGET_ALREADY_HAS_QR:
    "This target already has an active QR code assigned. Revoke it before assigning a new one.",
  UNSUPPORTED_TARGET_TYPE: "Target type is not supported by the QR platform.",
  CROSS_ORG_MISMATCH: "Target does not belong to the same organization as the QR code.",
} as const;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function normalizeDbError(error: { code?: string; message: string }): string {
  if (error.code === "42501" || (error.message && error.message.includes("row-level security"))) {
    return "You do not have permission to perform this action.";
  }
  return error.message;
}

/**
 * Maps a Postgres 23505 unique-violation message to a typed assignment error.
 * The constraint name appears in the DB error message.
 */
function mapUniqueViolation(message: string): string {
  if (message.includes("qra_one_active_per_qr_idx")) {
    return QR_ASSIGN_ERRORS.QR_ALREADY_ASSIGNED;
  }
  if (message.includes("qra_one_active_per_target_idx")) {
    return QR_ASSIGN_ERRORS.TARGET_ALREADY_HAS_QR;
  }
  return "A uniqueness constraint was violated.";
}

// ---------------------------------------------------------------------------
// QrCodesService
// ---------------------------------------------------------------------------

export class QrCodesService {
  /**
   * Create a new QR code record for the given org.
   * The token is generated here — callers cannot supply or influence it.
   */
  static async create(
    supabase: SupabaseClient,
    orgId: string,
    input: CreateQrInput
  ): Promise<ServiceResult<QrCode>> {
    const token = generateQrToken();

    const { data, error } = await supabase
      .from("qr_codes")
      .insert({
        organization_id: orgId,
        token,
        label: input.label ?? null,
        notes: input.notes ?? null,
        created_by: input.createdBy ?? null,
      })
      .select("*")
      .single();

    if (error) return { success: false, error: normalizeDbError(error) };
    const code = data as QrCode;
    recordActivity({
      actionKey: "qr.code.created",
      actorUserId: input.createdBy,
      organizationId: orgId,
      entityType: "qr_code",
      entityId: code.id,
      metadata: { qr_code_id: code.id, token_prefix: tokenPrefix(code.token), label: code.label },
    });
    return { success: true, data: code };
  }

  /**
   * Create many codes in one insert (tokens generated here, as in create).
   * Labels are "<prefix> 1", "<prefix> 2"… when a prefix is given.
   */
  static async createBatch(
    supabase: SupabaseClient,
    orgId: string,
    input: {
      count: number;
      labelPrefix?: string | null;
      createdBy?: string | null;
      batchId?: string | null;
    }
  ): Promise<ServiceResult<QrCode[]>> {
    const rows = Array.from({ length: input.count }, (_, i) => ({
      organization_id: orgId,
      token: generateQrToken(),
      label: input.labelPrefix ? `${input.labelPrefix} ${i + 1}` : null,
      created_by: input.createdBy ?? null,
      ...(input.batchId ? { batch_id: input.batchId, last_print_batch_id: input.batchId } : {}),
    }));
    const { data, error } = await supabase.from("qr_codes").insert(rows).select("*");
    if (error) return { success: false, error: normalizeDbError(error) };
    const codes = (data ?? []) as QrCode[];
    if (codes.length > 0) {
      recordActivity({
        actionKey: "qr.codes.batch_created",
        actorUserId: input.createdBy,
        organizationId: orgId,
        entityType: "qr_batch",
        entityId: input.batchId ?? codes[0].id,
        metadata: { count: codes.length, label_prefix: input.labelPrefix ?? null },
      });
    }
    return { success: true, data: codes };
  }

  /**
   * Get a single QR code by id, scoped to the org.
   * Returns null data (not an error) when not found or wrong org — prevents enumeration.
   */
  static async getById(
    supabase: SupabaseClient,
    orgId: string,
    id: string
  ): Promise<ServiceResult<QrCode | null>> {
    const { data, error } = await supabase
      .from("qr_codes")
      .select("*")
      .eq("id", id)
      .eq("organization_id", orgId)
      .is("deleted_at", null)
      .maybeSingle();

    if (error) return { success: false, error: normalizeDbError(error) };
    return { success: true, data: data as QrCode | null };
  }

  /**
   * Batch-load QR codes by id, scoped to the org.
   * Returns all matching non-deleted rows in one query.
   */
  static async getByIds(
    supabase: SupabaseClient,
    orgId: string,
    ids: string[]
  ): Promise<ServiceResult<QrCode[]>> {
    if (ids.length === 0) return { success: true, data: [] };

    const { data, error } = await supabase
      .from("qr_codes")
      .select("*")
      .eq("organization_id", orgId)
      .is("deleted_at", null)
      .in("id", ids);

    if (error) return { success: false, error: normalizeDbError(error) };
    return { success: true, data: (data ?? []) as QrCode[] };
  }

  /**
   * List all active (non-deleted) QR codes for an org, newest first.
   */
  static async listByOrg(
    supabase: SupabaseClient,
    orgId: string
  ): Promise<ServiceResult<QrCode[]>> {
    const { data, error } = await supabase
      .from("qr_codes")
      .select("*")
      .eq("organization_id", orgId)
      .is("deleted_at", null)
      .order("created_at", { ascending: false });

    if (error) return { success: false, error: normalizeDbError(error) };
    return { success: true, data: (data ?? []) as QrCode[] };
  }

  /**
   * List all non-deleted QR codes for an org with active assignment status.
   * Single query via left join — avoids N+1 on management pages.
   */
  static async listWithStatus(
    supabase: SupabaseClient,
    orgId: string
  ): Promise<ServiceResult<QrCodeWithStatus[]>> {
    const assignments =
      "qr_assignments!qr_assignments_qr_code_id_fkey(target_type, target_id, assigned_at, revoked_at)";
    const query = (select: string) =>
      supabase
        .from("qr_codes")
        .select(select)
        .eq("organization_id", orgId)
        .is("deleted_at", null)
        .order("created_at", { ascending: false });

    let { data, error } = await query(
      `*, batch:qr_print_batches(id, name, created_at), ${assignments}`
    );
    // Before migration 20261121140000 there are no print batches: list without.
    if (error) ({ data, error } = await query(`*, ${assignments}`));

    if (error) return { success: false, error: normalizeDbError(error) };

    const rows: QrCodeWithStatus[] = (data ?? []).map((row: any) => {
      const activeAssignment = Array.isArray(row.qr_assignments)
        ? ((
            row.qr_assignments as {
              target_type: string;
              target_id: string;
              assigned_at: string;
              revoked_at: string | null;
            }[]
          ).find((a) => a.revoked_at === null) ?? null)
        : null;

      const { qr_assignments: _, batch, ...qr } = row;
      return {
        ...(qr as QrCode),
        batch: (Array.isArray(batch) ? batch[0] : batch) ?? null,
        assignment: activeAssignment
          ? {
              target_type: activeAssignment.target_type,
              target_id: activeAssignment.target_id,
              assigned_at: activeAssignment.assigned_at,
            }
          : null,
      };
    });

    return { success: true, data: rows };
  }

  /**
   * Permanently revoke a QR code.
   * Also revokes the active assignment so the bidirectional index is freed.
   * Returns an error when the QR is missing, wrong org, or already revoked.
   */
  static async revoke(
    supabase: SupabaseClient,
    orgId: string,
    id: string,
    input: RevokeQrInput
  ): Promise<ServiceResult<void>> {
    // Revoke the active assignment first (if any) so the unique index is freed.
    // Sequencing: assignment before code — if assignment revoke fails the code
    // stays active and the caller can retry cleanly.
    await QrAssignmentsService.revokeActiveForQr(supabase, id, input);

    const { data, error } = await supabase
      .from("qr_codes")
      .update({ status: "revoked", updated_at: new Date().toISOString() })
      .eq("id", id)
      .eq("organization_id", orgId)
      .eq("status", "active")
      .select("id, token, label")
      .single();

    if (error) return { success: false, error: normalizeDbError(error) };
    if (!data) return { success: false, error: "QR code not found or already revoked." };
    const code = data as Pick<QrCode, "id" | "token" | "label">;
    recordActivity({
      actionKey: "qr.code.revoked",
      actorUserId: input.revokedBy,
      organizationId: orgId,
      entityType: "qr_code",
      entityId: id,
      metadata: {
        qr_code_id: id,
        revocation_reason: input.reason ?? null,
        token_prefix: tokenPrefix(code.token),
        label: code.label,
      },
    });
    return { success: true, data: undefined };
  }

  /**
   * Soft-delete codes that have no active assignment (RPC checks qr.revoke).
   * Assigned codes are skipped -- they must be revoked first. Returns how
   * many were deleted.
   */
  static async softDeleteMany(
    supabase: SupabaseClient,
    orgId: string,
    ids: string[]
  ): Promise<ServiceResult<number>> {
    if (ids.length === 0) return { success: true, data: 0 };
    const { data, error } = await supabase.rpc("qr_codes_soft_delete", {
      p_organization_id: orgId,
      p_ids: ids,
    });
    if (error) return { success: false, error: normalizeDbError(error) };
    return { success: true, data: Number(data ?? 0) };
  }

  /** Bring expired codes back to active (RPC checks qr.revoke). */
  static async restoreMany(
    supabase: SupabaseClient,
    orgId: string,
    ids: string[]
  ): Promise<ServiceResult<number>> {
    if (ids.length === 0) return { success: true, data: 0 };
    const { data, error } = await supabase.rpc("qr_codes_restore", {
      p_organization_id: orgId,
      p_ids: ids,
    });
    if (error) return { success: false, error: normalizeDbError(error) };
    return { success: true, data: Number(data ?? 0) };
  }

  /** The organization's QR settings (defaults when none were saved). */
  static async getSettings(
    supabase: SupabaseClient,
    orgId: string
  ): Promise<ServiceResult<QrSettings>> {
    const { data, error } = await supabase
      .from("qr_settings")
      .select("unused_expiry_days")
      .eq("organization_id", orgId)
      .maybeSingle();
    if (error) return { success: false, error: normalizeDbError(error) };
    return { success: true, data: (data as QrSettings | null) ?? DEFAULT_QR_SETTINGS };
  }

  static async saveSettings(
    supabase: SupabaseClient,
    orgId: string,
    settings: QrSettings,
    userId: string | null
  ): Promise<ServiceResult<QrSettings>> {
    const { error } = await supabase.from("qr_settings").upsert(
      {
        organization_id: orgId,
        unused_expiry_days: settings.unused_expiry_days,
        updated_by: userId,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "organization_id" }
    );
    if (error) return { success: false, error: normalizeDbError(error) };
    return { success: true, data: settings };
  }
}

// ---------------------------------------------------------------------------
// QrAssignmentsService
// ---------------------------------------------------------------------------

export class QrAssignmentsService {
  /**
   * Assign a QR code to a typed target.
   *
   * INVARIANT — organization_id and branch_id are ALWAYS derived server-side:
   *   1. QR row is loaded to get organization_id (caller does not supply it).
   *   2. Target is validated via the registry; the registry returns branch_id.
   *   3. A cross-org mismatch (target.orgId !== qr.orgId) is rejected before insert.
   *   4. The inserted row uses only these derived values.
   *
   * Compound permission check:
   *   - qr.assign (QR-platform gate)
   *   - descriptor.requiredAssignPermission (target-module gate)
   *   Both must be present in the permissionSnapshot.
   */
  static async assignToTarget(
    supabase: SupabaseClient,
    input: AssignQrInput
  ): Promise<ServiceResult<QrAssignment>> {
    // Step 1: load QR row; derive org from DB, not from caller
    const { data: qrRow, error: qrError } = await supabase
      .from("qr_codes")
      .select("id, organization_id, status, token, label")
      .eq("id", input.qrCodeId)
      .is("deleted_at", null)
      .maybeSingle();

    if (qrError) return { success: false, error: normalizeDbError(qrError) };
    if (!qrRow) return { success: false, error: "QR code not found." };
    if ((qrRow as QrCode).status !== "active") {
      return { success: false, error: "QR code is revoked and cannot be assigned." };
    }

    const derivedOrgId = (qrRow as Pick<QrCode, "organization_id">).organization_id;

    // Step 2: resolve target descriptor
    if (!isSupportedTargetType(input.targetType)) {
      return { success: false, error: QR_ASSIGN_ERRORS.UNSUPPORTED_TARGET_TYPE };
    }
    const descriptor = getTargetDescriptor(input.targetType)!;

    // Step 3: compound permission check
    if (!checkPermission(input.permissionSnapshot, QR_ASSIGN)) {
      return { success: false, error: "Unauthorized" };
    }
    if (!checkPermission(input.permissionSnapshot, descriptor.requiredAssignPermission)) {
      return { success: false, error: "Unauthorized" };
    }

    // Step 4: validate target via registry (checks existence, org, soft-delete)
    const validation = await descriptor.validate({
      supabase,
      targetId: input.targetId,
      orgId: derivedOrgId,
    });

    if (!validation.valid) {
      if (validation.error === "WRONG_ORG") {
        return { success: false, error: QR_ASSIGN_ERRORS.CROSS_ORG_MISMATCH };
      }
      return {
        success: false,
        error: `Target validation failed: ${validation.error ?? "unknown error"}`,
      };
    }

    // Step 5: insert using derived org and branch — never from caller
    const { data, error: insertError } = await supabase
      .from("qr_assignments")
      .insert({
        qr_code_id: input.qrCodeId,
        organization_id: derivedOrgId,
        branch_id: validation.branchId,
        target_type: input.targetType,
        target_id: input.targetId,
        assigned_by: input.assignedBy,
      })
      .select("*")
      .single();

    if (insertError) {
      if (insertError.code === "23505") {
        return { success: false, error: mapUniqueViolation(insertError.message) };
      }
      return { success: false, error: normalizeDbError(insertError) };
    }

    const qr = qrRow as Pick<QrCode, "token" | "label">;
    recordActivity({
      actionKey: "qr.code.assigned",
      actorUserId: input.assignedBy,
      organizationId: derivedOrgId,
      branchId: validation.branchId ?? null,
      entityType: "qr_code",
      entityId: input.qrCodeId,
      metadata: {
        qr_code_id: input.qrCodeId,
        target_type: input.targetType,
        target_id: input.targetId,
        branch_id: validation.branchId ?? null,
        token_prefix: tokenPrefix(qr.token),
        label: qr.label,
      },
    });
    return { success: true, data: data as QrAssignment };
  }

  /**
   * Generate a brand-new QR code and assign it to a target in one step.
   *
   * UX rationale: forcing users to pick from a pool of pre-generated,
   * unassigned codes is an unintuitive extra step. This composes
   * QrCodesService.create + assignToTarget so the caller gets one button
   * that "just works" — generate, then assign, return both.
   *
   * If assignment fails after the code was created, the orphaned code is
   * revoked so it doesn't linger as unassigned clutter.
   */
  static async createAndAssign(
    supabase: SupabaseClient,
    orgId: string,
    input: CreateAndAssignQrInput
  ): Promise<ServiceResult<{ qr: QrCode; assignment: QrAssignment }>> {
    const createResult = await QrCodesService.create(supabase, orgId, {
      label: input.label ?? null,
      notes: input.notes ?? null,
      createdBy: input.assignedBy,
    });
    if (!createResult.success) return createResult as { success: false; error: string };

    const assignResult = await QrAssignmentsService.assignToTarget(supabase, {
      qrCodeId: createResult.data.id,
      targetType: input.targetType,
      targetId: input.targetId,
      assignedBy: input.assignedBy,
      permissionSnapshot: input.permissionSnapshot,
    });

    if (!assignResult.success) {
      // Roll back the orphaned code — best-effort, don't mask the original error.
      await QrCodesService.revoke(supabase, orgId, createResult.data.id, {
        revokedBy: input.assignedBy,
        reason: "Auto-revoked: assignment failed during create-and-assign",
      });
      return assignResult as { success: false; error: string };
    }

    return { success: true, data: { qr: createResult.data, assignment: assignResult.data } };
  }

  /**
   * Get the single active assignment for a QR code, or null if unassigned.
   */
  static async getActiveForQr(
    supabase: SupabaseClient,
    qrCodeId: string
  ): Promise<ServiceResult<QrAssignment | null>> {
    const { data, error } = await supabase
      .from("qr_assignments")
      .select("*")
      .eq("qr_code_id", qrCodeId)
      .is("revoked_at", null)
      .maybeSingle();

    if (error) return { success: false, error: normalizeDbError(error) };
    return { success: true, data: data as QrAssignment | null };
  }

  /**
   * Get the active assignment for a target, or null if no QR is assigned.
   */
  static async getActiveForTarget(
    supabase: SupabaseClient,
    targetType: string,
    targetId: string
  ): Promise<ServiceResult<QrAssignment | null>> {
    const { data, error } = await supabase
      .from("qr_assignments")
      .select("*")
      .eq("target_type", targetType)
      .eq("target_id", targetId)
      .is("revoked_at", null)
      .maybeSingle();

    if (error) return { success: false, error: normalizeDbError(error) };
    return { success: true, data: data as QrAssignment | null };
  }

  /**
   * Batch-load the active assignment for many targets of the same type.
   * Used by label printing to resolve QR tokens for a multi-selection
   * without N+1 queries. Targets with no active assignment are simply
   * absent from the returned map.
   */
  static async getActiveForTargets(
    supabase: SupabaseClient,
    targetType: string,
    targetIds: string[]
  ): Promise<ServiceResult<Map<string, QrAssignment>>> {
    if (targetIds.length === 0) return { success: true, data: new Map() };

    const { data, error } = await supabase
      .from("qr_assignments")
      .select("*")
      .eq("target_type", targetType)
      .in("target_id", targetIds)
      .is("revoked_at", null);

    if (error) return { success: false, error: normalizeDbError(error) };

    const rows = (data ?? []) as QrAssignment[];
    return { success: true, data: new Map(rows.map((row) => [row.target_id, row])) };
  }

  /**
   * List active QR codes with their assignments for a branch.
   *
   * Phase 1 scope note: this method is intentionally scoped to
   * warehouse.location targets for Phase 1 (the only registered target type).
   * As new target types are added, callers will pass targetType explicitly
   * and this method will be updated to use the registry pattern.
   *
   * Compound permission check required:
   * - qr.read            (QR-platform read gate)
   * - requiredReadPermission from the warehouse.location descriptor
   *   (warehouse.locations.read for Phase 1)
   */
  static async listByBranch(
    supabase: SupabaseClient,
    orgId: string,
    branchId: string,
    permissionSnapshot: PermissionSnapshot
  ): Promise<ServiceResult<QrCodeWithAssignment[]>> {
    if (!checkPermission(permissionSnapshot, QR_READ)) {
      return { success: false, error: "Unauthorized" };
    }

    const descriptor = getTargetDescriptor("warehouse.location");
    if (descriptor && !checkPermission(permissionSnapshot, descriptor.requiredReadPermission)) {
      return { success: false, error: "Unauthorized" };
    }

    const { data, error } = await supabase
      .from("qr_assignments")
      .select(
        `
        *,
        qr_codes!qr_assignments_qr_code_id_fkey (*)
        `
      )
      .eq("organization_id", orgId)
      .eq("branch_id", branchId)
      .eq("target_type", "warehouse.location")
      .is("revoked_at", null);

    if (error) return { success: false, error: normalizeDbError(error) };

    const rows: QrCodeWithAssignment[] = (data ?? []).map((row: any) => ({
      qr: row.qr_codes as QrCode,
      assignment: {
        id: row.id,
        qr_code_id: row.qr_code_id,
        organization_id: row.organization_id,
        branch_id: row.branch_id,
        target_type: row.target_type,
        target_id: row.target_id,
        assigned_by: row.assigned_by,
        assigned_at: row.assigned_at,
        revoked_by: row.revoked_by,
        revoked_at: row.revoked_at,
        revocation_reason: row.revocation_reason,
      } as QrAssignment,
    }));

    return { success: true, data: rows };
  }

  /**
   * Explicitly revoke a single assignment by id.
   * Used when a QR code should be unassigned but remain active for reuse.
   */
  static async revokeAssignment(
    supabase: SupabaseClient,
    orgId: string,
    assignmentId: string,
    input: RevokeQrInput
  ): Promise<ServiceResult<void>> {
    const { data, error } = await supabase
      .from("qr_assignments")
      .update({
        revoked_at: new Date().toISOString(),
        revoked_by: input.revokedBy,
        revocation_reason: input.reason ?? null,
      })
      .eq("id", assignmentId)
      .eq("organization_id", orgId)
      .is("revoked_at", null)
      .select(
        "id, qr_code_id, branch_id, target_type, target_id, qr_codes!qr_assignments_qr_code_id_fkey(token, label)"
      )
      .single();

    if (error) return { success: false, error: normalizeDbError(error) };
    if (!data) return { success: false, error: "Assignment not found or already revoked." };
    const row = data as unknown as {
      qr_code_id: string;
      branch_id: string | null;
      target_type: string;
      target_id: string;
      qr_codes: Pick<QrCode, "token" | "label"> | Pick<QrCode, "token" | "label">[] | null;
    };
    const qr = Array.isArray(row.qr_codes) ? row.qr_codes[0] : row.qr_codes;
    recordActivity({
      actionKey: "qr.code.unassigned",
      actorUserId: input.revokedBy,
      organizationId: orgId,
      branchId: row.branch_id,
      entityType: "qr_code",
      entityId: row.qr_code_id,
      metadata: {
        qr_code_id: row.qr_code_id,
        token_prefix: tokenPrefix(qr?.token),
        label: qr?.label ?? null,
        target_type: row.target_type,
        target_id: row.target_id,
        revocation_reason: input.reason ?? null,
      },
    });
    return { success: true, data: undefined };
  }

  /**
   * Revoke the active assignment for a QR code (if any).
   * Called internally by QrCodesService.revoke before revoking the code itself.
   * Returns success even when there is no active assignment to revoke.
   */
  static async revokeActiveForQr(
    supabase: SupabaseClient,
    qrCodeId: string,
    input: RevokeQrInput
  ): Promise<ServiceResult<void>> {
    const { error } = await supabase
      .from("qr_assignments")
      .update({
        revoked_at: new Date().toISOString(),
        revoked_by: input.revokedBy,
        revocation_reason: input.reason ?? null,
      })
      .eq("qr_code_id", qrCodeId)
      .is("revoked_at", null);

    if (error) return { success: false, error: normalizeDbError(error) };
    return { success: true, data: undefined };
  }
}
