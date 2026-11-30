/**
 * @vitest-environment node
 */

import { describe, expect, it, vi } from "vitest";
import { InventoryProductGroupsService } from "../inventory-product-groups.service";

function chain(result: unknown) {
  const query: Record<string, unknown> = {};
  for (const method of ["select", "eq", "is", "not", "order", "in", "update", "insert", "delete"]) {
    query[method] = vi.fn(() => query);
  }
  query.maybeSingle = vi.fn().mockResolvedValue(result);
  query.single = vi.fn().mockResolvedValue(result);
  query.then = (resolve: (value: unknown) => unknown) => Promise.resolve(result).then(resolve);
  return query;
}

describe("InventoryProductGroupsService.list", () => {
  it("returns groups with fields and product counts", async () => {
    const tables: Record<string, unknown> = {
      inventory_product_groups: chain({
        data: [
          {
            id: "main",
            parent_id: null,
            name: "Materiały lakiernicze",
            description: null,
            color: null,
            sort_order: 0,
            settings: { require_supplier: true },
          },
          {
            id: "sub",
            parent_id: "main",
            name: "z VGP",
            description: null,
            color: null,
            sort_order: 0,
            settings: null,
          },
        ],
        error: null,
      }),
      inventory_product_group_fields: chain({
        data: [{ group_id: "main", field_id: "f1", is_required: true, sort_order: 0 }],
        error: null,
      }),
      inventory_products: chain({
        data: [{ group_id: "sub" }, { group_id: "sub" }, { group_id: "main" }],
        error: null,
      }),
    };
    const supabase = { from: vi.fn((table: string) => tables[table]) };

    const result = await InventoryProductGroupsService.list(supabase as never, "org-1");

    expect(result).toEqual({
      success: true,
      data: [
        expect.objectContaining({
          id: "main",
          settings: { require_supplier: true },
          fields: [{ field_id: "f1", is_required: true, sort_order: 0 }],
          product_count: 1,
        }),
        expect.objectContaining({ id: "sub", settings: {}, fields: [], product_count: 2 }),
      ],
    });
  });

  it("returns no groups while the groups table does not exist yet", async () => {
    const missing = chain({ data: null, error: { code: "42P01", message: "missing" } });
    const supabase = { from: vi.fn(() => missing) };

    const result = await InventoryProductGroupsService.list(supabase as never, "org-1");

    expect(result).toEqual({ success: true, data: [] });
  });
});

describe("InventoryProductGroupsService.getProductGroupId", () => {
  it("returns null when the group column does not exist yet", async () => {
    const missing = chain({ data: null, error: { code: "42703", message: "no column" } });
    const supabase = { from: vi.fn(() => missing) };

    expect(
      await InventoryProductGroupsService.getProductGroupId(supabase as never, "org-1", "p-1")
    ).toBeNull();
  });
});

describe("InventoryProductGroupsService.create", () => {
  it("translates a duplicate name into a readable message", async () => {
    const insert = chain({ data: null, error: { code: "23505", message: "duplicate" } });
    const supabase = { from: vi.fn(() => insert) };

    const result = await InventoryProductGroupsService.create(
      supabase as never,
      "org-1",
      { name: "Spoza VGP", settings: {}, fields: [] },
      "user-1"
    );

    expect(result).toEqual({ success: false, error: "Grupa o tej nazwie już istnieje" });
  });
});
