import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { DataViewListParams, PaginatedResult } from "@/lib/data-view/types";
import type {
  CreateCrmPartyAddressInput,
  CreateCrmPartyBankAccountInput,
  DeleteCrmPartyBankAccountInput,
  FindCrmPartyDuplicatesInput,
  MergeCrmPartiesInput,
  UpdateCrmPartyBankAccountInput,
  CreateCrmPartyContactInput,
  CreateCrmPartyInput,
  LinkCrmPartyMemberInput,
  UpdateCrmPartyAddressInput,
  UpdateCrmPartyContactLinkInput,
  CrmPartyRole,
  LinkCrmPartyContactInput,
  UpdateCrmPartyInput,
  UnlinkCrmPartyContactInput,
  DeleteCrmPartyAddressInput,
  QuickCreateCrmPartyData,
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
  /** The list's extra columns (the card has them too). */
  country_code: string;
  tags: string[];
  vat_status: "active" | "exempt" | "not_registered" | "invalid" | null;
  vat_status_checked_at: string | null;
  account_manager_user_id: string | null;
  /** The default (else first) address's city. */
  city: string | null;
  /** The head office, when this counterparty is one of its branches. */
  parent_party_id: string | null;
  parent: CrmPartyRef | null;
}

/** A counterparty named in another one's card or row. */
export interface CrmPartyRef {
  id: string;
  counterparty_number: number;
  display_name: string;
}

/** One of a head office's branches (each a counterparty of its own). */
export interface CrmPartyBranch extends CrmPartyRef {
  status: "active" | "inactive" | "archived";
  city: string | null;
  phone: string | null;
}

export interface CrmPartyContactLink {
  id: string;
  party_id: string;
  contact_id: string;
  relationship_type: string;
  is_primary: boolean;
  notes: string | null;
  contact_display_name: string | null;
  contact_email: string | null;
  contact_phone: string | null;
  contact_mobile: string | null;
  contact_job_title: string | null;
  /** Set when the person is an employee of the organization. */
  contact_linked_user_id: string | null;
}

export interface CrmPartyBankAccount {
  id: string;
  account_number: string;
  bank_name: string | null;
  currency: string | null;
  is_default: boolean;
  whitelist_verified_at: string | null;
  notes: string | null;
}

export interface CrmPartyMergedFrom {
  id: string;
  counterparty_number: number;
  display_name: string;
}

/** A possible duplicate: the same NIP, or a very similar name. */
export interface CrmPartyDuplicate {
  id: string;
  counterparty_number: number;
  display_name: string;
  legal_name: string | null;
  tax_id: string | null;
  status: string;
  reason: "tax_id" | "name";
  similarity: number;
}

export interface CrmPartyAccountManager {
  user_id: string;
  display_name: string | null;
  email: string | null;
  avatar_url: string | null;
}

export interface CrmPartySuppliedItem {
  id: string;
  item_id: string;
  item_name: string;
  is_primary: boolean;
  supplier_sku: string | null;
  lead_time_days: number | null;
  minimum_order_quantity: number | null;
  purchase_price: number | null;
  currency_code: string | null;
}

export interface CrmPartyDocument {
  id: string;
  branch_id: string | null;
  status: string;
  document_type_code: string | null;
  document_number: string | null;
  draft_number: string | null;
  route_key: string | null;
  document_date: string | null;
  total_value: number | null;
  currency: string | null;
  created_at: string;
}

/** A repair order whose client is the counterparty. */
export interface CrmPartyRepairOrder {
  id: string;
  branch_id: string | null;
  order_number: string | null;
  zl_number: string | null;
  status: string;
  vehicle_brand: string | null;
  vin: string | null;
  client_name: string | null;
  created_at: string;
}

/** An internal order whose client is the counterparty. */
export interface CrmPartyInternalOrder {
  id: string;
  branch_id: string | null;
  order_number: string;
  external_number: string | null;
  status: string;
  repair_order_id: string | null;
  client_name: string | null;
  created_at: string;
}

