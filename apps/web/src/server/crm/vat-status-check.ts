import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isValidNip } from "@/lib/crm/tax-id";
import { fetchWhitelistStatus, RegistryUnavailableError, type VatStatus } from "./registries";

/** A supplier is checked again after a week. */
export const VAT_STATUS_RECHECK_DAYS = 7;
/** Suppliers per run: one run stays well inside a function's time limit. */
export const VAT_STATUS_BATCH = 40;

export interface VatStatusRunResult {
  checked: number;
  changed: number;
  failed: number;
}

type SupplierRow = {
  id: string;
  tax_id_normalized: string | null;
  vat_status: VatStatus | null;
};

/**
 * Checks the VAT status of active Polish suppliers on the white list
 * (status service, 50 000 queries a day), the longest unchecked first.
 * Runs with the service client, for every organization.
 */
export async function runVatStatusCheck(
  supabase: SupabaseClient,
  fetchStatus: typeof fetchWhitelistStatus = fetchWhitelistStatus,
  now = new Date()
): Promise<VatStatusRunResult> {
  const staleBefore = new Date(now.getTime() - VAT_STATUS_RECHECK_DAYS * 86_400_000).toISOString();
  const { data, error } = await supabase
    .from("crm_parties")
    .select("id, tax_id_normalized, vat_status, crm_party_roles!inner(role)")
    .eq("crm_party_roles.role", "supplier")
    .eq("status", "active")
    .eq("country_code", "PL")
    .is("deleted_at", null)
    .is("merged_into_party_id", null)
    .not("tax_id_normalized", "is", null)
    .or(`vat_status_checked_at.is.null,vat_status_checked_at.lt.${staleBefore}`)
    .order("vat_status_checked_at", { ascending: true, nullsFirst: true })
    .limit(VAT_STATUS_BATCH);
  if (error) throw new Error(error.message);

  const result: VatStatusRunResult = { checked: 0, changed: 0, failed: 0 };
  for (const row of (data ?? []) as SupplierRow[]) {
    const nip = row.tax_id_normalized ?? "";
    let status: VatStatus;
    try {
      status = isValidNip(nip) ? await fetchStatus(nip) : "invalid";
    } catch (failure) {
      if (!(failure instanceof RegistryUnavailableError)) throw failure;
      result.failed += 1;
      // The service is down: try the rest on the next run.
      if (result.failed >= 3) break;
      continue;
    }
    const { error: updateError } = await supabase
      .from("crm_parties")
      .update({ vat_status: status, vat_status_checked_at: now.toISOString() })
      .eq("id", row.id);
    if (updateError) {
      result.failed += 1;
      continue;
    }
    result.checked += 1;
    if (status !== row.vat_status) result.changed += 1;
  }
  return result;
}
