/**
 * Stable codes for database errors of CRM writes. The database raises the
 * crm_* codes itself (migrations 20261221090000, 20261222090000, 20261223090000, 20261224090000, 20261225090000 and 20261227090000);
 * the rest are recognised from Postgres messages. Anything else stays as is.
 */
export const CRM_ERROR_CODES = [
  "crm_party_not_supplier",
  "crm_supplier_in_use",
  "crm_roles_required",
  "crm_item_supplier_exists",
  "crm_not_found",
  "crm_not_member",
  "crm_forbidden",
  "crm_duplicate",
  "crm_in_use",
  "crm_invalid",
  "crm_invalid_tax_id",
  "crm_merge_invalid",
  "crm_registry_limit",
  "crm_registry_unavailable",
  "crm_party_archived",
  "crm_unknown_contact_role",
  "crm_import_too_large",
  "crm_parent_is_branch",
  "crm_party_has_branches",
  "crm_own_branch_taken",
] as const;

export type CrmErrorCode = (typeof CRM_ERROR_CODES)[number];

const RAISED = new Set<string>(CRM_ERROR_CODES);

export function crmErrorCode(message: string | null | undefined): CrmErrorCode | null {
  if (!message) return null;
  const raised = message.match(/\bcrm_[a-z_]+\b/)?.[0];
  if (raised && RAISED.has(raised)) return raised as CrmErrorCode;
  if (/crm_parties_own_branch_unique/.test(message)) return "crm_own_branch_taken";
  if (/duplicate key value/i.test(message)) return "crm_duplicate";
  if (/violates foreign key constraint/i.test(message)) return "crm_in_use";
  if (/row-level security|permission denied/i.test(message)) return "crm_forbidden";
  if (/violates check constraint|violates not-null constraint/i.test(message)) return "crm_invalid";
  if (/multiple \(or no\) rows returned|contains 0 rows/i.test(message)) return "crm_not_found";
  return null;
}
