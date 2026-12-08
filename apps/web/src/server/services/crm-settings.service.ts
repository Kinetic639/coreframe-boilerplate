import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { CrmContactVisibility, CrmPartyRole, CrmSettingsInput } from "@/lib/validations/crm";
import type { ServiceResult } from "./crm-parties.service";

export type CrmSettings = {
  default_party_roles: CrmPartyRole[];
  default_contact_visibility: CrmContactVisibility;
  tags: string[];
  contact_roles: Array<{ key: string; label: string }>;
  private_contacts_visible_to: "owner" | "managers";
  branch_contacts_visible_to: "branch" | "organization";
  updated_at: string | null;
};

/** What an organization without a settings row gets (the table defaults). */
export const CRM_DEFAULT_SETTINGS: CrmSettings = {
  default_party_roles: ["client"],
  default_contact_visibility: "organization",
  tags: [],
  contact_roles: [],
  private_contacts_visible_to: "owner",
  branch_contacts_visible_to: "branch",
  updated_at: null,
};

const COLUMNS =
  "default_party_roles, default_contact_visibility, tags, contact_roles, private_contacts_visible_to, branch_contacts_visible_to, updated_at";

export const CrmSettingsService = {
  async get(supabase: SupabaseClient, orgId: string): Promise<ServiceResult<CrmSettings>> {
    const { data, error } = await supabase
      .from("crm_settings")
      .select(COLUMNS)
      .eq("organization_id", orgId)
      .maybeSingle();

    if (error) return { success: false, error: error.message };
    if (!data) return { success: true, data: CRM_DEFAULT_SETTINGS };
    return { success: true, data: { ...CRM_DEFAULT_SETTINGS, ...(data as Partial<CrmSettings>) } };
  },

  /** Settings or the defaults: a read error must not block creating a record. */
  async getOrDefaults(supabase: SupabaseClient, orgId: string): Promise<CrmSettings> {
    const result = await CrmSettingsService.get(supabase, orgId);
    return result.success ? result.data : CRM_DEFAULT_SETTINGS;
  },

  async save(
    supabase: SupabaseClient,
    orgId: string,
    userId: string,
    input: CrmSettingsInput
  ): Promise<ServiceResult<CrmSettings>> {
    const { error } = await supabase.from("crm_settings").upsert(
      {
        organization_id: orgId,
        ...input,
        updated_by: userId,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "organization_id" }
    );

    if (error) return { success: false, error: error.message };
    return CrmSettingsService.get(supabase, orgId);
  },
};
