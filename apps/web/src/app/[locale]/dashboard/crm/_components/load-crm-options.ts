import "server-only";
import { cache } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { CrmPartiesService } from "@/server/services/crm-parties.service";
import { CrmSettingsService, type CrmSettings } from "@/server/services/crm-settings.service";
import type { CrmFormOptions } from "./crm-ui";

/** How many employees the account manager pickers offer. */
const MEMBER_LIMIT = 50;

/**
 * The CRM settings and the organization's people, read once per request
 * (the page and its parts share the result).
 */
export const loadCrmSettings = cache(
  async (supabase: SupabaseClient, orgId: string): Promise<CrmSettings> =>
    CrmSettingsService.getOrDefaults(supabase, orgId)
);

export const loadCrmMembers = cache(async (supabase: SupabaseClient, orgId: string) => {
  const result = await CrmPartiesService.searchOrgMembers(supabase, orgId, null, MEMBER_LIMIT);
  return result.success
    ? result.data.map((member) => ({
        user_id: member.user_id,
        display_name: member.display_name,
      }))
    : [];
});

export const loadCrmBranches = cache(async (supabase: SupabaseClient, orgId: string) => {
  const { data } = await supabase
    .from("branches")
    .select("id, name")
    .eq("organization_id", orgId)
    .is("deleted_at", null)
    .order("name");
  return (data ?? []) as { id: string; name: string }[];
});

export async function loadCrmFormOptions(
  supabase: SupabaseClient,
  orgId: string
): Promise<CrmFormOptions> {
  const [settings, members, branches] = await Promise.all([
    loadCrmSettings(supabase, orgId),
    loadCrmMembers(supabase, orgId),
    loadCrmBranches(supabase, orgId),
  ]);
  return {
    members,
    tags: settings.tags,
    contactRoles: settings.contact_roles,
    defaultRoles: settings.default_party_roles,
    branches,
  };
}
