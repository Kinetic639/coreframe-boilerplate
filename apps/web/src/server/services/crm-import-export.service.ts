import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  CrmContactExportRecord,
  CrmContactImportRow,
  CrmPartyExportRecord,
  CrmPartyImportRow,
} from "@/lib/crm/csv";
import type { CrmImportMode } from "@/lib/validations/crm";
import type { ServiceResult } from "./crm-parties.service";

/** The export stops here: a bigger register needs a paged export. */
export const CRM_EXPORT_MAX_ROWS = 10000;
const PAGE = 1000;

export type CrmImportRowResult = {
  row: number;
  status: "created" | "updated" | "skipped" | "error";
  party_id?: string;
  contact_id?: string;
  warning?: "party_not_found" | "link_failed";
  error?: string;
};

export type CrmImportSummary = {
  created: number;
  updated: number;
  skipped: number;
  failed: number;
  results: CrmImportRowResult[];
};

export function summarizeImport(results: CrmImportRowResult[]): CrmImportSummary {
  const count = (status: CrmImportRowResult["status"]) =>
    results.filter((result) => result.status === status).length;
  return {
    created: count("created"),
    updated: count("updated"),
    skipped: count("skipped"),
    failed: count("error"),
    results,
  };
}

type PartyExportRow = Omit<CrmPartyExportRecord, "roles" | "address"> & {
  crm_party_roles: Array<{ role: string }> | null;
  crm_party_addresses: Array<{
    street: string | null;
    building_number: string | null;
    unit_number: string | null;
    postal_code: string | null;
    city: string | null;
    is_default: boolean;
    deleted_at: string | null;
  }> | null;
};

type ContactExportRow = Omit<CrmContactExportRecord, "links"> & {
  crm_party_contacts: Array<{
    relationship_type: string;
    deleted_at: string | null;
    crm_parties: {
      display_name: string | null;
      tax_id: string | null;
      counterparty_number: number | null;
    } | null;
  }> | null;
};

/** Pages of a query until it ends or reaches the export limit. */
async function readAll<T>(
  page: (
    from: number,
    to: number
  ) => PromiseLike<{ data: unknown; error: { message: string } | null }>
): Promise<ServiceResult<T[]>> {
  const rows: T[] = [];
  for (let from = 0; from < CRM_EXPORT_MAX_ROWS; from += PAGE) {
    const { data, error } = await page(from, Math.min(from + PAGE, CRM_EXPORT_MAX_ROWS) - 1);
    if (error) return { success: false, error: error.message };
    const chunk = (data ?? []) as T[];
    rows.push(...chunk);
    if (chunk.length < PAGE) break;
  }
  return { success: true, data: rows };
}

export const CrmImportExportService = {
  /** Counterparties (archived too, merged ones not) with roles and the default address. */
  async exportParties(
    supabase: SupabaseClient,
    orgId: string
  ): Promise<ServiceResult<CrmPartyExportRecord[]>> {
    const result = await readAll<PartyExportRow>((from, to) =>
      supabase
        .from("crm_parties")
        .select(
          "counterparty_number, display_name, legal_name, party_kind, tax_id, vat_id, regon, krs, email, phone, website, status, tags, country_code, default_payment_days, default_currency, notes, crm_party_roles(role), crm_party_addresses(street, building_number, unit_number, postal_code, city, is_default, deleted_at)"
        )
        .eq("organization_id", orgId)
        .is("deleted_at", null)
        .is("merged_into_party_id", null)
        .order("counterparty_number", { ascending: true })
        .range(from, to)
    );
    if ("error" in result) return { success: false, error: result.error };

    return {
      success: true,
      data: result.data.map(({ crm_party_roles, crm_party_addresses, ...party }) => {
        const addresses = (crm_party_addresses ?? []).filter((address) => !address.deleted_at);
        const address = addresses.find((item) => item.is_default) ?? addresses[0] ?? null;
        return {
          ...party,
          tags: party.tags ?? [],
          roles: (crm_party_roles ?? []).map((item) => item.role).sort(),
          address: address
            ? {
                street: address.street,
                building_number: address.building_number,
                unit_number: address.unit_number,
                postal_code: address.postal_code,
                city: address.city,
              }
            : null,
        };
      }),
    };
  },

  /** People the user can see, each with their links to counterparties. */
  async exportContacts(
    supabase: SupabaseClient,
    orgId: string
  ): Promise<ServiceResult<CrmContactExportRecord[]>> {
    const result = await readAll<ContactExportRow>((from, to) =>
      supabase
        .from("crm_contacts")
        .select(
          "display_name, first_name, last_name, email, phone, mobile, job_title, visibility_scope, notes, crm_party_contacts(relationship_type, deleted_at, crm_parties(display_name, tax_id, counterparty_number))"
        )
        .eq("organization_id", orgId)
        .is("deleted_at", null)
        .order("display_name", { ascending: true })
        .order("id", { ascending: true })
        .range(from, to)
    );
    if ("error" in result) return { success: false, error: result.error };

    return {
      success: true,
      data: result.data.map(({ crm_party_contacts, ...contact }) => ({
        ...contact,
        links: (crm_party_contacts ?? [])
          .filter((link) => !link.deleted_at && link.crm_parties)
          .map((link) => ({
            party_name: link.crm_parties?.display_name ?? null,
            party_tax_id: link.crm_parties?.tax_id ?? null,
            party_number: link.crm_parties?.counterparty_number ?? null,
            relationship_type: link.relationship_type,
          })),
      })),
    };
  },

  async importParties(
    supabase: SupabaseClient,
    orgId: string,
    rows: CrmPartyImportRow[],
    mode: CrmImportMode
  ): Promise<ServiceResult<CrmImportSummary>> {
    const { data, error } = await supabase.rpc("crm_import_parties", {
      p_org: orgId,
      p_rows: rows,
      p_on_duplicate: mode,
    });
    if (error) return { success: false, error: error.message };
    return { success: true, data: summarizeImport((data ?? []) as CrmImportRowResult[]) };
  },

  async importContacts(
    supabase: SupabaseClient,
    orgId: string,
    rows: CrmContactImportRow[],
    mode: CrmImportMode
  ): Promise<ServiceResult<CrmImportSummary>> {
    const { data, error } = await supabase.rpc("crm_import_contacts", {
      p_org: orgId,
      p_rows: rows,
      p_on_duplicate: mode,
    });
    if (error) return { success: false, error: error.message };
    return { success: true, data: summarizeImport((data ?? []) as CrmImportRowResult[]) };
  },
};
