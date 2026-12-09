/**
 * @vitest-environment node
 */

import { describe, expect, it, vi } from "vitest";
import { CrmPartiesService } from "../crm-parties.service";

const ORG_ID = "11111111-1111-4111-8111-111111111111";
const USER_ID = "22222222-2222-4222-8222-222222222222";
const PARTY_ID = "33333333-3333-4333-8333-333333333333";
const CONTACT_LINK_ID = "44444444-4444-4444-8444-444444444444";
const ADDRESS_ID = "55555555-5555-4555-8555-555555555555";
const CONTACT_ID = "66666666-6666-4666-8666-666666666666";
const MEMBER_ID = "77777777-7777-4777-8777-777777777777";

type Operation = {
  table: string;
  action: string;
  payload?: unknown;
  args?: unknown[];
};

function createPartyRow() {
  return {
    id: PARTY_ID,
    organization_id: ORG_ID,
    counterparty_number: 81,
    party_kind: "organization",
    display_name: "Ambra Supplier",
    legal_name: "Ambra Supplier sp. z o.o.",
    tax_id: "1234567890",
    vat_id: null,
    regon: null,
    krs: null,
    email: "supplier@example.com",
    phone: null,
    website: null,
    logo_storage_path: null,
    status: "active",
    notes: null,
    created_at: "2026-07-11T10:00:00.000Z",
    updated_at: "2026-07-11T10:00:00.000Z",
    crm_party_roles: [{ role: "supplier" }],
  };
}

function createCardRow() {
  const party: Partial<ReturnType<typeof createPartyRow>> = createPartyRow();
  delete party.crm_party_roles;
  return {
    ...party,
    roles: ["supplier"],
    account_manager_user_id: null,
    account_manager: null,
    contacts: [
      {
        id: CONTACT_LINK_ID,
        party_id: PARTY_ID,
        contact_id: CONTACT_ID,
        relationship_type: "sales",
        is_primary: true,
        notes: null,
        contact_display_name: "Jan Kowalski",
        contact_email: "jan@example.com",
        contact_phone: null,
        contact_mobile: null,
        contact_job_title: "Handlowiec",
        contact_linked_user_id: null,
      },
    ],
    addresses: [],
    supplied_items: [],
    recent_documents: [],
    counts: { contacts: 1, addresses: 0, supplied_items: 0, documents: 0 },
  };
}

function createChain(table: string, operations: Operation[]) {
  const chain = {
    data: null as unknown,
    error: null as { message: string } | null,
    count: 0 as number | null,
    currentAction: "",
    select(...args: unknown[]) {
      operations.push({ table, action: "select", args });
      if (chain.currentAction === "update") chain.data = [{ id: PARTY_ID }];
      return chain;
    },
    neq(...args: unknown[]) {
      operations.push({ table, action: "neq", args });
      return chain;
    },
    insert(payload: unknown) {
      chain.currentAction = "insert";
      operations.push({ table, action: "insert", payload });
      return chain;
    },
    update(payload: unknown) {
      chain.currentAction = "update";
      operations.push({ table, action: "update", payload });
      return chain;
    },
    delete() {
      chain.currentAction = "delete";
      operations.push({ table, action: "delete" });
      return chain;
    },
    eq(...args: unknown[]) {
      operations.push({ table, action: "eq", args });
      return chain;
    },
    is(...args: unknown[]) {
      operations.push({ table, action: "is", args });
      return chain;
    },
    or(...args: unknown[]) {
      operations.push({ table, action: "or", args });
      return chain;
    },
    in(...args: unknown[]) {
      operations.push({ table, action: "in", args });
      return chain;
    },
    order(...args: unknown[]) {
      operations.push({ table, action: "order", args });
      return chain;
    },
    range(...args: unknown[]) {
      operations.push({ table, action: "range", args });
      chain.data = [createPartyRow()];
      chain.count = 1;
      return chain;
    },
    limit(...args: unknown[]) {
      operations.push({ table, action: "limit", args });
      chain.data = [
        {
          id: PARTY_ID,
          counterparty_number: 81,
          display_name: "Ambra Supplier",
          email: "supplier@example.com",
          phone: null,
          crm_party_roles: [{ role: "supplier" }],
        },
      ];
      return chain;
    },
    single() {
      operations.push({ table, action: "single" });
      if (table === "crm_parties" && chain.currentAction === "insert") {
        chain.data = { id: PARTY_ID };
      } else if (table === "crm_parties") {
        chain.data = createPartyRow();
      }
      return chain;
    },
    maybeSingle() {
      operations.push({ table, action: "maybeSingle" });
      if (table === "crm_parties") {
        chain.data = { id: PARTY_ID };
      }
      return chain;
    },
  };
  return chain;
}

