import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { DataViewListParams, PaginatedResult } from "@/lib/data-view/types";
import type {
  CreateCrmPartyAddressInput,
  CreateCrmPartyInput,
  CrmPartyRole,
  LinkCrmPartyContactInput,
  UpdateCrmPartyInput,
  UnlinkCrmPartyContactInput,
  DeleteCrmPartyAddressInput,
} from "@/lib/validations/crm";
import { crmPartyRoleSchema, crmPartyStatusSchema } from "@/lib/validations/crm";
import { escapeLike, quotedContains } from "@/lib/crm/search";

export type ServiceResult<T> = { success: true; data: T } | { success: false; error: string };

export interface CrmPartyListRow {
  id: string;
  organization_id: string;
  counterparty_number: number;
  party_kind: "organization" | "individual";
  display_name: string;
  legal_name: string | null;
  tax_id: string | null;
  email: string | null;
  phone: string | null;
  status: "active" | "inactive" | "archived";
  roles: CrmPartyRole[];
  created_at: string;
  updated_at: string;
}

export interface CrmPartyContactLink {
  id: string;
  party_id: string;
  contact_id: string;
  relationship_type: string;
  is_primary: boolean;
  contact_display_name: string | null;
  contact_email: string | null;
  contact_phone: string | null;
}

export interface CrmPartyAddress {
  id: string;
  party_id: string;
  address_type: string;
  is_default: boolean;
  country: string | null;
  city: string | null;
  postal_code: string | null;
  street: string | null;
  building_number: string | null;
  unit_number: string | null;
  region: string | null;
}

export interface CrmPartyDetail extends CrmPartyListRow {
  vat_id: string | null;
  regon: string | null;
  krs: string | null;
  website: string | null;
  logo_storage_path: string | null;
  notes: string | null;
  contacts: CrmPartyContactLink[];
  addresses: CrmPartyAddress[];
}

export interface CrmSupplierOption {
  id: string;
  counterparty_number: number;
  display_name: string;
  legal_name?: string | null;
  tax_id?: string | null;
  email: string | null;
  phone: string | null;
  website?: string | null;
  logo_storage_path?: string | null;
  roles?: CrmPartyRole[];
  city?: string | null;
  postal_code?: string | null;
  street?: string | null;
}

export interface CrmContractorSearchInput {
  role?: CrmPartyRole;
  number?: number | null;
  name?: string | null;
  taxId?: string | null;
  email?: string | null;
  phone?: string | null;
  query?: string | null;
  limit?: number;
}

export interface CrmCounterpartyLookup {
  id: string;
  counterparty_number: number;
  display_name: string;
  legal_name: string | null;
  tax_id: string | null;
  email: string | null;
  phone: string | null;
  status: string;
  address: CrmPartyAddress | null;
}

type RoleRow = { role: CrmPartyRole };
type PartyRow = Omit<CrmPartyDetail, "roles" | "contacts" | "addresses"> & {
  crm_party_roles?: RoleRow[] | RoleRow | null;
};

const SORTABLE_FIELDS = new Set([
  "counterparty_number",
  "display_name",
  "party_kind",
  "status",
  "created_at",
  "updated_at",
]);

function resolveSortField(field: string | null | undefined): string {
  return field && SORTABLE_FIELDS.has(field) ? field : "counterparty_number";
}

const PARTY_ROLES: readonly CrmPartyRole[] = crmPartyRoleSchema.options;
const PARTY_STATUSES = crmPartyStatusSchema.options;

/** A filter's values (one or several), only the known ones. */
function listFilter<T extends string>(value: unknown, known: readonly T[]): T[] {
  const values = Array.isArray(value) ? value : typeof value === "string" ? value.split(",") : [];
  return values.filter((item): item is T => known.includes(item as T));
}

function rolesFromRow(row: { crm_party_roles?: RoleRow[] | RoleRow | null }): CrmPartyRole[] {
  const roles = row.crm_party_roles;
  if (!roles) return [];
  return (Array.isArray(roles) ? roles : [roles]).map((item) => item.role);
}

