/**
 * @vitest-environment node
 *
 * The locations page reads its stock in one round trip, pages through every
 * stock line, and reads the movement history per location, page by page.
 */
import { describe, it, expect, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { AmbraLocationInventoryService } from "../ambra-location-inventory.service";

type Call = { table: string; method: string; args: unknown[] };

function client(rowsFor: (table: string, calls: Call[]) => unknown[]) {
  const calls: Call[] = [];
  const supabase = {
    from(table: string) {
      const own: Call[] = [];
      const chain: Record<string, unknown> = {};
      const record =
        (method: string) =>
        (...args: unknown[]) => {
          const call = { table, method, args };
          calls.push(call);
          own.push(call);
          return chain;
        };
      for (const m of ["select", "eq", "is", "in", "gt", "lt", "or", "order", "limit", "range"])
        chain[m] = record(m);
      chain.then = (ok: (v: unknown) => unknown) => ok({ data: rowsFor(table, own), error: null });
      return chain;
    },
  };
  return { supabase: supabase as never, calls };
}

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

describe("AmbraLocationInventoryService.getSnapshot", () => {
  it("reads stock, containers and putaway rules with their names embedded, no history", async () => {
    const { supabase, calls } = client((table) => {
      if (table === "inventory_balances")
        return [
          {
            id: "b1",
            location_id: "l1",
            variant_id: "v1",
            on_hand_quantity: "3",
            available_quantity: 3,
            reserved_quantity: 0,
            allocated_quantity: 0,
            blocked: null,
            inventory_variants: {
              sku: "SKU-1",
              inventory_products: { name: "Filtr", inventory_units: { code: "szt" } },
            },
            inventory_movement_headers: { document_number: "PZ/1", draft_number: null },
          },
        ];
      if (table === "inventory_putaway_rules")
        return [
          {
            id: "r1",
            branch_id: "br",
            product_id: null,
            variant_id: "v1",
            product_category: null,
            destination_location_id: "l1",
            priority: 1,
            is_active: true,
            variant: { sku: "SKU-1", product: { name: "Filtr" } },
            product: null,
          },
        ];
      return [];
    });

    const result = await AmbraLocationInventoryService.getSnapshot(supabase, "org", "br");
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data.movements).toEqual([]);
    expect(result.data.balances[0]).toMatchObject({
      sku: "SKU-1",
      productName: "Filtr",
      unitCode: "szt",
      onHandQuantity: 3,
      lastMovementNumber: "PZ/1",
    });
    expect(result.data.putawayRules[0].label).toBe("SKU-1 · Filtr");
    const tables = [...new Set(calls.map((c) => c.table))].sort();
    expect(tables).toEqual([
      "inventory_balances",
      "inventory_containers",
      "inventory_putaway_rules",
    ]);
  });

  it("pages through every stock line instead of stopping at a limit", async () => {
    let page = 0;
    const { supabase, calls } = client((table) => {
      if (table !== "inventory_balances") return [];
      page += 1;
      const size = page === 1 ? 1000 : 10;
      return Array.from({ length: size }, (_, i) => ({
        id: `b${page}-${i}`,
        location_id: "l1",
        variant_id: "v1",
        on_hand_quantity: 1,
        available_quantity: 1,
        reserved_quantity: 0,
        allocated_quantity: 0,
        blocked: 0,
        inventory_variants: null,
        inventory_movement_headers: null,
      }));
    });
    const result = await AmbraLocationInventoryService.getSnapshot(supabase, "org", "br");
    expect(result.success && result.data.balances.length).toBe(1010);
    const ranges = calls.filter((c) => c.method === "range").map((c) => c.args);
    expect(ranges).toEqual([
      [0, 999],
      [1000, 1999],
    ]);
  });
});

describe("AmbraLocationInventoryService.listMovements", () => {
  const line = (id: string, createdAt: string) => ({
    id,
    movement_id: "m1",
    variant_id: "v1",
    source_location_id: null,
    destination_location_id: uuid(1),
    quantity: 2,
    created_at: createdAt,
    header: {
      document_number: "PZ/7",
      draft_number: null,
      movement_type_code: "101",
      status: "posted",
      created_at: createdAt,
      posted_at: createdAt,
      poster: { first_name: "Ala", last_name: "Nowak", email: null },
      creator: null,
    },
    variant: { sku: "SKU-1", product: { name: "Filtr" } },
    unit: { code: "szt" },
    source: null,
    destination: { name: "Półka 1" },
  });

  it("returns a page newest first and says when there is more", async () => {
    const rows = Array.from({ length: 51 }, (_, i) =>
      line(`ml${i}`, new Date(Date.UTC(2026, 10, 1, 0, 0, 51 - i)).toISOString())
    );
    const { supabase, calls } = client(() => rows);
    const result = await AmbraLocationInventoryService.listMovements(supabase, "org", "br", [
      uuid(1),
    ]);
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data.lines).toHaveLength(50);
    expect(result.data.hasMore).toBe(true);
    expect(result.data.lines[0]).toMatchObject({
      movementKind: "receipt",
      productName: "Filtr",
      destinationLocationName: "Półka 1",
      actorName: "Ala Nowak",
    });
    const or = calls.find((c) => c.method === "or")!.args[0] as string;
    expect(or).toContain(`destination_location_id.in.(${uuid(1)})`);
  });

  it("splits many locations into short queries and continues before a date", async () => {
    const ids = Array.from({ length: 250 }, (_, i) => uuid(i + 1));
    const { supabase, calls } = client(() => []);
    await AmbraLocationInventoryService.listMovements(supabase, "org", "br", ids, {
      before: "2026-11-01T00:00:00.000Z",
    });
    expect(calls.filter((c) => c.method === "or")).toHaveLength(3);
    expect(calls.filter((c) => c.method === "lt").map((c) => c.args)).toEqual([
      ["created_at", "2026-11-01T00:00:00.000Z"],
      ["created_at", "2026-11-01T00:00:00.000Z"],
      ["created_at", "2026-11-01T00:00:00.000Z"],
    ]);
  });

  it("reads nothing for no locations", async () => {
    const { supabase, calls } = client(() => []);
    const result = await AmbraLocationInventoryService.listMovements(supabase, "org", "br", []);
    expect(result).toEqual({ success: true, data: { lines: [], hasMore: false } });
    expect(calls).toHaveLength(0);
  });
});
