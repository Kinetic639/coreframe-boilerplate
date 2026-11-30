/**
 * @vitest-environment node
 *
 * Location kinds (settings) and fixed locations (products with a home).
 */
import { describe, it, expect, vi } from "vitest";
import { WarehouseLocationKindsService } from "../warehouse-location-kinds.service";
import { LocationFixedAssignmentsService } from "../location-fixed-assignments.service";

/** A chainable query whose awaited value is taken from `results`, in order. */
function makeClient(results: unknown[]) {
  const calls: { table: string; method: string; args: unknown[] }[] = [];
  let table = "";
  const queue = [...results];
  const chain: Record<string, unknown> = {};
  const record =
    (method: string) =>
    (...args: unknown[]) => {
      calls.push({ table, method, args });
      return chain;
    };
  for (const m of ["select", "eq", "in", "is", "not", "or", "order", "limit", "update", "delete"]) {
    chain[m] = vi.fn(record(m));
  }
  chain.insert = vi.fn((...args: unknown[]) => {
    calls.push({ table, method: "insert", args });
    return chain;
  });
  const next = async () => queue.shift();
  chain.single = vi.fn(next);
  chain.maybeSingle = vi.fn(next);
  chain.then = (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) =>
    next().then(resolve, reject);
  const supabase = {
    from: vi.fn((t: string) => {
      table = t;
      return chain;
    }),
  };
  return { supabase: supabase as never, calls };
}

describe("WarehouseLocationKindsService", () => {
  it("refuses to delete a kind that locations use", async () => {
    const { supabase, calls } = makeClient([{ count: 3, error: null }]);
    const res = await WarehouseLocationKindsService.remove(supabase, "org", "kind-1");
    expect(res).toEqual({ success: false, error: "kind_in_use" });
    expect(calls.some((c) => c.method === "delete")).toBe(false);
  });

  it("deletes an unused kind", async () => {
    const { supabase, calls } = makeClient([{ count: 0, error: null }, { error: null }]);
    const res = await WarehouseLocationKindsService.remove(supabase, "org", "kind-1");
    expect(res.success).toBe(true);
    expect(calls.some((c) => c.table === "warehouse_location_kinds" && c.method === "delete")).toBe(
      true
    );
  });

  it("maps a duplicate name to a stable code and appends to the end", async () => {
    const { supabase, calls } = makeClient([
      { data: { sort_order: 5 }, error: null },
      { data: null, error: { code: "23505", message: "dup" } },
    ]);
    const res = await WarehouseLocationKindsService.create(
      supabase,
      "org",
      { name: " Kuweta ", icon_name: "Box", color: null, code_prefix: " K " },
      "user"
    );
    expect(res).toEqual({ success: false, error: "kind_name_taken" });
    const insert = calls.find((c) => c.method === "insert")?.args[0] as Record<string, unknown>;
    expect(insert).toMatchObject({ name: "Kuweta", code_prefix: "K", sort_order: 6 });
  });
});