export interface CrmPartyCounts {
  contacts: number;
  addresses: number;
  supplied_items: number;
  documents: number;
  repair_orders: number;
  internal_orders: number;
}

/** Where a counterparty is used: shown before it is archived. */
export interface CrmPartyUsage {
  supplied_items: number;
  documents: number;
  draft_documents: number;
  repair_orders: number;
  internal_orders: number;
  purchase_orders: number;
  default_receipt_supplier: boolean;
}

export interface CrmOrgMemberOption {
  user_id: string;
  display_name: string;
  email: string | null;
  avatar_url: string | null;
  /** The employee's contact, once one exists. */
  contact_id: string | null;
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
  account_manager_user_id: string | null;
  account_manager: CrmPartyAccountManager | null;
  country_code: string;
  default_payment_days: number | null;
  default_currency: string | null;
  tags: string[];
  vat_status: "active" | "exempt" | "not_registered" | "invalid" | null;
  vat_status_checked_at: string | null;
  /** Set on a duplicate merged into another counterparty. */
  merged_into_party_id: string | null;
  /** Duplicates merged into this counterparty. */
  merged_from: CrmPartyMergedFrom[];
  /** The organization's own branch this counterparty stands for. */
  own_branch_id: string | null;
  own_branch: { id: string; name: string } | null;
  /** This head office's branches. */
  branches: CrmPartyBranch[];
  bank_accounts: CrmPartyBankAccount[];
  contacts: CrmPartyContactLink[];
  addresses: CrmPartyAddress[];
  supplied_items: CrmPartySuppliedItem[];
  recent_documents: CrmPartyDocument[];
  recent_repair_orders: CrmPartyRepairOrder[];
  recent_internal_orders: CrmPartyInternalOrder[];
  counts: CrmPartyCounts;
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
type PartyRow = Omit<
  CrmPartyDetail,
  | "roles"
  | "contacts"
  | "addresses"
  | "account_manager"
  | "merged_from"
  | "bank_accounts"
  | "parent"
  | "branches"
  | "own_branch"
  | "tags"
  | "supplied_items"
  | "recent_documents"
  | "recent_repair_orders"
  | "recent_internal_orders"
  | "counts"
> & {
  crm_party_roles?: RoleRow[] | RoleRow | null;
  tags?: string[] | null;
  crm_party_addresses?: AddressCityRow[] | null;
};
type AddressCityRow = { city: string | null; is_default: boolean; deleted_at: string | null };

/** The default address's city, else the first live address's. */
function cityFromRow(row: { crm_party_addresses?: AddressCityRow[] | null }): string | null {
  const live = (row.crm_party_addresses ?? []).filter((item) => !item.deleted_at && item.city);
  return (live.find((item) => item.is_default) ?? live[0])?.city ?? null;
}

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

const VAT_FILTERS = ["active", "exempt", "not_registered", "invalid", "unknown"] as const;
const UUID = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;

/** A free-text filter's values (one or several), trimmed, at most 20. */
function textFilter(value: unknown): string[] {
  const values = Array.isArray(value) ? value : typeof value === "string" ? value.split(",") : [];
  return values
    .filter((item): item is string => typeof item === "string")
    .map((item) => item.trim())
    .filter((item) => item && item.length <= 60 && !/[,()"\\]/.test(item))
    .slice(0, 20);
}

function rolesFromRow(row: { crm_party_roles?: RoleRow[] | RoleRow | null }): CrmPartyRole[] {
  const roles = row.crm_party_roles;
  if (!roles) return [];
  return (Array.isArray(roles) ? roles : [roles]).map((item) => item.role);
}

type CardRow = Omit<
  CrmPartyDetail,
  "roles" | "parent_party_id" | "parent" | "own_branch_id" | "own_branch" | "branches"
> & { roles: CrmPartyRole[] | null };

const EMPTY_COUNTS: CrmPartyCounts = {
  contacts: 0,
  addresses: 0,
  supplied_items: 0,
  documents: 0,
  repair_orders: 0,
  internal_orders: 0,
};

function mapCard(row: CardRow): CrmPartyDetail {
  return {
    id: row.id,
    organization_id: row.organization_id,
    counterparty_number: row.counterparty_number,
    party_kind: row.party_kind,
    display_name: row.display_name,
    legal_name: row.legal_name ?? null,
    tax_id: row.tax_id ?? null,
    email: row.email ?? null,
    phone: row.phone ?? null,
    status: row.status,
    roles: row.roles ?? [],
    created_at: row.created_at,
    updated_at: row.updated_at,
    vat_id: row.vat_id ?? null,
    regon: row.regon ?? null,
    krs: row.krs ?? null,
    website: row.website ?? null,
    logo_storage_path: row.logo_storage_path ?? null,
    notes: row.notes ?? null,
    account_manager_user_id: row.account_manager_user_id ?? null,
    account_manager: row.account_manager ?? null,
    country_code: row.country_code ?? "PL",
    default_payment_days: row.default_payment_days ?? null,
    default_currency: row.default_currency ?? null,
    tags: row.tags ?? [],
    vat_status: row.vat_status ?? null,
    vat_status_checked_at: row.vat_status_checked_at ?? null,
    city:
      ((row.addresses ?? []).find((item) => item.is_default) ?? (row.addresses ?? [])[0])?.city ??
      null,
    merged_into_party_id: row.merged_into_party_id ?? null,
    merged_from: row.merged_from ?? [],
    bank_accounts: row.bank_accounts ?? [],
    contacts: (row.contacts ?? []).map((link) => ({
      id: link.id,
      party_id: link.party_id,
      contact_id: link.contact_id,
      relationship_type: link.relationship_type,
      is_primary: link.is_primary,
      notes: link.notes ?? null,
      contact_display_name: link.contact_display_name ?? null,
      contact_email: link.contact_email ?? null,
      contact_phone: link.contact_phone ?? null,
      contact_mobile: link.contact_mobile ?? null,
      contact_job_title: link.contact_job_title ?? null,
      contact_linked_user_id: link.contact_linked_user_id ?? null,
    })),
    addresses: row.addresses ?? [],
    supplied_items: row.supplied_items ?? [],
    recent_documents: row.recent_documents ?? [],
    recent_repair_orders: row.recent_repair_orders ?? [],
    recent_internal_orders: row.recent_internal_orders ?? [],
    counts: { ...EMPTY_COUNTS, ...(row.counts ?? {}) },
    parent_party_id: null,
    parent: null,
    own_branch_id: null,
    own_branch: null,
    branches: [],
  };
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
    country_code: row.country_code ?? "PL",
    tags: row.tags ?? [],
    vat_status: row.vat_status ?? null,
    vat_status_checked_at: row.vat_status_checked_at ?? null,
    account_manager_user_id: row.account_manager_user_id ?? null,
    city: cityFromRow(row),
    parent_party_id: row.parent_party_id ?? null,
    parent: null,
  };
}

/**
 * Head offices by id, read in one plain query (no embedding: PostgREST's
 * schema cache may not know the self-referencing key right after it lands).
 */
async function headOffices(
  supabase: SupabaseClient,
  orgId: string,
  ids: Array<string | null | undefined>
): Promise<Map<string, CrmPartyRef>> {
  const wanted = Array.from(new Set(ids.filter((id): id is string => Boolean(id))));
  if (!wanted.length) return new Map();
  const { data } = await supabase
    .from("crm_parties")
    .select("id, counterparty_number, display_name")
    .eq("organization_id", orgId)
    .in("id", wanted);
  return new Map(((data ?? []) as CrmPartyRef[]).map((row) => [row.id, row]));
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
        `id, organization_id, counterparty_number, party_kind, display_name, legal_name, tax_id, email, phone, status, created_at, updated_at, country_code, tags, vat_status, vat_status_checked_at, account_manager_user_id, parent_party_id, crm_party_roles(role), crm_party_addresses(city, is_default, deleted_at)${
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
      // A head office found by the search brings its branches along.
      const { data: heads } = await supabase
        .from("crm_parties")
        .select("id")
        .eq("organization_id", orgId)
        .is("deleted_at", null)
        .is("parent_party_id", null)
        .or(clauses.join(","))
        .limit(50);
      const headIds = (heads ?? []).map((item) => item.id as string);
      if (headIds.length) clauses.push(`parent_party_id.in.(${headIds.join(",")})`);
      query = query.or(clauses.join(","));
    }

    // "Branches of …": the head office and its branches.
    const parent = textFilter(params.filters?.parent).find((value) => UUID.test(value));
    if (parent) query = query.or(`id.eq.${parent},parent_party_id.eq.${parent}`);

    if (roles.length) query = query.in("role_match.role", roles);
    const tags = textFilter(params.filters?.tag);
    if (tags.length) query = query.overlaps("tags", tags);
    const vat = listFilter(params.filters?.vat, VAT_FILTERS);
    if (vat.length) {
      // "unknown": never checked; the rest are the registry's answers.
      const known = vat.filter((value) => value !== "unknown");
      const clauses = known.length ? [`vat_status.in.(${known.join(",")})`] : [];
      if (vat.includes("unknown")) clauses.push("vat_status.is.null");
      query = query.or(clauses.join(","));
    }
    const managers = textFilter(params.filters?.manager).filter((value) => UUID.test(value));
    if (managers.length) query = query.in("account_manager_user_id", managers);
    const countries = textFilter(params.filters?.country)
      .map((value) => value.toUpperCase())
      .filter((value) => /^[A-Z]{2}$/.test(value));
    if (countries.length) query = query.in("country_code", countries);
    // Archived counterparties show only when the status filter asks for them.
    if (statuses.length) query = query.in("status", statuses);
    else query = query.neq("status", "archived");

    const sortField = resolveSortField(params.sort?.field);
    const ascending = params.sort?.direction === "asc";
    const { data, error, count } = await query
      .order(sortField, { ascending })
      .order("id", { ascending: true })
      .range(offset, offset + pageSize - 1);

    if (error) return { success: false, error: error.message };

    const rows = ((data ?? []) as unknown as PartyRow[]).map(mapListRow);
    const heads = await headOffices(
      supabase,
      orgId,
      rows.map((row) => row.parent_party_id)
    );
    for (const row of rows)
      row.parent = row.parent_party_id ? (heads.get(row.parent_party_id) ?? null) : null;

    return {
      success: true,
      data: {
        rows,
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
    // The whole card in one round trip: the party, its roles, account
    // manager, people, addresses, supplied products, latest documents and
    // counts. RLS applies as to plain queries.
    // Its head office, own branch and branches come alongside.
    const [card, links, branches] = await Promise.all([
      supabase.rpc("crm_party_card", { p_org: orgId, p_party: partyId }),
      supabase
        .from("crm_parties")
        .select("parent_party_id, own_branch_id")
        .eq("organization_id", orgId)
        .eq("id", partyId)
        .maybeSingle(),
      supabase
        .from("crm_parties")
        .select(
          "id, counterparty_number, display_name, status, phone, crm_party_addresses(city, is_default, deleted_at)"
        )
        .eq("organization_id", orgId)
        .eq("parent_party_id", partyId)
        .is("deleted_at", null)
        .order("counterparty_number")
        .limit(200),
    ]);

    if (card.error) return { success: false, error: card.error.message };
    if (!card.data) return { success: false, error: "crm_not_found" };
    const detail = mapCard(card.data as CardRow);
    const link = links.data as {
      parent_party_id: string | null;
      own_branch_id: string | null;
    } | null;
    detail.parent_party_id = link?.parent_party_id ?? null;
    detail.own_branch_id = link?.own_branch_id ?? null;
    const [heads, ownBranch] = await Promise.all([
      headOffices(supabase, orgId, [detail.parent_party_id]),
      detail.own_branch_id
        ? supabase
            .from("branches")
            .select("id, name")
            .eq("organization_id", orgId)
            .eq("id", detail.own_branch_id)
            .maybeSingle()
        : null,
    ]);
    detail.parent = detail.parent_party_id ? (heads.get(detail.parent_party_id) ?? null) : null;
    detail.own_branch = (ownBranch?.data as { id: string; name: string } | null) ?? null;
    detail.branches = (
      (branches.data ?? []) as Array<
        Omit<CrmPartyBranch, "city"> & { crm_party_addresses?: AddressCityRow[] | null }
      >
    ).map((row) => ({
      id: row.id,
      counterparty_number: row.counterparty_number,
      display_name: row.display_name,
      status: row.status,
      phone: row.phone ?? null,
      city: cityFromRow(row),
    }));
    return { success: true, data: detail };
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
        account_manager_user_id: input.account_manager_user_id ?? null,
        country_code: input.country_code ?? "PL",
        default_payment_days: input.default_payment_days ?? null,
        default_currency: input.default_currency ?? null,
        tags: input.tags ?? [],
      },
      p_roles: Array.from(new Set(input.roles)),
      // Addresses and people (existing contacts, employees, new people) are
      // saved in the same transaction as the party.
      p_addresses: input.addresses ?? [],
      p_contacts: input.contacts ?? [],
      p_bank_accounts: input.bank_accounts ?? [],
    });

    if (error) return { success: false, error: error.message };
    const id = data as string;
    // The head office and own branch go on right after (the trigger checks them).
    if (input.parent_party_id || input.own_branch_id) {
      const { error: linkError } = await supabase
        .from("crm_parties")
        .update({
          parent_party_id: input.parent_party_id ?? null,
          own_branch_id: input.own_branch_id ?? null,
        })
        .eq("id", id)
        .eq("organization_id", orgId);
      if (linkError) return { success: false, error: linkError.message };
    }
    // The registry's VAT answer, when the form fetched it, goes on as well.
    if (input.vat_status !== undefined) {
      await supabase
        .from("crm_parties")
        .update({
          vat_status: input.vat_status,
          vat_status_checked_at: input.vat_status_checked_at ?? new Date().toISOString(),
        })
        .eq("id", id)
        .eq("organization_id", orgId);
    }
    return CrmPartiesService.getDetail(supabase, orgId, id);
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

  /**
   * Archives a counterparty: it leaves the lists and pickers but keeps its
   * history, documents and number, and can be restored.
   */
  async archive(
    supabase: SupabaseClient,
    orgId: string,
    userId: string,
    partyId: string
  ): Promise<ServiceResult<CrmPartyDetail>> {
    return CrmPartiesService.setStatus(supabase, orgId, userId, partyId, "archived");
  },

  async restore(
    supabase: SupabaseClient,
    orgId: string,
    userId: string,
    partyId: string
  ): Promise<ServiceResult<CrmPartyDetail>> {
    return CrmPartiesService.setStatus(supabase, orgId, userId, partyId, "active");
  },

  async setStatus(
    supabase: SupabaseClient,
    orgId: string,
    userId: string,
    partyId: string,
    status: CrmPartyListRow["status"]
  ): Promise<ServiceResult<CrmPartyDetail>> {
    const { data, error } = await supabase
      .from("crm_parties")
      .update({ status, updated_by: userId })
      .eq("id", partyId)
      .eq("organization_id", orgId)
      .is("deleted_at", null)
      .select("id");

    if (error) return { success: false, error: error.message };
    if (!data?.length) return { success: false, error: "crm_not_found" };
    return CrmPartiesService.getDetail(supabase, orgId, partyId);
  },

  async getUsage(
    supabase: SupabaseClient,
    orgId: string,
    partyId: string
  ): Promise<ServiceResult<CrmPartyUsage>> {
    const { data, error } = await supabase.rpc("crm_party_usage", {
      p_org: orgId,
      p_party: partyId,
    });
    if (error) return { success: false, error: error.message };
    const usage = (data ?? {}) as Partial<CrmPartyUsage>;
    return {
      success: true,
      data: {
        supplied_items: usage.supplied_items ?? 0,
        documents: usage.documents ?? 0,
        draft_documents: usage.draft_documents ?? 0,
        repair_orders: usage.repair_orders ?? 0,
        internal_orders: usage.internal_orders ?? 0,
        purchase_orders: usage.purchase_orders ?? 0,
        default_receipt_supplier: usage.default_receipt_supplier ?? false,
      },
    };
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
    return CrmPartiesService.saveAddress(supabase, orgId, input.party_id, null, input);
  },

  async updateAddress(
    supabase: SupabaseClient,
    orgId: string,
    input: UpdateCrmPartyAddressInput
  ): Promise<ServiceResult<CrmPartyDetail>> {
    return CrmPartiesService.saveAddress(supabase, orgId, input.party_id, input.address_id, input);
  },

  async saveAddress(
    supabase: SupabaseClient,
    orgId: string,
    partyId: string,
    addressId: string | null,
    input: CreateCrmPartyAddressInput
  ): Promise<ServiceResult<CrmPartyDetail>> {
    // One default address per party: a new default replaces the old one in
    // the same transaction.
    const { error } = await supabase.rpc("crm_save_party_address", {
      p_org: orgId,
      p_party: partyId,
      p_address_id: addressId,
      p_address: {
        address_type: input.address_type,
        is_default: input.is_default,
        country: input.country ?? null,
        city: input.city ?? null,
        postal_code: input.postal_code ?? null,
        street: input.street ?? null,
        building_number: input.building_number ?? null,
        unit_number: input.unit_number ?? null,
        region: input.region ?? null,
      },
    });

    if (error) return { success: false, error: error.message };
    return CrmPartiesService.getDetail(supabase, orgId, partyId);
  },

  async updateContactLink(
    supabase: SupabaseClient,
    orgId: string,
    input: UpdateCrmPartyContactLinkInput
  ): Promise<ServiceResult<CrmPartyDetail>> {
    const { data, error } = await supabase.rpc("crm_update_party_contact", {
      p_org: orgId,
      p_link: input.link_id,
      p_relationship: input.relationship_type ?? null,
      p_is_primary: input.is_primary ?? null,
      p_notes: input.notes ?? null,
    });

    if (error) return { success: false, error: error.message };
    return CrmPartiesService.getDetail(supabase, orgId, (data as string) ?? input.party_id);
  },

  /** A new person, saved and linked to the counterparty in one transaction. */
  async createContact(
    supabase: SupabaseClient,
    orgId: string,
    input: CreateCrmPartyContactInput
  ): Promise<ServiceResult<{ party: CrmPartyDetail; contactId: string }>> {
    const { data, error } = await supabase.rpc("crm_create_party_contact", {
      p_org: orgId,
      p_party: input.party_id,
      p_contact: input.contact,
      p_relationship: input.relationship_type,
      p_is_primary: input.is_primary,
    });

    if (error) return { success: false, error: error.message };
    const party = await CrmPartiesService.getDetail(supabase, orgId, input.party_id);
    if (party.success === false) return party;
    return { success: true, data: { party: party.data, contactId: data as string } };
  },

  /**
   * An employee as a person of the counterparty. Their contact is created
   * from their account on the first link and reused afterwards.
   */
  async linkMember(
    supabase: SupabaseClient,
    orgId: string,
    input: LinkCrmPartyMemberInput
  ): Promise<ServiceResult<{ party: CrmPartyDetail; contactId: string }>> {
    const { data, error } = await supabase.rpc("crm_link_member_to_party", {
      p_org: orgId,
      p_party: input.party_id,
      p_user: input.user_id,
      p_relationship: input.relationship_type,
      p_is_primary: input.is_primary,
    });

    if (error) return { success: false, error: error.message };
    const party = await CrmPartiesService.getDetail(supabase, orgId, input.party_id);
    if (party.success === false) return party;
    return { success: true, data: { party: party.data, contactId: data as string } };
  },

  /** Employees to pick (a person of a counterparty, the account manager). */
  async searchOrgMembers(
    supabase: SupabaseClient,
    orgId: string,
    query: string | null | undefined,
    limit = 20
  ): Promise<ServiceResult<CrmOrgMemberOption[]>> {
    const { data, error } = await supabase.rpc("crm_search_org_members", {
      p_org: orgId,
      p_query: query?.trim() || null,
      p_limit: limit,
    });

    if (error) return { success: false, error: error.message };
    return {
      success: true,
      data: ((data ?? []) as CrmOrgMemberOption[]).map((row) => ({
        user_id: row.user_id,
        display_name: row.display_name,
        email: row.email ?? null,
        avatar_url: row.avatar_url ?? null,
        contact_id: row.contact_id ?? null,
      })),
    };
  },

  async saveBankAccount(
    supabase: SupabaseClient,
    orgId: string,
    input: CreateCrmPartyBankAccountInput | UpdateCrmPartyBankAccountInput
  ): Promise<ServiceResult<CrmPartyDetail>> {
    // One default account per party, in the same transaction.
    const { error } = await supabase.rpc("crm_save_party_bank_account", {
      p_org: orgId,
      p_party: input.party_id,
      p_id: "bank_account_id" in input ? input.bank_account_id : null,
      p_account: {
        account_number: input.account_number,
        bank_name: input.bank_name ?? null,
        currency: input.currency ?? null,
        is_default: input.is_default,
        notes: input.notes ?? null,
        whitelist_verified_at: input.whitelist_verified_at ?? null,
      },
    });

    if (error) return { success: false, error: error.message };
    return CrmPartiesService.getDetail(supabase, orgId, input.party_id);
  },

  async deleteBankAccount(
    supabase: SupabaseClient,
    orgId: string,
    input: DeleteCrmPartyBankAccountInput
  ): Promise<ServiceResult<CrmPartyDetail>> {
    const { error } = await supabase
      .from("crm_party_bank_accounts")
      .update({ deleted_at: new Date().toISOString() })
      .eq("organization_id", orgId)
      .eq("party_id", input.party_id)
      .eq("id", input.bank_account_id)
      .is("deleted_at", null);

    if (error) return { success: false, error: error.message };
    return CrmPartiesService.getDetail(supabase, orgId, input.party_id);
  },

  /** Counterparties with the same NIP or a very similar name (not merged ones). */
  async findDuplicates(
    supabase: SupabaseClient,
    orgId: string,
    input: FindCrmPartyDuplicatesInput
  ): Promise<ServiceResult<CrmPartyDuplicate[]>> {
    const { data, error } = await supabase.rpc("crm_find_party_duplicates", {
      p_org: orgId,
      p_tax_id: input.tax_id ?? null,
      p_name: input.name ?? null,
      p_exclude: input.exclude_id ?? null,
    });

    if (error) return { success: false, error: error.message };
    return { success: true, data: (data ?? []) as CrmPartyDuplicate[] };
  },

  /**
   * Merges a duplicate into the target: roles, people, addresses, bank
   * accounts and supplied products move over; the duplicate is archived and
   * its documents show on the target's card.
   */
  async merge(
    supabase: SupabaseClient,
    orgId: string,
    input: MergeCrmPartiesInput
  ): Promise<ServiceResult<CrmPartyDetail>> {
    const { error } = await supabase.rpc("crm_merge_parties", {
      p_org: orgId,
      p_target: input.target_id,
      p_source: input.source_id,
    });

    if (error) return { success: false, error: error.message };
    return CrmPartiesService.getDetail(supabase, orgId, input.target_id);
  },

  /**
   * A counterparty added from a warehouse document: create-only, so a
   * counterparty with the same NIP is returned as it is (`created: false`).
   */
  async quickCreate(
    supabase: SupabaseClient,
    orgId: string,
    input: QuickCreateCrmPartyData
  ): Promise<ServiceResult<{ party_id: string; created: boolean; display_name: string }>> {
    const { role, address, ...party } = input;
    const { data, error } = await supabase.rpc("crm_quick_create_party", {
      p_org: orgId,
      p_party: party,
      p_address: address ?? null,
      p_role: role,
    });

    if (error) return { success: false, error: error.message };
    const result = (data ?? {}) as { party_id?: string; created?: boolean };
    if (!result.party_id) return { success: false, error: "crm_not_found" };
    return {
      success: true,
      data: {
        party_id: result.party_id,
        created: result.created === true,
        display_name: input.display_name,
      },
    };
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