function createSupabaseMock() {
  const operations: Operation[] = [];
  return {
    operations,
    client: {
      rpc: vi.fn(
        async (name: string): Promise<{ data: unknown; error: { message: string } | null }> =>
          name === "crm_party_card"
            ? { data: createCardRow(), error: null }
            : { data: 81, error: null }
      ),
      from: vi.fn((table: string) => {
        const chain = createChain(table, operations);
        if (table === "crm_party_contacts" || table === "crm_party_addresses") {
          chain.data = [];
        }
        return chain;
      }),
    },
  };
}

describe("CrmPartiesService", () => {
  it("scopes list queries by organization and supports kontrahent number search", async () => {
    const supabase = createSupabaseMock();

    const result = await CrmPartiesService.listForDataView(supabase.client as never, ORG_ID, {
      page: 1,
      pageSize: 20,
      search: "81",
      filters: { role: "supplier" },
      sort: { field: "counterparty_number", direction: "asc" },
    });

    expect(result.success).toBe(true);
    expect(supabase.operations).toContainEqual({
      table: "crm_parties",
      action: "eq",
      args: ["organization_id", ORG_ID],
    });
    expect(supabase.operations).toContainEqual({
      table: "crm_parties",
      action: "is",
      args: ["deleted_at", null],
    });
    expect(
      supabase.operations.some(
        (op) =>
          op.table === "crm_parties" &&
          op.action === "or" &&
          String(op.args?.[0]).includes("counterparty_number.eq.81")
      )
    ).toBe(true);
  });

  it("filters by several roles and statuses, keeps every role, and quotes the search", async () => {
    const supabase = createSupabaseMock();

    const result = await CrmPartiesService.listForDataView(supabase.client as never, ORG_ID, {
      page: 2,
      pageSize: 20,
      search: 'a,b"%',
      filters: { role: ["supplier", "client", "bogus"], status: ["active"] },
      sort: { field: "display_name", direction: "asc" },
    });

    expect(result.success).toBe(true);
    const select = supabase.operations.find(
      (op) => op.table === "crm_parties" && op.action === "select"
    );
    expect(String(select?.args?.[0])).toContain("crm_party_roles(role)");
    expect(String(select?.args?.[0])).toContain("role_match:crm_party_roles!inner(role)");
    expect(supabase.operations).toContainEqual({
      table: "crm_parties",
      action: "in",
      args: ["role_match.role", ["supplier", "client"]],
    });
    expect(supabase.operations).toContainEqual({
      table: "crm_parties",
      action: "in",
      args: ["status", ["active"]],
    });
    const or = supabase.operations.find((op) => op.table === "crm_parties" && op.action === "or");
    expect(or?.args?.[0]).toBe('search_text.ilike."%a,b\\"\\%%"');
    expect(supabase.operations).toContainEqual({
      table: "crm_parties",
      action: "range",
      args: [20, 39],
    });
  });

  it("does not join roles again without a role filter", async () => {
    const supabase = createSupabaseMock();

    await CrmPartiesService.listForDataView(supabase.client as never, ORG_ID, {
      page: 1,
      pageSize: 20,
      search: "",
      filters: {},
      sort: null,
    });

    const select = supabase.operations.find(
      (op) => op.table === "crm_parties" && op.action === "select"
    );
    expect(String(select?.args?.[0])).not.toContain("!inner");
    expect(supabase.operations.some((op) => op.action === "in")).toBe(false);
  });

  it("creates the party, its number and its roles in one database transaction", async () => {
    const supabase = createSupabaseMock();
    supabase.client.rpc.mockResolvedValueOnce({ data: PARTY_ID, error: null });

    const result = await CrmPartiesService.create(supabase.client as never, ORG_ID, USER_ID, {
      party_kind: "organization",
      display_name: "Ambra Supplier",
      status: "active",
      roles: ["supplier", "supplier", "client"],
    });

    expect(result.success).toBe(true);
    expect(supabase.client.rpc).toHaveBeenCalledWith(
      "crm_create_party",
      expect.objectContaining({
        p_org: ORG_ID,
        p_party: expect.objectContaining({ display_name: "Ambra Supplier", status: "active" }),
        p_roles: ["supplier", "client"],
      })
    );
    expect(
      supabase.operations.some(
        (op) =>
          (op.table === "crm_parties" || op.table === "crm_party_roles") && op.action === "insert"
      )
    ).toBe(false);
  });

  it("returns the database refusal when roles cannot be set and leaves the party untouched", async () => {
    const supabase = createSupabaseMock();
    supabase.client.rpc.mockResolvedValueOnce({
      data: null,
      error: { message: "crm_supplier_in_use" },
    });

    const result = await CrmPartiesService.update(supabase.client as never, ORG_ID, USER_ID, {
      id: PARTY_ID,
      display_name: "Renamed",
      roles: ["client"],
    });

    expect(result).toEqual({ success: false, error: "crm_supplier_in_use" });
    expect(supabase.client.rpc).toHaveBeenCalledWith("crm_set_party_roles", {
      p_org: ORG_ID,
      p_party: PARTY_ID,
      p_roles: ["client"],
    });
    expect(
      supabase.operations.some((op) => op.table === "crm_parties" && op.action === "update")
    ).toBe(false);
    expect(
      supabase.operations.some((op) => op.table === "crm_party_roles" && op.action === "delete")
    ).toBe(false);
  });

  it("links a contact through the database function that handles re-linking and primary", async () => {
    const supabase = createSupabaseMock();
    supabase.client.rpc.mockResolvedValueOnce({ data: CONTACT_LINK_ID, error: null });

    const result = await CrmPartiesService.linkContact(supabase.client as never, ORG_ID, {
      party_id: PARTY_ID,
      contact_id: CONTACT_LINK_ID,
      relationship_type: "primary",
      is_primary: true,
    });

    expect(result.success).toBe(true);
    expect(supabase.client.rpc).toHaveBeenCalledWith("crm_link_party_contact", {
      p_org: ORG_ID,
      p_party: PARTY_ID,
      p_contact: CONTACT_LINK_ID,
      p_relationship: "primary",
      p_is_primary: true,
      p_notes: null,
    });
    expect(
      supabase.operations.some((op) => op.table === "crm_party_contacts" && op.action === "insert")
    ).toBe(false);
  });

  it("archives a party by status so it can be restored, never by deleting it", async () => {
    const supabase = createSupabaseMock();

    const result = await CrmPartiesService.archive(
      supabase.client as never,
      ORG_ID,
      USER_ID,
      PARTY_ID
    );

    expect(result.success).toBe(true);
    expect(
      supabase.operations.some((op) => op.table === "crm_parties" && op.action === "delete")
    ).toBe(false);
    const update = supabase.operations.find(
      (op) => op.table === "crm_parties" && op.action === "update"
    );
    expect(update?.payload).toEqual({ updated_by: USER_ID, status: "archived" });
    expect(update?.payload).not.toHaveProperty("deleted_at");
  });

  it("restores an archived party to active", async () => {
    const supabase = createSupabaseMock();

    const result = await CrmPartiesService.restore(
      supabase.client as never,
      ORG_ID,
      USER_ID,
      PARTY_ID
    );

    expect(result.success).toBe(true);
    const update = supabase.operations.find(
      (op) => op.table === "crm_parties" && op.action === "update"
    );
    expect(update?.payload).toEqual({ updated_by: USER_ID, status: "active" });
  });

  it("hides archived parties from the list unless the status filter asks for them", async () => {
    const plain = createSupabaseMock();
    await CrmPartiesService.listForDataView(plain.client as never, ORG_ID, {
      page: 1,
      pageSize: 20,
      search: "",
      filters: {},
      sort: null,
    });
    expect(plain.operations).toContainEqual({
      table: "crm_parties",
      action: "neq",
      args: ["status", "archived"],
    });

    const archived = createSupabaseMock();
    await CrmPartiesService.listForDataView(archived.client as never, ORG_ID, {
      page: 1,
      pageSize: 20,
      search: "",
      filters: { status: ["archived"] },
      sort: null,
    });
    expect(archived.operations.some((op) => op.action === "neq")).toBe(false);
    expect(archived.operations).toContainEqual({
      table: "crm_parties",
      action: "in",
      args: ["status", ["archived"]],
    });
  });

  it("narrows the list to a head office and its branches", async () => {
    const supabase = createSupabaseMock();
    await CrmPartiesService.listForDataView(supabase.client as never, ORG_ID, {
      page: 1,
      pageSize: 20,
      search: "",
      filters: { parent: PARTY_ID },
      sort: null,
    });
    expect(supabase.operations).toContainEqual({
      table: "crm_parties",
      action: "or",
      args: [`id.eq.${PARTY_ID},parent_party_id.eq.${PARTY_ID}`],
    });
  });

  it("reads the party card in one call, with its head office and branches alongside", async () => {
    const supabase = createSupabaseMock();

    const result = await CrmPartiesService.getDetail(supabase.client as never, ORG_ID, PARTY_ID);

    expect(supabase.client.rpc).toHaveBeenCalledTimes(1);
    expect(supabase.client.rpc).toHaveBeenCalledWith("crm_party_card", {
      p_org: ORG_ID,
      p_party: PARTY_ID,
    });
    // Only the head office / own branch and the branches list, read in parallel.
    expect(supabase.client.from).toHaveBeenCalledTimes(2);
    expect(supabase.client.from).toHaveBeenCalledWith("crm_parties");
    expect(result.success && result.data.roles).toEqual(["supplier"]);
    expect(result.success && result.data.contacts[0]).toEqual(
      expect.objectContaining({ contact_job_title: "Handlowiec", is_primary: true })
    );
    expect(result.success && result.data.counts.contacts).toBe(1);
  });

  it("reports a missing party card as not found", async () => {
    const supabase = createSupabaseMock();
    supabase.client.rpc.mockResolvedValueOnce({ data: null, error: null });

    const result = await CrmPartiesService.getDetail(supabase.client as never, ORG_ID, PARTY_ID);

    expect(result).toEqual({ success: false, error: "crm_not_found" });
  });

  it("creates the party with its addresses and people in the same call", async () => {
    const supabase = createSupabaseMock();
    supabase.client.rpc.mockResolvedValueOnce({ data: PARTY_ID, error: null });

    await CrmPartiesService.create(supabase.client as never, ORG_ID, USER_ID, {
      party_kind: "organization",
      display_name: "Ambra Supplier",
      status: "active",
      roles: ["supplier"],
      account_manager_user_id: MEMBER_ID,
      addresses: [{ address_type: "registered", is_default: true, city: "Kraków" }],
      contacts: [
        { contact_id: CONTACT_ID, relationship_type: "sales", is_primary: true },
        { user_id: MEMBER_ID, relationship_type: "technical", is_primary: false },
      ],
    });

    expect(supabase.client.rpc).toHaveBeenCalledWith(
      "crm_create_party",
      expect.objectContaining({
        p_party: expect.objectContaining({ account_manager_user_id: MEMBER_ID }),
        p_addresses: [expect.objectContaining({ city: "Kraków", is_default: true })],
        p_contacts: [
          expect.objectContaining({ contact_id: CONTACT_ID }),
          expect.objectContaining({ user_id: MEMBER_ID }),
        ],
      })
    );
  });

  it("saves a new and a changed address through one database function", async () => {
    const supabase = createSupabaseMock();

    await CrmPartiesService.addAddress(supabase.client as never, ORG_ID, {
      party_id: PARTY_ID,
      address_type: "billing",
      is_default: true,
      city: "Gdańsk",
    });
    await CrmPartiesService.updateAddress(supabase.client as never, ORG_ID, {
      party_id: PARTY_ID,
      address_id: ADDRESS_ID,
      address_type: "shipping",
      is_default: false,
      city: "Gdynia",
    });

    expect(supabase.client.rpc).toHaveBeenCalledWith(
      "crm_save_party_address",
      expect.objectContaining({
        p_address_id: null,
        p_address: expect.objectContaining({ city: "Gdańsk", is_default: true }),
      })
    );
    expect(supabase.client.rpc).toHaveBeenCalledWith(
      "crm_save_party_address",
      expect.objectContaining({
        p_address_id: ADDRESS_ID,
        p_address: expect.objectContaining({ city: "Gdynia", address_type: "shipping" }),
      })
    );
    expect(
      supabase.operations.some((op) => op.table === "crm_party_addresses" && op.action === "insert")
    ).toBe(false);
  });

  it("changes a person's role and primary flag on the party", async () => {
    const supabase = createSupabaseMock();
    supabase.client.rpc.mockResolvedValueOnce({ data: PARTY_ID, error: null });

    const result = await CrmPartiesService.updateContactLink(supabase.client as never, ORG_ID, {
      party_id: PARTY_ID,
      link_id: CONTACT_LINK_ID,
      relationship_type: "billing",
      is_primary: true,
    });

    expect(result.success).toBe(true);
    expect(supabase.client.rpc).toHaveBeenCalledWith("crm_update_party_contact", {
      p_org: ORG_ID,
      p_link: CONTACT_LINK_ID,
      p_relationship: "billing",
      p_is_primary: true,
      p_notes: null,
    });
  });

  it("adds a new person and links them in one call", async () => {
    const supabase = createSupabaseMock();
    supabase.client.rpc.mockResolvedValueOnce({ data: CONTACT_ID, error: null });

    const result = await CrmPartiesService.createContact(supabase.client as never, ORG_ID, {
      party_id: PARTY_ID,
      contact: { first_name: "Jan", last_name: "Kowalski", email: "jan@example.com" },
      relationship_type: "sales",
      is_primary: true,
    });

    expect(result.success && result.data.contactId).toBe(CONTACT_ID);
    expect(supabase.client.rpc).toHaveBeenCalledWith(
      "crm_create_party_contact",
      expect.objectContaining({
        p_party: PARTY_ID,
        p_contact: expect.objectContaining({ first_name: "Jan" }),
        p_relationship: "sales",
        p_is_primary: true,
      })
    );
    expect(
      supabase.operations.some((op) => op.table === "crm_contacts" && op.action === "insert")
    ).toBe(false);
  });

  it("links an employee through the function that creates their contact once", async () => {
    const supabase = createSupabaseMock();
    supabase.client.rpc.mockResolvedValueOnce({ data: CONTACT_ID, error: null });

    const result = await CrmPartiesService.linkMember(supabase.client as never, ORG_ID, {
      party_id: PARTY_ID,
      user_id: MEMBER_ID,
      relationship_type: "technical",
      is_primary: false,
    });

    expect(result.success && result.data.contactId).toBe(CONTACT_ID);
    expect(supabase.client.rpc).toHaveBeenCalledWith("crm_link_member_to_party", {
      p_org: ORG_ID,
      p_party: PARTY_ID,
      p_user: MEMBER_ID,
      p_relationship: "technical",
      p_is_primary: false,
    });
  });

  it("searches employees and reports usage through database functions", async () => {
    const supabase = createSupabaseMock();
    supabase.client.rpc
      .mockResolvedValueOnce({
        data: [
          {
            user_id: MEMBER_ID,
            display_name: "Anna Nowak",
            email: "anna@example.com",
            avatar_url: null,
            contact_id: null,
          },
        ],
        error: null,
      })
      .mockResolvedValueOnce({
        data: {
          supplied_items: 14,
          documents: 3,
          draft_documents: 1,
          repair_orders: 2,
          default_receipt_supplier: true,
        },
        error: null,
      });

    const members = await CrmPartiesService.searchOrgMembers(
      supabase.client as never,
      ORG_ID,
      "  ann ",
      10
    );
    const usage = await CrmPartiesService.getUsage(supabase.client as never, ORG_ID, PARTY_ID);

    expect(supabase.client.rpc).toHaveBeenCalledWith("crm_search_org_members", {
      p_org: ORG_ID,
      p_query: "ann",
      p_limit: 10,
    });
    expect(members.success && members.data[0].display_name).toBe("Anna Nowak");
    expect(usage).toEqual({
      success: true,
      data: {
        supplied_items: 14,
        documents: 3,
        draft_documents: 1,
        repair_orders: 2,
        internal_orders: 0,
        purchase_orders: 0,
        default_receipt_supplier: true,
      },
    });
  });

  it("finds duplicates, merges and saves bank accounts through database functions", async () => {
    const supabase = createSupabaseMock();
    supabase.client.rpc.mockResolvedValueOnce({
      data: [{ id: PARTY_ID, reason: "tax_id", similarity: 0.9 }],
      error: null,
    });

    const duplicates = await CrmPartiesService.findDuplicates(supabase.client as never, ORG_ID, {
      tax_id: "PL 526-104-08-28",
      name: "Hurtownia",
    });
    await CrmPartiesService.merge(supabase.client as never, ORG_ID, {
      target_id: PARTY_ID,
      source_id: CONTACT_ID,
    });
    await CrmPartiesService.saveBankAccount(supabase.client as never, ORG_ID, {
      party_id: PARTY_ID,
      account_number: "61109010140000071219812874",
      is_default: true,
    });

    expect(duplicates.success && duplicates.data[0].reason).toBe("tax_id");
    expect(supabase.client.rpc).toHaveBeenCalledWith("crm_find_party_duplicates", {
      p_org: ORG_ID,
      p_tax_id: "PL 526-104-08-28",
      p_name: "Hurtownia",
      p_exclude: null,
    });
    expect(supabase.client.rpc).toHaveBeenCalledWith("crm_merge_parties", {
      p_org: ORG_ID,
      p_target: PARTY_ID,
      p_source: CONTACT_ID,
    });
    expect(supabase.client.rpc).toHaveBeenCalledWith(
      "crm_save_party_bank_account",
      expect.objectContaining({
        p_id: null,
        p_account: expect.objectContaining({
          account_number: "61109010140000071219812874",
          is_default: true,
        }),
      })
    );
  });

  it("unlinks party contacts through a scoped soft delete", async () => {
    const supabase = createSupabaseMock();

    const result = await CrmPartiesService.unlinkContact(supabase.client as never, ORG_ID, {
      party_id: PARTY_ID,
      link_id: CONTACT_LINK_ID,
    });

    expect(result.success).toBe(true);
    expect(
      supabase.operations.some((op) => op.table === "crm_party_contacts" && op.action === "delete")
    ).toBe(false);
    const update = supabase.operations.find(
      (op) => op.table === "crm_party_contacts" && op.action === "update"
    );
    expect(update?.payload).toEqual({ deleted_at: expect.any(String) });
    expect(supabase.operations).toContainEqual({
      table: "crm_party_contacts",
      action: "eq",
      args: ["organization_id", ORG_ID],
    });
    expect(supabase.operations).toContainEqual({
      table: "crm_party_contacts",
      action: "eq",
      args: ["party_id", PARTY_ID],
    });
    expect(supabase.operations).toContainEqual({
      table: "crm_party_contacts",
      action: "eq",
      args: ["id", CONTACT_LINK_ID],
    });
    expect(supabase.operations).toContainEqual({
      table: "crm_party_contacts",
      action: "is",
      args: ["deleted_at", null],
    });
  });

  it("removes party addresses through a scoped soft delete", async () => {
    const supabase = createSupabaseMock();

    const result = await CrmPartiesService.deleteAddress(supabase.client as never, ORG_ID, {
      party_id: PARTY_ID,
      address_id: ADDRESS_ID,
    });

    expect(result.success).toBe(true);
    expect(
      supabase.operations.some((op) => op.table === "crm_party_addresses" && op.action === "delete")
    ).toBe(false);
    const update = supabase.operations.find(
      (op) => op.table === "crm_party_addresses" && op.action === "update"
    );
    expect(update?.payload).toEqual({ deleted_at: expect.any(String) });
    expect(supabase.operations).toContainEqual({
      table: "crm_party_addresses",
      action: "eq",
      args: ["organization_id", ORG_ID],
    });
    expect(supabase.operations).toContainEqual({
      table: "crm_party_addresses",
      action: "eq",
      args: ["party_id", PARTY_ID],
    });
    expect(supabase.operations).toContainEqual({
      table: "crm_party_addresses",
      action: "eq",
      args: ["id", ADDRESS_ID],
    });
    expect(supabase.operations).toContainEqual({
      table: "crm_party_addresses",
      action: "is",
      args: ["deleted_at", null],
    });
  });

  it("searches only active CRM parties with the supplier role for warehouse supplier pickers", async () => {
    const supabase = createSupabaseMock();

    const result = await CrmPartiesService.searchSuppliers(
      supabase.client as never,
      ORG_ID,
      "81",
      10
    );

    expect(result).toEqual({
      success: true,
      data: [
        {
          id: PARTY_ID,
          counterparty_number: 81,
          display_name: "Ambra Supplier",
          legal_name: null,
          tax_id: null,
          email: "supplier@example.com",
          phone: null,
          website: null,
          logo_storage_path: null,
          roles: ["supplier"],
        },
      ],
    });
    expect(supabase.operations).toContainEqual({
      table: "crm_parties",
      action: "eq",
      args: ["organization_id", ORG_ID],
    });
    expect(supabase.operations).toContainEqual({
      table: "crm_parties",
      action: "eq",
      args: ["crm_party_roles.role", "supplier"],
    });
    expect(
      supabase.operations.some(
        (op) =>
          op.table === "crm_parties" &&
          op.action === "or" &&
          String(op.args?.[0]).includes("counterparty_number.eq.81")
      )
    ).toBe(true);
  });

  it("looks up a CRM party by plain integer counterparty number in one call", async () => {
    const supabase = createSupabaseMock();
    supabase.client.rpc.mockResolvedValueOnce({
      data: {
        id: PARTY_ID,
        counterparty_number: 81,
        display_name: "Ambra Supplier",
        legal_name: "Ambra Supplier sp. z o.o.",
        tax_id: "1234567890",
        email: "supplier@example.com",
        phone: null,
        status: "active",
        address: null,
      },
      error: null,
    });

    const result = await CrmPartiesService.lookupByCounterpartyNumber(
      supabase.client as never,
      ORG_ID,
      81
    );

    expect(result).toEqual({
      success: true,
      data: expect.objectContaining({
        id: PARTY_ID,
        counterparty_number: 81,
        display_name: "Ambra Supplier",
        legal_name: "Ambra Supplier sp. z o.o.",
        tax_id: "1234567890",
        address: null,
      }),
    });
    expect(supabase.client.rpc).toHaveBeenCalledWith("crm_lookup_party_by_number", {
      p_org: ORG_ID,
      p_number: 81,
    });
    expect(supabase.client.from).not.toHaveBeenCalled();
  });

  it("reports a missing counterparty number as not found", async () => {
    const supabase = createSupabaseMock();
    supabase.client.rpc.mockResolvedValueOnce({ data: null, error: null });

    const result = await CrmPartiesService.lookupByCounterpartyNumber(
      supabase.client as never,
      ORG_ID,
      999
    );

    expect(result).toEqual({ success: false, error: "Counterparty not found" });
  });

  it("quick-creates a counterparty through the database function", async () => {
    const supabase = createSupabaseMock();
    supabase.client.rpc.mockResolvedValueOnce({
      data: { party_id: PARTY_ID, created: false },
      error: null,
    });

    const result = await CrmPartiesService.quickCreate(supabase.client as never, ORG_ID, {
      party_kind: "organization",
      display_name: "Hurtownia",
      tax_id: "5261040828",
      role: "supplier",
      address: { street: "Prosta", city: "Warszawa" },
    });

    expect(supabase.client.rpc).toHaveBeenCalledWith("crm_quick_create_party", {
      p_org: ORG_ID,
      p_party: { party_kind: "organization", display_name: "Hurtownia", tax_id: "5261040828" },
      p_address: { street: "Prosta", city: "Warszawa" },
      p_role: "supplier",
    });
    expect(result).toEqual({
      success: true,
      data: { party_id: PARTY_ID, created: false, display_name: "Hurtownia" },
    });
  });

  it("passes the database error of a quick create on", async () => {
    const supabase = createSupabaseMock();
    supabase.client.rpc.mockResolvedValueOnce({
      data: null,
      error: { message: "crm_party_archived" },
    });

    const result = await CrmPartiesService.quickCreate(supabase.client as never, ORG_ID, {
      party_kind: "organization",
      display_name: "Hurtownia",
      role: "client",
    });

    expect(result).toEqual({ success: false, error: "crm_party_archived" });
  });
});
