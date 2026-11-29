/**
 * @vitest-environment node
 *
 * WarehouseLocationsService.setBlock: maps the inbound / outbound block onto
 * can_receive / can_pick, keeps the reason only while something is blocked,
 * and stays scoped to the organisation.
 */
import { describe, it, expect, vi } from "vitest";
import { WarehouseLocationsService } from "../warehouse-locations.service";

function makeClient(result: { data: unknown; error: unknown }) {
  const calls: {
    update?: Record<string, unknown>;
    eq: [string, unknown][];
    is: [string, unknown][];
  } = { eq: [], is: [] };
  const chain: Record<string, unknown> = {};
  chain.update = vi.fn((payload: Record<string, unknown>) => {
    calls.update = payload;
    return chain;
  });
  chain.eq = vi.fn((col: string, val: unknown) => {
    calls.eq.push([col, val]);
    return chain;
  });
  chain.is = vi.fn((col: string, val: unknown) => {
    calls.is.push([col, val]);
    return chain;
  });
  chain.select = vi.fn(() => chain);
  chain.single = vi.fn(async () => result);
  const supabase = { from: vi.fn(() => chain) };
  return { supabase: supabase as never, calls };
}

describe("WarehouseLocationsService.setBlock", () => {
  it("blocks outbound only and keeps the trimmed reason", async () => {
    const { supabase, calls } = makeClient({ data: { id: "loc-1" }, error: null });
    const res = await WarehouseLocationsService.setBlock(
      supabase,
      "org-1",
      "loc-1",
      { inbound: false, outbound: true, reason: "  inwentaryzacja " },
      "user-1"
    );
    expect(res.success).toBe(true);
    expect(calls.update).toEqual({
      can_receive: true,
      can_pick: false,
      block_reason: "inwentaryzacja",
      updated_by: "user-1",
    });
    expect(calls.eq).toEqual([
      ["id", "loc-1"],
      ["organization_id", "org-1"],
    ]);
    expect(calls.is).toEqual([["deleted_at", null]]);
  });

  it("unblocking drops the reason", async () => {
    const { supabase, calls } = makeClient({ data: { id: "loc-1" }, error: null });
    await WarehouseLocationsService.setBlock(
      supabase,
      "org-1",
      "loc-1",
      { inbound: false, outbound: false, reason: "stary powód" },
      "user-1"
    );
    expect(calls.update).toMatchObject({ can_receive: true, can_pick: true, block_reason: null });
  });

  it("an empty reason is stored as null", async () => {
    const { supabase, calls } = makeClient({ data: { id: "loc-1" }, error: null });
    await WarehouseLocationsService.setBlock(
      supabase,
      "org-1",
      "loc-1",
      { inbound: true, outbound: true, reason: "   " },
      "user-1"
    );
    expect(calls.update).toMatchObject({ can_receive: false, can_pick: false, block_reason: null });
  });

  it("returns the database error", async () => {
    const { supabase } = makeClient({ data: null, error: { message: "permission denied" } });
    const res = await WarehouseLocationsService.setBlock(
      supabase,
      "org-1",
      "loc-1",
      { inbound: true, outbound: false },
      "user-1"
    );
    expect(res).toEqual({ success: false, error: "permission denied" });
  });
});