function mapListRow(row: PartyRow): CrmPartyListRow {
  return {
    id: row.id,
    organization_id: row.organization_id,
    counterparty_number: row.counterparty_number,
    party_kind: row.party_kind,
    display_name: row.display_name,
    legal_name: row.legal_name,
    tax_id: row.tax_id,
    email: row.email,
    phone: row.phone,
    status: row.status,
    roles: rolesFromRow(row),
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export const CrmPartiesService = {
  async listForDataView(
    supabase: SupabaseClient,
    orgId: string,
    params: DataViewListParams
  ): Promise<ServiceResult<PaginatedResult<CrmPartyListRow>>> {
    const page = params.page ?? 1;
    const pageSize = params.pageSize ?? 50;
    const offset = (page - 1) * pageSize;

    const roles = listFilter(params.filters?.role, PARTY_ROLES);
    const statuses = listFilter(params.filters?.status, PARTY_STATUSES);

    // A role filter keeps the parties that have one of the roles, and still
    // shows all of each party's roles (a second, inner-joined embed filters).
    let query = supabase
      .from("crm_parties")
      .select(
        `id, organization_id, counterparty_number, party_kind, display_name, legal_name, tax_id, email, phone, status, created_at, updated_at, crm_party_roles(role)${
          roles.length ? ", role_match:crm_party_roles!inner(role)" : ""
        }`,
        { count: "exact" }
      )
      .eq("organization_id", orgId)
      .is("deleted_at", null);

    const search = params.search?.trim();
    if (search) {
      // One trigram-indexed column (name, legal name, NIP, VAT ID, e-mail, phone).
      const clauses = [`search_text.ilike.${quotedContains(search)}`];
      const numeric = Number(search);
      if (/^\d+$/.test(search) && Number.isSafeInteger(numeric) && numeric > 0)
        clauses.push(`counterparty_number.eq.${numeric}`);
      query = query.or(clauses.join(","));
    }

    if (roles.length) query = query.in("role_match.role", roles);
    if (statuses.length) query = query.in("status", statuses);

    const sortField = resolveSortField(params.sort?.field);
    const ascending = params.sort?.direction === "asc";
    const { data, error, count } = await query
      .order(sortField, { ascending })
      .order("id", { ascending: true })
      .range(offset, offset + pageSize - 1);

    if (error) return { success: false, error: error.message };

    return {
      success: true,
      data: {
        rows: ((data ?? []) as unknown as PartyRow[]).map(mapListRow),
        totalCount: count ?? 0,
        page,
        pageSize,
      },
    };
  },

  async getDetail(
    supabase: SupabaseClient,
    orgId: string,
    partyId: string
  ): Promise<ServiceResult<CrmPartyDetail>> {
    const { data, error } = await supabase
      .from("crm_parties")
      .select(
        "id, organization_id, counterparty_number, party_kind, display_name, legal_name, tax_id, vat_id, regon, krs, email, phone, website, logo_storage_path, status, notes, created_at, updated_at, crm_party_roles(role)"
      )
      .eq("id", partyId)
      .eq("organization_id", orgId)
      .is("deleted_at", null)
      .single();

    if (error) return { success: false, error: error.message };
    const row = data as unknown as PartyRow;

    const [contactsResult, addressesResult] = await Promise.all([
      supabase
        .from("crm_party_contacts")
        .select(
          "id, party_id, contact_id, relationship_type, is_primary, crm_contacts(display_name, email, phone)"
        )
        .eq("party_id", partyId)
        .eq("organization_id", orgId)
        .is("deleted_at", null),
      supabase
        .from("crm_party_addresses")
        .select(
          "id, party_id, address_type, is_default, country, city, postal_code, street, building_number, unit_number, region"
        )
        .eq("party_id", partyId)
        .eq("organization_id", orgId)
        .is("deleted_at", null),
    ]);

    if (contactsResult.error) return { success: false, error: contactsResult.error.message };
    if (addressesResult.error) return { success: false, error: addressesResult.error.message };

    const contacts = ((contactsResult.data ?? []) as unknown[]).map((item) => {
      const link = item as {
        id: string;
        party_id: string;
        contact_id: string;
        relationship_type: string;
        is_primary: boolean;
        crm_contacts?: {
          display_name?: string;
          email?: string | null;
          phone?: string | null;
        } | null;
      };
      return {
        id: link.id,
        party_id: link.party_id,
        contact_id: link.contact_id,
        relationship_type: link.relationship_type,
        is_primary: link.is_primary,
        contact_display_name: link.crm_contacts?.display_name ?? null,
        contact_email: link.crm_contacts?.email ?? null,
        contact_phone: link.crm_contacts?.phone ?? null,
      };
    });

    return {
      success: true,
      data: {
        ...mapListRow(row),
        vat_id: row.vat_id,
        regon: row.regon,
        krs: row.krs,
        website: row.website,
        logo_storage_path: row.logo_storage_path,
        notes: row.notes,
        contacts,
        addresses: (addressesResult.data ?? []) as unknown as CrmPartyAddress[],
      },
    };
  },

  async searchSuppliers(
    supabase: SupabaseClient,
    orgId: string,
    search: string | null | undefined,
    limit = 20
  ): Promise<ServiceResult<CrmSupplierOption[]>> {
    return CrmPartiesService.searchContractors(supabase, orgId, {
      role: "supplier",
      query: search,
      limit,
    });
  },

  async searchContractors(
    supabase: SupabaseClient,
    orgId: string,
    input: CrmContractorSearchInput
  ): Promise<ServiceResult<CrmSupplierOption[]>> {
    const limit = input.limit ?? 20;
    let query = supabase
      .from("crm_parties")
      .select(
        "id, counterparty_number, display_name, legal_name, tax_id, email, phone, website, logo_storage_path, crm_party_roles!inner(role)"
      )
      .eq("organization_id", orgId)
      .eq("status", "active")
      .is("deleted_at", null)
      .order("counterparty_number", { ascending: true })
      .limit(Math.min(Math.max(limit, 1), 50));

    if (input.role) {
      query = query.eq("crm_party_roles.role", input.role);
    }

    if (input.number) {
      query = query.eq("counterparty_number", input.number);
    }

    const name = input.name?.trim();
    if (name) {
      const pattern = quotedContains(name);
      query = query.or(`display_name.ilike.${pattern},legal_name.ilike.${pattern}`);
    }

    const taxId = input.taxId?.trim();
    if (taxId) {
      query = query.ilike("tax_id", `%${escapeLike(taxId)}%`);
    }

    const email = input.email?.trim();
    if (email) {
      query = query.ilike("email", `%${escapeLike(email)}%`);
    }

    const phone = input.phone?.trim();
    if (phone) {
      query = query.ilike("phone", `%${escapeLike(phone)}%`);
    }

    const trimmed = input.query?.trim();
    if (trimmed) {
      const numeric = Number(trimmed);
      const clauses = [`search_text.ilike.${quotedContains(trimmed)}`];
      if (Number.isInteger(numeric) && numeric > 0) {
        clauses.push(`counterparty_number.eq.${numeric}`);
      }
      query = query.or(clauses.join(","));
    }

    const { data, error } = await query;
    if (error) return { success: false, error: error.message };

    return {
      success: true,
      data: ((data ?? []) as unknown as CrmSupplierOption[]).map((row) => ({
        id: row.id,
        counterparty_number: row.counterparty_number,
        display_name: row.display_name,
        legal_name: row.legal_name ?? null,
        tax_id: row.tax_id ?? null,
        email: row.email,
        phone: row.phone,
        website: row.website ?? null,
        logo_storage_path: row.logo_storage_path ?? null,
        roles: rolesFromRow(row as unknown as { crm_party_roles?: RoleRow[] | RoleRow | null }),
      })),
    };
  },

  async lookupByCounterpartyNumber(
    supabase: SupabaseClient,
    orgId: string,
    counterpartyNumber: number
  ): Promise<ServiceResult<CrmCounterpartyLookup>> {
    // One round trip: the party and its preferred address (default, then
    // registered, then billing, then any).
    const { data, error } = await supabase.rpc("crm_lookup_party_by_number", {
      p_org: orgId,
      p_number: counterpartyNumber,
    });

    if (error) return { success: false, error: error.message };
    if (!data) return { success: false, error: "Counterparty not found" };

    const row = data as CrmCounterpartyLookup;
    return {
      success: true,
      data: {
        id: row.id,
        counterparty_number: row.counterparty_number,
        display_name: row.display_name,
        legal_name: row.legal_name ?? null,
        tax_id: row.tax_id ?? null,
        email: row.email ?? null,
        phone: row.phone ?? null,
        status: row.status,
        address: row.address ?? null,
      },
    };
  },

  async create(
    supabase: SupabaseClient,
    orgId: string,
    _userId: string,
    input: CreateCrmPartyInput
  ): Promise<ServiceResult<CrmPartyDetail>> {
    // The number, the party and its roles in one transaction: a failure
    // leaves neither a party without roles nor a reserved number.
    const { data, error } = await supabase.rpc("crm_create_party", {
      p_org: orgId,
      p_party: {
        party_kind: input.party_kind,
        display_name: input.display_name,
        legal_name: input.legal_name ?? null,
        tax_id: input.tax_id ?? null,
        vat_id: input.vat_id ?? null,
        regon: input.regon ?? null,
        krs: input.krs ?? null,
        email: input.email ?? null,
        phone: input.phone ?? null,
        website: input.website ?? null,
        logo_storage_path: input.logo_storage_path ?? null,
        status: input.status,
        notes: input.notes ?? null,
      },
      p_roles: Array.from(new Set(input.roles)),
    });

    if (error) return { success: false, error: error.message };
    return CrmPartiesService.getDetail(supabase, orgId, data as string);
  },

  async update(
    supabase: SupabaseClient,
    orgId: string,
    userId: string,
    input: UpdateCrmPartyInput
  ): Promise<ServiceResult<CrmPartyDetail>> {
    const { roles, id, ...patch } = input;

    // Roles first and in one transaction: a refused change (no role left, or
    // dropping "supplier" from a party that still supplies products) leaves
    // the party as it was.
    if (roles) {
      const { error: rolesError } = await supabase.rpc("crm_set_party_roles", {
        p_org: orgId,
        p_party: id,
        p_roles: Array.from(new Set(roles)),
      });
      if (rolesError) return { success: false, error: rolesError.message };
    }

    const { error } = await supabase
      .from("crm_parties")
      .update({ ...patch, updated_by: userId })
      .eq("id", id)
      .eq("organization_id", orgId)
      .is("deleted_at", null);

    if (error) return { success: false, error: error.message };

    return CrmPartiesService.getDetail(supabase, orgId, id);
  },

  async softDelete(
    supabase: SupabaseClient,
    orgId: string,
    userId: string,
    partyId: string
  ): Promise<ServiceResult<void>> {
    const { error } = await supabase
      .from("crm_parties")
      .update({ deleted_at: new Date().toISOString(), updated_by: userId, status: "archived" })
      .eq("id", partyId)
      .eq("organization_id", orgId)
      .is("deleted_at", null);

    if (error) return { success: false, error: error.message };
    return { success: true, data: undefined };
  },

  async linkContact(
    supabase: SupabaseClient,
    orgId: string,
    input: LinkCrmPartyContactInput
  ): Promise<ServiceResult<CrmPartyDetail>> {
    // Re-linking an unlinked person works, linking the same person twice
    // updates the link, and a new primary person replaces the previous one.
    const { error } = await supabase.rpc("crm_link_party_contact", {
      p_org: orgId,
      p_party: input.party_id,
      p_contact: input.contact_id,
      p_relationship: input.relationship_type,
      p_is_primary: input.is_primary,
      p_notes: input.notes ?? null,
    });

    if (error) return { success: false, error: error.message };
    return CrmPartiesService.getDetail(supabase, orgId, input.party_id);
  },

  async unlinkContact(
    supabase: SupabaseClient,
    orgId: string,
    input: UnlinkCrmPartyContactInput
  ): Promise<ServiceResult<CrmPartyDetail>> {
    const { error } = await supabase
      .from("crm_party_contacts")
      .update({ deleted_at: new Date().toISOString() })
      .eq("organization_id", orgId)
      .eq("party_id", input.party_id)
      .eq("id", input.link_id)
      .is("deleted_at", null);

    if (error) return { success: false, error: error.message };
    return CrmPartiesService.getDetail(supabase, orgId, input.party_id);
  },

  async addAddress(
    supabase: SupabaseClient,
    orgId: string,
    input: CreateCrmPartyAddressInput
  ): Promise<ServiceResult<CrmPartyDetail>> {
    const { error } = await supabase.from("crm_party_addresses").insert({
      organization_id: orgId,
      party_id: input.party_id,
      address_type: input.address_type,
      is_default: input.is_default,
      country: input.country ?? null,
      city: input.city ?? null,
      postal_code: input.postal_code ?? null,
      street: input.street ?? null,
      building_number: input.building_number ?? null,
      unit_number: input.unit_number ?? null,
      region: input.region ?? null,
    });

    if (error) return { success: false, error: error.message };
    return CrmPartiesService.getDetail(supabase, orgId, input.party_id);
  },

  async deleteAddress(
    supabase: SupabaseClient,
    orgId: string,
    input: DeleteCrmPartyAddressInput
  ): Promise<ServiceResult<CrmPartyDetail>> {
    const { error } = await supabase
      .from("crm_party_addresses")
      .update({ deleted_at: new Date().toISOString() })
      .eq("organization_id", orgId)
      .eq("party_id", input.party_id)
      .eq("id", input.address_id)
      .is("deleted_at", null);

    if (error) return { success: false, error: error.message };
    return CrmPartiesService.getDetail(supabase, orgId, input.party_id);
  },
};