describe("LocationFixedAssignmentsService", () => {
  it("adds only products not yet assigned to the location", async () => {
    const { supabase, calls } = makeClient([
      { data: [{ product_id: "p1" }], error: null },
      { error: null },
    ]);
    const res = await LocationFixedAssignmentsService.assignProducts(
      supabase,
      "org",
      "branch",
      "loc",
      ["p1", "p2", "p2"],
      "user"
    );
    expect(res).toEqual({ success: true, data: { added: 1 } });
    const rows = calls.find((c) => c.method === "insert")?.args[0] as Record<string, unknown>[];
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ product_id: "p2", destination_location_id: "loc" });
  });

  it("suggests the first rule on a location that is not archived", async () => {
    const { supabase } = makeClient([
      {
        data: [
          {
            product_id: "p1",
            destination_location_id: "archived",
            warehouse_locations: { deleted_at: "2026-01-01" },
          },
          {
            product_id: "p1",
            destination_location_id: "k12",
            warehouse_locations: { deleted_at: null },
          },
          {
            product_id: "p1",
            destination_location_id: "later",
            warehouse_locations: { deleted_at: null },
          },
        ],
        error: null,
      },
    ]);
    const res = await LocationFixedAssignmentsService.placementsForProducts(
      supabase,
      "org",
      "branch",
      ["p1"]
    );
    expect(res).toEqual({
      success: true,
      data: { p1: { productId: "p1", locationId: "k12", via: "product" } },
    });
  });

  it("falls back to the group rule, then the main group rule", async () => {
    const loc = (id: string, archived = false) => ({
      destination_location_id: id,
      warehouse_locations: { deleted_at: archived ? "2026-01-01" : null },
    });
    const { supabase } = makeClient([
      // product rules: only p1 has one
      { data: [{ product_id: "p1", group_id: null, ...loc("own") }], error: null },
      // products p2 (subgroup sub), p3 (main group main), p4 (no group)
      {
        data: [
          { id: "p2", group_id: "sub" },
          { id: "p3", group_id: "main2" },
          { id: "p4", group_id: null },
        ],
        error: null,
      },
      // groups
      {
        data: [
          { id: "sub", parent_id: "main" },
          { id: "main2", parent_id: null },
        ],
        error: null,
      },
      // group rules: the main group covers its subgroup; main2 only on an archived place
      {
        data: [
          { product_id: null, group_id: "main", ...loc("shelf-main") },
          { product_id: null, group_id: "main2", ...loc("gone", true) },
        ],
        error: null,
      },
    ]);
    const res = await LocationFixedAssignmentsService.placementsForProducts(
      supabase,
      "org",
      "branch",
      ["p1", "p2", "p3", "p4"]
    );
    expect(res).toEqual({
      success: true,
      data: {
        p1: { productId: "p1", locationId: "own", via: "product" },
        p2: { productId: "p2", locationId: "shelf-main", via: "group", groupId: "main" },
      },
    });
  });

  it("adds only groups not yet assigned to the location", async () => {
    const { supabase, calls } = makeClient([
      { data: [{ group_id: "g1" }], error: null },
      { error: null },
    ]);
    const res = await LocationFixedAssignmentsService.assignGroups(
      supabase,
      "org",
      "branch",
      "loc",
      ["g1", "g2"],
      "user"
    );
    expect(res).toEqual({ success: true, data: { added: 1 } });
    const rows = calls.find((c) => c.method === "insert")?.args[0] as Record<string, unknown>[];
    expect(rows).toEqual([
      expect.objectContaining({ group_id: "g2", destination_location_id: "loc" }),
    ]);
  });

  it("lists which products an only-assigned location takes", async () => {
    const { supabase } = makeClient([
      // only-assigned locations
      { data: [{ id: "k1" }, { id: "k2" }], error: null },
      // their rules
      {
        data: [
          { destination_location_id: "k1", product_id: "p1", group_id: null },
          { destination_location_id: "k2", product_id: null, group_id: "main" },
        ],
        error: null,
      },
      // products
      {
        data: [
          { id: "p1", group_id: null },
          { id: "p2", group_id: "sub" },
          { id: "p3", group_id: "other" },
        ],
        error: null,
      },
      // groups
      {
        data: [
          { id: "sub", parent_id: "main" },
          { id: "other", parent_id: null },
        ],
        error: null,
      },
    ]);
    const res = await LocationFixedAssignmentsService.onlyAssignedAllowance(
      supabase,
      "org",
      "branch",
      ["p1", "p2", "p3"]
    );
    expect(res).toEqual({ success: true, data: { k1: ["p1"], k2: ["p2"] } });
  });

  it("asks nothing for an empty product list", async () => {
    const { supabase } = makeClient([]);
    const res = await LocationFixedAssignmentsService.placementsForProducts(
      supabase,
      "org",
      "branch",
      []
    );
    expect(res).toEqual({ success: true, data: {} });
    expect((supabase as unknown as { from: ReturnType<typeof vi.fn> }).from).not.toHaveBeenCalled();
  });
});
