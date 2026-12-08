/**
 * @vitest-environment node
 */

import { describe, expect, it, vi } from "vitest";
import { WarehouseCalendarService, dayInZone } from "../warehouse-calendar.service";

vi.mock("server-only", () => ({}));

/** A chainable query stub that resolves to the given rows. */
function supabaseReturning(rows: unknown[]) {
  const calls: Array<[string, unknown[]]> = [];
  const builder: Record<string, unknown> = {};
  for (const name of ["select", "eq", "is", "in", "neq", "gte", "lte", "or", "order", "limit"]) {
    builder[name] = (...args: unknown[]) => {
      calls.push([name, args]);
      return builder;
    };
  }
  builder.then = (resolve: (value: unknown) => unknown) => resolve({ data: rows, error: null });
  const supabase = { from: vi.fn(() => builder) };
  return { supabase: supabase as never, calls };
}

const RANGE = { rangeStart: "2026-06-01", rangeEnd: "2026-06-30" };

describe("dayInZone", () => {
  it("gives the calendar day in the zone", () => {
    expect(dayInZone("2026-06-01T22:30:00Z", "Europe/Warsaw")).toBe("2026-06-02");
    expect(dayInZone("2026-06-01T22:30:00Z", "UTC")).toBe("2026-06-01");
  });
});

describe("WarehouseCalendarService.listDeliveries", () => {
  it("reads open orders due in the range and flattens the supplier", async () => {
    const { supabase, calls } = supabaseReturning([
      {
        id: "po-1",
        po_number: "PO-1",
        status: "ordered",
        expected_delivery_date: "2026-06-10",
        branch_id: "b-1",
        supplier: { display_name: "Acme" },
      },
    ]);

    const result = await WarehouseCalendarService.listDeliveries(supabase, "org-1", RANGE);

    expect(result).toEqual({
      success: true,
      data: [
        {
          id: "po-1",
          po_number: "PO-1",
          status: "ordered",
          expected_delivery_date: "2026-06-10",
          branch_id: "b-1",
          supplier_name: "Acme",
        },
      ],
    });
    expect(calls).toContainEqual(["in", ["status", ["draft", "ordered", "partially_received"]]]);
    expect(calls).toContainEqual(["gte", ["expected_delivery_date", "2026-06-01"]]);
    expect(calls).toContainEqual(["lte", ["expected_delivery_date", "2026-06-30"]]);
  });
});

describe("WarehouseCalendarService.listCounts", () => {
  const now = new Date("2026-06-20T10:00:00Z");

  it("spans an open count to today and an approved one to its approval day", async () => {
    const { supabase } = supabaseReturning([
      {
        id: "open",
        count_number: "INW-1",
        status: "counting",
        created_at: "2026-06-15T08:00:00Z",
        approved_at: null,
        branch_id: "b-1",
      },
      {
        id: "done",
        count_number: "INW-2",
        status: "approved",
        created_at: "2026-06-02T08:00:00Z",
        approved_at: "2026-06-04T22:30:00Z",
        branch_id: "b-1",
      },
    ]);

    const result = await WarehouseCalendarService.listCounts(
      supabase,
      "org-1",
      RANGE,
      "Europe/Warsaw",
      now
    );

    expect(result.success && result.data).toEqual([
      expect.objectContaining({ id: "open", start_date: "2026-06-15", end_date: "2026-06-20" }),
      expect.objectContaining({ id: "done", start_date: "2026-06-02", end_date: "2026-06-05" }),
    ]);
  });

  it("drops counts that ended before the range", async () => {
    const { supabase } = supabaseReturning([
      {
        id: "old",
        count_number: "INW-0",
        status: "approved",
        created_at: "2026-05-20T08:00:00Z",
        approved_at: "2026-05-31T23:30:00Z",
        branch_id: "b-1",
      },
    ]);

    const result = await WarehouseCalendarService.listCounts(supabase, "org-1", RANGE, "UTC", now);

    expect(result.success && result.data).toEqual([]);
  });
});
