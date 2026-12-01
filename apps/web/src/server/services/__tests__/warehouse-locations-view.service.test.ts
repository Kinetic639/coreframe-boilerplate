/**
 * @vitest-environment node
 *
 * The locations page reads everything in one query (warehouse_locations_view)
 * and falls back to its separate reads until the migration is applied.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  resetLocationsViewRpcState,
  WarehouseLocationsViewService,
} from "../warehouse-locations-view.service";

const view = {
  locations: [{ id: "l1", name: "A-01", level: 0, sort_order: 0, block_reason: "Remont" }],
  balances: [
    {
      id: "b1",
      location_id: "l1",
      variant_id: "v1",
      on_hand_quantity: "2",
      available_quantity: 2,
      reserved_quantity: 0,
      allocated_quantity: 0,
      blocked: null,
      inventory_variants: {
        sku: "SKU-1",
        product_id: "p1",
        inventory_products: { name: "Filtr", inventory_units: { code: "szt" } },
      },
      inventory_movement_headers: { document_number: null, draft_number: "D/1" },
    },
  ],
  containers: [
    {
      id: "c1",
      code: "K-1",
      type: "box",
      status: "active",
      current_location_id: "l1",
      reference_type: null,
      reference_id: null,
      created_at: "2026-01-01",
      updated_at: "2026-01-02",
      lines: [
        {
          id: "cl1",
          container_id: "c1",
          variant_id: "v1",
          unit_id: "u1",
          quantity: 1,
          deleted_at: null,
          variant: { sku: "SKU-1", product: { name: "Filtr" } },
          unit: { code: "szt" },
        },
      ],
    },
  ],
  fixed: [
    {
      id: "r1",
      destination_location_id: "l1",
      product_id: null,
      group_id: "g1",
      priority: 1,
      inventory_products: null,
      inventory_product_groups: { name: "Filtry" },
    },
  ],
  qr: [
    {
      id: "a1",
      qr_code_id: "q1",
      target_id: "l1",
      qr_codes: { token: "tok", label: "L", status: "active" },
    },
  ],
  kinds: [{ id: "k1", name: "Regał" }],
  groups: [{ id: "g1", name: "Filtry", parent_id: null }],
};

function client(rpc: ReturnType<typeof vi.fn>) {
  const from = vi.fn(() => {
    const chain: Record<string, unknown> = {};
    for (const m of ["select", "eq", "is", "in", "gt", "lt", "or", "order", "limit", "range"])
      chain[m] = () => chain;
    chain.then = (ok: (v: unknown) => unknown) => ok({ data: [], error: null });
    return chain;
  });
  return { supabase: { rpc, from } as never, from };
}

describe("WarehouseLocationsViewService.load", () => {
  beforeEach(() => resetLocationsViewRpcState());

  it("reads the whole page in one RPC and maps it like the separate reads", async () => {
    const rpc = vi.fn(async () => ({ data: view, error: null }));
    const { supabase, from } = client(rpc);
    const result = await WarehouseLocationsViewService.load(supabase, "org", "br");

    expect(rpc).toHaveBeenCalledOnce();
    expect(rpc).toHaveBeenCalledWith("warehouse_locations_view", {
      p_org_id: "org",
      p_branch_id: "br",
    });
    expect(from).not.toHaveBeenCalled();
    expect(result.success).toBe(true);
    if (!result.success) return;
    const data = result.data;
    expect(data.locations[0].block_reason).toBe("Remont");
    expect(data.snapshot.balances[0]).toMatchObject({
      productId: "p1",
      productName: "Filtr",
      unitCode: "szt",
      onHandQuantity: 2,
      lastMovementNumber: "D/1",
    });
    expect(data.snapshot.containers[0].lines[0]).toMatchObject({ sku: "SKU-1", unitCode: "szt" });
    expect(data.snapshot.fixed[0]).toMatchObject({
      locationId: "l1",
      target: "group",
      groupName: "Filtry",
    });
    expect(data.qrAssignments?.l1).toEqual({
      assignmentId: "a1",
      qrCodeId: "q1",
      token: "tok",
      label: "L",
      status: "active",
    });
    expect(data.kinds).toHaveLength(1);
    expect(data.groups).toHaveLength(1);
  });

  it("falls back to the separate reads while the function is missing, and stops asking", async () => {
    const rpc = vi.fn(async () => ({ data: null, error: { code: "PGRST202", message: "x" } }));
    const { supabase, from } = client(rpc);

    const first = await WarehouseLocationsViewService.load(supabase, "org", "br");
    expect(first.success).toBe(true);
    expect(from).toHaveBeenCalled();

    await WarehouseLocationsViewService.load(supabase, "org", "br");
    expect(rpc).toHaveBeenCalledOnce();
  });

  it("falls back on any other RPC error but tries the RPC again next time", async () => {
    const rpc = vi.fn(async () => ({ data: null, error: { code: "57014", message: "timeout" } }));
    const { supabase } = client(rpc);
    await WarehouseLocationsViewService.load(supabase, "org", "br");
    await WarehouseLocationsViewService.load(supabase, "org", "br");
    expect(rpc).toHaveBeenCalledTimes(2);
  });

  it("reads no RPC without an active branch", async () => {
    const rpc = vi.fn();
    const { supabase } = client(rpc);
    const result = await WarehouseLocationsViewService.load(supabase, "org", null);
    expect(rpc).not.toHaveBeenCalled();
    expect(result.success && result.data.locations).toEqual([]);
  });
});
