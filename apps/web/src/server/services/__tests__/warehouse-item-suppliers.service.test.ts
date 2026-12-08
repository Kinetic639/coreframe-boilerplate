/**
 * @vitest-environment node
 */

import { describe, expect, it, vi } from "vitest";
import { WarehouseItemSuppliersService } from "../warehouse-item-suppliers.service";

const ORG_ID = "11111111-1111-4111-8111-111111111111";
const USER_ID = "22222222-2222-4222-8222-222222222222";
const ITEM_ID = "33333333-3333-4333-8333-333333333333";
const PARTY_ID = "44444444-4444-4444-8444-444444444444";
const SUPPLIER_LINK_ID = "55555555-5555-4555-8555-555555555555";

type Operation = {
  table: string;
  action: string;
  payload?: unknown;
  args?: unknown[];
};

function supplierRow() {
  return {
    id: SUPPLIER_LINK_ID,
    organization_id: ORG_ID,
    item_id: ITEM_ID,
    party_id: PARTY_ID,
    is_primary: true,
    supplier_sku: "SUP-1",
    lead_time_days: 3,
    minimum_order_quantity: 2,
    purchase_price: 10,
    currency_code: "PLN",
    created_at: "2026-07-11T10:00:00.000Z",
    updated_at: "2026-07-11T10:00:00.000Z",
    crm_parties: { counterparty_number: 81, display_name: "Ambra Supplier" },
  };
}

function createChain(table: string, operations: Operation[]) {
  const chain = {
    data: null as unknown,
    error: null as { message: string } | null,
    select(...args: unknown[]) {
      operations.push({ table, action: "select", args });
      chain.data = [supplierRow()];
      return chain;
    },
    insert(payload: unknown) {
      operations.push({ table, action: "insert", payload });
      return chain;
    },
    update(payload: unknown) {
      operations.push({ table, action: "update", payload });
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
    order(...args: unknown[]) {
      operations.push({ table, action: "order", args });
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
      rpc: vi.fn().mockResolvedValue({ data: null, error: null }),
      from: (table: string) => createChain(table, operations),
    },
  };
}

describe("WarehouseItemSuppliersService", () => {
  it("lists item suppliers through CRM party references", async () => {
    const supabase = createSupabaseMock();

    const result = await WarehouseItemSuppliersService.listByItem(
      supabase.client as never,
      ORG_ID,
      ITEM_ID
    );

    expect(result).toEqual({
      success: true,
      data: [
        expect.objectContaining({
          party_id: PARTY_ID,
          counterparty_number: 81,
          supplier_name: "Ambra Supplier",
          is_primary: true,
        }),
      ],
    });
    expect(supabase.operations).toContainEqual({
      table: "warehouse_item_suppliers",
      action: "eq",
      args: ["organization_id", ORG_ID],
    });
    expect(supabase.operations).toContainEqual({
      table: "warehouse_item_suppliers",
      action: "eq",
      args: ["item_id", ITEM_ID],
    });
  });

  it("adds a supplier and replaces the primary one in one database transaction", async () => {
    const supabase = createSupabaseMock();

    const result = await WarehouseItemSuppliersService.create(
      supabase.client as never,
      ORG_ID,
      USER_ID,
      {
        item_id: ITEM_ID,
        party_id: PARTY_ID,
        is_primary: true,
        supplier_sku: "SUP-1",
      }
    );

    expect(result.success).toBe(true);
    expect(supabase.client.rpc).toHaveBeenCalledWith("warehouse_add_item_supplier", {
      p_org: ORG_ID,
      p_item: ITEM_ID,
      p_party: PARTY_ID,
      p_is_primary: true,
      p_supplier_sku: "SUP-1",
      p_lead_time_days: null,
      p_minimum_order_quantity: null,
      p_purchase_price: null,
      p_currency_code: null,
    });
    expect(
      supabase.operations.some(
        (op) =>
          op.table === "warehouse_item_suppliers" &&
          (op.action === "insert" || op.action === "update")
      )
    ).toBe(false);
  });

  it("returns the database refusal when the supplier cannot be added", async () => {
    const supabase = createSupabaseMock();
    supabase.client.rpc.mockResolvedValueOnce({
      data: null,
      error: { message: "crm_party_not_supplier" },
    });

    const result = await WarehouseItemSuppliersService.create(
      supabase.client as never,
      ORG_ID,
      USER_ID,
      { item_id: ITEM_ID, party_id: PARTY_ID, is_primary: false }
    );

    expect(result).toEqual({ success: false, error: "crm_party_not_supplier" });
  });

  it("promotes an existing supplier as the only primary supplier", async () => {
    const supabase = createSupabaseMock();

    const result = await WarehouseItemSuppliersService.update(supabase.client as never, ORG_ID, {
      id: SUPPLIER_LINK_ID,
      item_id: ITEM_ID,
      is_primary: true,
    });

    expect(result.success).toBe(true);
    expect(supabase.client.rpc).toHaveBeenCalledWith("warehouse_set_item_supplier_primary", {
      p_org: ORG_ID,
      p_item: ITEM_ID,
      p_id: SUPPLIER_LINK_ID,
    });
    const updates = supabase.operations.filter(
      (op) => op.table === "warehouse_item_suppliers" && op.action === "update"
    );
    expect(updates).toHaveLength(1);
    expect(updates[0]?.payload).toEqual({ updated_at: expect.any(String) });
    expect(supabase.operations).toContainEqual({
      table: "warehouse_item_suppliers",
      action: "eq",
      args: ["id", SUPPLIER_LINK_ID],
    });
  });

  it("soft-deletes item supplier links", async () => {
    const supabase = createSupabaseMock();

    const result = await WarehouseItemSuppliersService.softDelete(
      supabase.client as never,
      ORG_ID,
      SUPPLIER_LINK_ID
    );

    expect(result.success).toBe(true);
    const update = supabase.operations.find(
      (op) => op.table === "warehouse_item_suppliers" && op.action === "update"
    );
    expect(update?.payload).toEqual(expect.objectContaining({ deleted_at: expect.any(String) }));
  });
});
