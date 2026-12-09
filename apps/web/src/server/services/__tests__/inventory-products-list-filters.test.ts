/** @vitest-environment node */
import { describe, expect, it, vi } from "vitest";
import { InventoryProductsService } from "../inventory-products.service";
import type { DataViewListParams } from "@/lib/data-view/types";
import type { SupabaseClient } from "@supabase/supabase-js";

function mockClient(matches: { product_id: string }[] = []) {
  const calls: { table: string; method: string; args: unknown[] }[] = [];
  const client = {
    from: vi.fn((table: string) => {
      const result = { data: table === "inventory_variants" ? matches : [], count: 0, error: null };
      const chain: Record<string, unknown> = {
        then: (resolve: (value: unknown) => unknown) => Promise.resolve(result).then(resolve),
      };
      for (const method of ["select", "eq", "is", "in", "ilike", "or", "order", "range", "limit"])
        chain[method] = (...args: unknown[]) => {
          calls.push({ table, method, args });
          return chain;
        };
      return chain;
    }),
  };
  return { client: client as unknown as SupabaseClient, calls };
}
const base: DataViewListParams = { search: "", sort: null, page: 1, pageSize: 20, filters: {} };
describe("product list filters", () => {
  for (const grouped of [true, false])
    it(`applies multi-selects and tenant scope when grouped=${grouped}`, async () => {
      const { client, calls } = mockClient();
      const result = await InventoryProductsService.listProducts(client, "org", {
        ...base,
        filters: {
          __group_variants: grouped,
          status: ["active", "archived"],
          product_type: ["stocked", "service"],
        },
      });
      expect(result.success).toBe(true);
      const table = grouped ? "inventory_products" : "inventory_product_list_rows_v1";
      expect(calls).toContainEqual({ table, method: "eq", args: ["organization_id", "org"] });
      expect(calls).toContainEqual({
        table,
        method: "in",
        args: ["status", ["active", "archived"]],
      });
      expect(calls).toContainEqual({
        table,
        method: "in",
        args: ["product_type", ["stocked", "service"]],
      });
    });
  it("finds a grouped product by tenant-scoped SKU or barcode", async () => {
    const id = "22222222-2222-4222-8222-222222222222";
    const { client, calls } = mockClient([{ product_id: id }]);
    await InventoryProductsService.listProducts(client, "org", { ...base, search: "SKU-100" });
    expect(calls).toContainEqual({
      table: "inventory_variants",
      method: "eq",
      args: ["organization_id", "org"],
    });
    expect(calls).toContainEqual({
      table: "inventory_variants",
      method: "or",
      args: ["sku.ilike.%SKU-100%,barcode.ilike.%SKU-100%"],
    });
    expect(calls).toContainEqual({
      table: "inventory_products",
      method: "or",
      args: [`name.ilike.%SKU-100%,id.in.(${id})`],
    });
  });
  it("matches variant SKUs in the ungrouped index", async () => {
    const { client, calls } = mockClient();
    await InventoryProductsService.listProducts(client, "org", {
      ...base,
      search: "SKU",
      filters: { __group_variants: false },
    });
    expect(calls).toContainEqual({
      table: "inventory_product_list_rows_v1",
      method: "or",
      args: ["product_name.ilike.%SKU%,variant_name.ilike.%SKU%,variant_sku.ilike.%SKU%"],
    });
  });
});

describe("product list by jednostka / magazyn (2026-12-09)", () => {
  const unit = "11111111-1111-4111-8111-111111111111";
  const warehouse = "33333333-3333-4333-8333-333333333333";

  function scopedClient() {
    const rpc = vi.fn(async (_name: string, _args: Record<string, unknown>) => ({
      data: [],
      error: null,
    }));
    const calls: { table: string; method: string; args: unknown[] }[] = [];
    const client = {
      rpc,
      from: vi.fn((table: string) => {
        const data =
          table === "unit_warehouses" ? [{ id: warehouse, unit_id: unit }] : ([] as unknown[]);
        const chain: Record<string, unknown> = {
          then: (resolve: (value: unknown) => unknown) =>
            Promise.resolve({ data, count: 0, error: null }).then(resolve),
        };
        for (const method of ["select", "eq", "is", "in", "ilike", "or", "order", "range", "limit"])
          chain[method] = (...args: unknown[]) => {
            calls.push({ table, method, args });
            return chain;
          };
        return chain;
      }),
    };
    return { client: client as unknown as SupabaseClient, rpc, calls };
  }

  it("pages by the stock of the jednostka's magazyny (v3)", async () => {
    const { client, rpc, calls } = scopedClient();
    const result = await InventoryProductsService.listProducts(
      client,
      "org",
      { ...base, filters: { warehouse_units: [unit] } },
      "branch"
    );
    expect(result.success).toBe(true);
    expect(calls).toContainEqual({
      table: "unit_warehouses",
      method: "in",
      args: ["unit_id", [unit]],
    });
    expect(calls).toContainEqual({
      table: "unit_warehouses",
      method: "eq",
      args: ["branch_id", "branch"],
    });
    expect(rpc).toHaveBeenCalledWith(
      "inventory_product_page_by_stock_v3",
      expect.objectContaining({ p_warehouse_ids: [warehouse], p_branch_id: "branch" })
    );
  });

  it("lists nothing for a magazyn outside the branch", async () => {
    const { client, rpc } = scopedClient();
    (client as unknown as { from: ReturnType<typeof vi.fn> }).from.mockImplementation(() => {
      const chain: Record<string, unknown> = {
        then: (resolve: (value: unknown) => unknown) =>
          Promise.resolve({ data: [], error: null }).then(resolve),
      };
      for (const method of ["select", "eq", "is", "in"]) chain[method] = () => chain;
      return chain;
    });
    const result = await InventoryProductsService.listProducts(
      client,
      "org",
      { ...base, filters: { warehouses: [warehouse] } },
      "branch"
    );
    expect(result).toEqual({
      success: true,
      data: { rows: [], totalCount: 0, page: 1, pageSize: 20 },
    });
    expect(rpc).not.toHaveBeenCalled();
  });
});
