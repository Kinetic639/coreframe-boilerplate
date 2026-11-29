import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { ServiceResult } from "./inventory-movements.service";
import {
  OrganizationEntityNumbersService,
  type OrganizationEntityNumberParty,
} from "./organization.service";

export type SvwmsDefaultCounterparty = {
  id: string;
  counterparty_number: number;
  display_name: string;
  legal_name: string | null;
};

/**
 * The CRM counterparty a PZ from the SVWMS matcher import names as its
 * supplier (inventory_settings.svwms_default_counterparty_id). Each
 * organization sets it once: the SVWMS deliveries come from one supplier.
 */
export class InventoryCounterpartySettingsService {
  /** The default party's id, or null when none is set or it cannot be read. */
  static async getSvwmsDefaultCounterpartyId(
    supabase: SupabaseClient,
    orgId: string
  ): Promise<string | null> {
    // Never in the way of the import: an unreadable setting is no setting.
    try {
      const { data, error } = await supabase
        .from("inventory_settings")
        .select("svwms_default_counterparty_id")
        .eq("organization_id", orgId)
        .is("deleted_at", null)
        .maybeSingle();
      if (error || !data) return null;
      return (data as { svwms_default_counterparty_id: string | null })
        .svwms_default_counterparty_id;
    } catch {
      return null;
    }
  }

  /** The default party, resolved with its address, when it is active. */
  static async getSvwmsDefaultParty(
    supabase: SupabaseClient,
    orgId: string
  ): Promise<OrganizationEntityNumberParty | null> {
    const partyId = await this.getSvwmsDefaultCounterpartyId(supabase, orgId);
    if (!partyId) return null;
    const party = await this.activeParty(supabase, orgId, partyId);
    if (!party) return null;
    const resolved = await OrganizationEntityNumbersService.resolveParty(
      supabase,
      orgId,
      party.id,
      party.counterparty_number
    );
    if (!resolved.success || resolved.data.entity_type !== "crm_party") return null;
    return resolved.data.party;
  }

  static async getSvwmsDefault(
    supabase: SupabaseClient,
    orgId: string
  ): Promise<SvwmsDefaultCounterparty | null> {
    const partyId = await this.getSvwmsDefaultCounterpartyId(supabase, orgId);
    return partyId ? this.activeParty(supabase, orgId, partyId) : null;
  }

  static async setSvwmsDefault(
    supabase: SupabaseClient,
    orgId: string,
    partyId: string | null,
    userId: string
  ): Promise<ServiceResult<SvwmsDefaultCounterparty | null>> {
    let party: SvwmsDefaultCounterparty | null = null;
    if (partyId) {
      party = await this.activeParty(supabase, orgId, partyId);
      if (!party) return { success: false, error: "counterparty_not_found" };
    }
    const { error } = await supabase.from("inventory_settings").upsert(
      {
        organization_id: orgId,
        svwms_default_counterparty_id: partyId,
        updated_by: userId,
      } as any,
      { onConflict: "organization_id" }
    );
    if (error) return { success: false, error: error.message };
    return { success: true, data: party };
  }

  private static async activeParty(
    supabase: SupabaseClient,
    orgId: string,
    partyId: string
  ): Promise<SvwmsDefaultCounterparty | null> {
    const { data, error } = await supabase
      .from("crm_parties")
      .select("id, counterparty_number, display_name, legal_name")
      .eq("organization_id", orgId)
      .eq("id", partyId)
      .eq("status", "active")
      .is("deleted_at", null)
      .maybeSingle();
    if (error || !data) return null;
    return data as SvwmsDefaultCounterparty;
  }
}
