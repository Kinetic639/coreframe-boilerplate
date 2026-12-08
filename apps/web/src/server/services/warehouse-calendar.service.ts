import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

type ServiceResult<T> = { success: true; data: T } | { success: false; error: string };

/** Enough for a busy month; the calendar asks for a month or so at a time. */
const WAREHOUSE_CALENDAR_LIMIT = 500;
/** Purchase orders still to arrive. */
const OPEN_PO_STATUSES = ["draft", "ordered", "partially_received"];

export interface PurchaseDeliveryRow {
  id: string;
  po_number: string;
  status: string;
  expected_delivery_date: string;
  supplier_name: string | null;
  branch_id: string;
}

export interface InventoryCountRow {
  id: string;
  count_number: string;
  status: string;
  /** yyyy-MM-dd: the day the count was opened. */
  start_date: string;
  /** yyyy-MM-dd: the day it was approved, or today while it is still open. */
  end_date: string;
  branch_id: string;
}

interface Range {
  rangeStart: string;
  rangeEnd: string;
}

function failure(e: unknown): { success: false; error: string } {
  return { success: false, error: e instanceof Error ? e.message : "Unexpected error" };
}

/** The calendar day of a moment in a zone (yyyy-MM-dd). */
export function dayInZone(iso: string, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date(iso));
  } catch {
    return iso.slice(0, 10);
  }
}

/**
 * Warehouse dates for the planning calendar. Read-only; RLS limits the rows
 * to the branches where the viewer may read them.
 */
export const WarehouseCalendarService = {
  /** Open purchase orders whose expected delivery falls on the days. */
  async listDeliveries(
    supabase: SupabaseClient,
    orgId: string,
    range: Range
  ): Promise<ServiceResult<PurchaseDeliveryRow[]>> {
    try {
      const { data, error } = await supabase
        .from("inventory_purchase_orders")
        .select(
          "id, po_number, status, expected_delivery_date, branch_id, supplier:crm_parties!inventory_purchase_orders_supplier_party_fkey(display_name)"
        )
        .eq("organization_id", orgId)
        .is("deleted_at", null)
        .in("status", OPEN_PO_STATUSES)
        .gte("expected_delivery_date", range.rangeStart)
        .lte("expected_delivery_date", range.rangeEnd)
        .order("expected_delivery_date", { ascending: true })
        .limit(WAREHOUSE_CALENDAR_LIMIT);
      if (error) return { success: false, error: error.message };
      return {
        success: true,
        data: (data ?? []).map((row: any) => ({
          id: row.id,
          po_number: row.po_number,
          status: row.status,
          expected_delivery_date: row.expected_delivery_date,
          branch_id: row.branch_id,
          supplier_name:
            (Array.isArray(row.supplier) ? row.supplier[0] : row.supplier)?.display_name ?? null,
        })),
      };
    } catch (e) {
      return failure(e);
    }
  },

  /**
   * Stocktaking sessions that were open on any of the days: from the day they
   * started to the day they were approved (today while still open).
   */
  async listCounts(
    supabase: SupabaseClient,
    orgId: string,
    range: Range,
    timeZone: string,
    now = new Date()
  ): Promise<ServiceResult<InventoryCountRow[]>> {
    try {
      const { data, error } = await supabase
        .from("inventory_count_sessions")
        .select("id, count_number, status, created_at, approved_at, updated_at, branch_id")
        .eq("organization_id", orgId)
        .is("deleted_at", null)
        .neq("status", "cancelled")
        .lte("created_at", `${range.rangeEnd}T23:59:59.999Z`)
        // Open, or approved on or after the first day (a day of slack for zones).
        .or(`approved_at.is.null,approved_at.gte.${range.rangeStart}T00:00:00Z`)
        .order("created_at", { ascending: true })
        .limit(WAREHOUSE_CALENDAR_LIMIT);
      if (error) return { success: false, error: error.message };
      const today = dayInZone(now.toISOString(), timeZone);
      const rows: InventoryCountRow[] = [];
      for (const row of (data ?? []) as any[]) {
        const start = dayInZone(row.created_at, timeZone);
        const end = row.approved_at
          ? dayInZone(row.approved_at, timeZone)
          : row.status === "approved"
            ? dayInZone(row.updated_at ?? row.created_at, timeZone)
            : today;
        const endDate = end < start ? start : end;
        if (endDate < range.rangeStart || start > range.rangeEnd) continue;
        rows.push({
          id: row.id,
          count_number: row.count_number,
          status: row.status,
          start_date: start,
          end_date: endDate,
          branch_id: row.branch_id,
        });
      }
      return { success: true, data: rows };
    } catch (e) {
      return failure(e);
    }
  },
};
