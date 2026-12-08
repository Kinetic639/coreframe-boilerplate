import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { ServiceResult } from "./crm-parties.service";

type PartyRef = { id: string; display_name: string; counterparty_number: number };

/** The CRM dashboard in one call (crm_dashboard); counts follow the user's read access. */
export type CrmDashboard = {
  parties: number;
  archived_parties: number;
  suppliers: number;
  clients: number;
  contacts: number;
  new_parties_30d: number;
  recent_parties: Array<PartyRef & { created_at: string }>;
  suppliers_without_tax_id: number;
  suppliers_without_tax_id_list: PartyRef[];
  vat_issues: number;
  vat_issues_list: Array<
    PartyRef & { vat_status: "not_registered" | "invalid"; vat_status_checked_at: string | null }
  >;
  recent_deliveries: Array<{
    id: string;
    document_number: string | null;
    posted_at: string | null;
    branch_id: string;
    counterparty_id: string;
    party_name: string | null;
  }>;
};

export const CrmDashboardService = {
  async get(supabase: SupabaseClient, orgId: string): Promise<ServiceResult<CrmDashboard>> {
    const { data, error } = await supabase.rpc("crm_dashboard", { p_org: orgId });
    if (error) return { success: false, error: error.message };
    return { success: true, data: data as CrmDashboard };
  },
};
