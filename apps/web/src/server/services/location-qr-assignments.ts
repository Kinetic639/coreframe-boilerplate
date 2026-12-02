import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

export type LocationQrAssignment = {
  assignmentId: string;
  qrCodeId: string;
  token: string;
  label: string | null;
  status: string;
};

/**
 * The active QR code of every location in a branch, keyed by location id, in
 * one query. The locations page used to ask for it once per clicked location.
 * Without qr.read, RLS returns nothing and every location shows "no QR code",
 * exactly as the per-location read did. A failed read returns null, and the
 * page then reads each location's code on demand as before.
 */
export async function listLocationQrAssignments(
  supabase: SupabaseClient,
  orgId: string,
  branchId: string
): Promise<Record<string, LocationQrAssignment> | null> {
  const { data, error } = await supabase
    .from("qr_assignments")
    .select(
      "id, qr_code_id, target_id, qr_codes!qr_assignments_qr_code_id_fkey(token, label, status)"
    )
    .eq("organization_id", orgId)
    .or(`branch_id.eq.${branchId},branch_id.is.null`)
    .eq("target_type", "warehouse.location")
    .is("revoked_at", null)
    .limit(10_000);
  if (error || !data) return null;
  return qrAssignmentsByLocation(data as LocationQrAssignmentRow[]);
}

/** A qr_assignments row with its code: PostgREST embed, or warehouse_locations_view(). */
export type LocationQrAssignmentRow = {
  id: string;
  qr_code_id: string;
  target_id: string;
  qr_codes:
    | { token: string; label: string | null; status: string }
    | { token: string; label: string | null; status: string }[]
    | null;
};

export function qrAssignmentsByLocation(
  rows: LocationQrAssignmentRow[]
): Record<string, LocationQrAssignment> {
  const byLocation: Record<string, LocationQrAssignment> = {};
  for (const row of rows) {
    const code = Array.isArray(row.qr_codes) ? row.qr_codes[0] : row.qr_codes;
    byLocation[row.target_id] = {
      assignmentId: row.id,
      qrCodeId: row.qr_code_id,
      token: code?.token ?? "",
      label: code?.label ?? null,
      status: code?.status ?? "active",
    };
  }
  return byLocation;
}
