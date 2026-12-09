import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

export type ServiceResult<T> = { success: true; data: T } | { success: false; error: string };

/**
 * Stock per AutoStacja magazyn (U2, docs/WAREHOUSE_UNITS_PLAN.md).
 *
 * The magazyn is an ownership balance next to the physical stock: how many
 * pieces of a part belong to magazyn 115, 116… of the branch, wherever they lie.
 * The database keeps it (inventory_warehouse_stock, fed from the stock ledger
 * by the magazyn of each movement line). This service resolves the magazyn of
 * Matcher-imported PZ lines and reads the stock back.
 */

/** One jednostka of the branch with its magazyny, as needed to place a line. */
export interface UnitForResolve {
  code: string;
  defaultWarehouseId: string | null;
  warehouses: Array<{ id: string; code: string }>;
}

/**
 * The magazyn a delivered line goes to: the magazyn named in the document
 * (by code, within the branch), else the default magazyn of the line's
 * jednostka (from its ZW), else none -- the line then stays "without magazyn".
 */
export function pickWarehouse(
  source: { warehouseCode: string | null; unitCode: string | null },
  units: UnitForResolve[]
): string | null {
  if (source.warehouseCode) {
    for (const unit of units) {
      const hit = unit.warehouses.find((w) => w.code === source.warehouseCode);
      if (hit) return hit.id;
    }
  }
  if (source.unitCode) {
    const unit = units.find((u) => u.code === source.unitCode);
    if (unit?.defaultWarehouseId) return unit.defaultWarehouseId;
  }
  return null;
}

/** "ZW/806/26/3252" -> "3252" */
export function unitCodeFromZw(zw: string | null | undefined): string | null {
  const part = zw?.split("/")[3]?.trim() ?? "";
  return /^[0-9]{3,5}$/.test(part) ? part : null;
}

function metaString(meta: Record<string, unknown> | null | undefined, key: string) {
  const value = meta?.[key];
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function warehouseCodeOf(meta: Record<string, unknown> | null | undefined) {
  const code = metaString(meta, "warehouse_code");
  return code && /^[0-9]{2,5}$/.test(code) ? code : null;
}

export interface WarehouseStockRow {
  warehouseId: string;
  warehouseCode: string;
  warehouseName: string | null;
  unitCode: string;
  unitName: string | null;
  quantity: number;
}

export interface VariantWarehouseStock {
  rows: WarehouseStockRow[];
  /** Physical stock of the branch not booked to any magazyn yet */
  withoutWarehouse: number;
  onHand: number;
}

/** A jednostka with its magazyny, for choosing a document's magazyn. */
export interface DocumentUnit {
  id: string;
  code: string;
  name: string | null;
  branchId: string;
  branchName: string | null;
  defaultWarehouseId: string | null;
  warehouses: Array<{ id: string; code: string; name: string | null }>;
}

/** One part in one magazyn, for the stock report (U5). */
export interface WarehouseReportRow {
  variantId: string;
  productId: string | null;
  sku: string;
  productName: string;
  unitCode: string;
  unitName: string | null;
  warehouseId: string;
  warehouseCode: string;
  warehouseName: string | null;
  quantity: number;
}

export interface WarehouseReport {
  rows: WarehouseReportRow[];
  /** Per magazyn: positions and pieces */
  totals: Array<{
    warehouseId: string;
    warehouseCode: string;
    warehouseName: string | null;
    unitCode: string;
    positions: number;
    quantity: number;
  }>;
  /** Physical stock of the branch not booked to any magazyn */
  withoutWarehouse: { positions: number; quantity: number };
}

/** One branch on the Dostępność tab: totals and the magazyn rows. */
export interface BranchAvailability {
  branchId: string;
  branchName: string;
  onHand: number;
  available: number;
  reserved: number;
  blocked: number;
  warehouses: Array<{
    warehouseId: string;
    warehouseCode: string;
    warehouseName: string | null;
    unitCode: string;
    onHand: number;
    reserved: number;
    available: number;
  }>;
  /** Pieces of the branch not booked to any magazyn */
  withoutWarehouse: number;
}

export class WarehouseStockService {
  /** Stock per AutoStacja magazyn of the branch, filtered by jednostka, magazyn or part. */
  static async report(
    supabase: SupabaseClient,
    orgId: string,
    branchId: string,
    filters: { unitId?: string | null; warehouseId?: string | null; search?: string | null }
  ): Promise<ServiceResult<WarehouseReport>> {
    const [stockRes, balanceRes] = await Promise.all([
      supabase
        .from("inventory_warehouse_stock")
        .select(
          "variant_id, quantity, warehouse:unit_warehouses!inner(id, code, name, unit_id, unit:branch_warehouses!unit_warehouses_unit_id_fkey(code, name))"
        )
        .eq("organization_id", orgId)
        .eq("branch_id", branchId)
        .neq("quantity", 0),
      supabase
        .from("inventory_balances")
        .select("variant_id, on_hand_quantity")
        .eq("organization_id", orgId)
        .eq("branch_id", branchId)
        .neq("on_hand_quantity", 0),
    ]);
    if (stockRes.error) return { success: false, error: stockRes.error.message };
    if (balanceRes.error) return { success: false, error: balanceRes.error.message };

    type StockRow = {
      variant_id: string;
      quantity: number | string;
      warehouse: {
        id: string;
        code: string;
        name: string | null;
        unit_id: string;
        unit: { code: string; name: string | null } | null;
      };
    };
    const stock = (stockRes.data ?? []) as unknown as StockRow[];
    const balances = (balanceRes.data ?? []) as Array<{
      variant_id: string;
      on_hand_quantity: number | string;
    }>;

    const variantIds = [
      ...new Set([...stock.map((r) => r.variant_id), ...balances.map((b) => b.variant_id)]),
    ];
    const names = new Map<string, { sku: string; productId: string | null; name: string }>();
    if (variantIds.length > 0) {
      const { data: variants, error } = await supabase
        .from("inventory_variants")
        .select("id, sku, product_id, product:inventory_products(name)")
        .eq("organization_id", orgId)
        .in("id", variantIds);
      if (error) return { success: false, error: error.message };
      for (const v of (variants ?? []) as unknown as Array<{
        id: string;
        sku: string | null;
        product_id: string | null;
        product: { name: string | null } | null;
      }>) {
        names.set(v.id, { sku: v.sku ?? "", productId: v.product_id, name: v.product?.name ?? "" });
      }
    }

    // Without magazyn: physical stock beyond what the magazyny hold
    const booked = new Map<string, number>();
    for (const r of stock)
      booked.set(r.variant_id, (booked.get(r.variant_id) ?? 0) + Number(r.quantity));
    const onHand = new Map<string, number>();
    for (const b of balances)
      onHand.set(b.variant_id, (onHand.get(b.variant_id) ?? 0) + Number(b.on_hand_quantity));
    let withoutPositions = 0;
    let withoutQuantity = 0;
    for (const [variantId, qty] of onHand) {
      const rest = qty - (booked.get(variantId) ?? 0);
      if (rest > 0) {
        withoutPositions += 1;
        withoutQuantity += rest;
      }
    }

    const q = filters.search?.trim().toLowerCase() ?? "";
    const rows: WarehouseReportRow[] = stock
      .filter((r) => !filters.unitId || r.warehouse.unit_id === filters.unitId)
      .filter((r) => !filters.warehouseId || r.warehouse.id === filters.warehouseId)
      .map((r) => {
        const n = names.get(r.variant_id);
        return {
          variantId: r.variant_id,
          productId: n?.productId ?? null,
          sku: n?.sku ?? "",
          productName: n?.name ?? "",
          unitCode: r.warehouse.unit?.code ?? "",
          unitName: r.warehouse.unit?.name ?? null,
          warehouseId: r.warehouse.id,
          warehouseCode: r.warehouse.code,
          warehouseName: r.warehouse.name,
          quantity: Number(r.quantity),
        };
      })
      .filter(
        (r) => !q || r.sku.toLowerCase().includes(q) || r.productName.toLowerCase().includes(q)
      )
      .sort(
        (a, b) =>
          a.unitCode.localeCompare(b.unitCode) ||
          a.warehouseCode.localeCompare(b.warehouseCode) ||
          a.sku.localeCompare(b.sku)
      );

    const totals = new Map<string, WarehouseReport["totals"][number]>();
    for (const r of rows) {
      const t = totals.get(r.warehouseId) ?? {
        warehouseId: r.warehouseId,
        warehouseCode: r.warehouseCode,
        warehouseName: r.warehouseName,
        unitCode: r.unitCode,
        positions: 0,
        quantity: 0,
      };
      t.positions += 1;
      t.quantity += r.quantity;
      totals.set(r.warehouseId, t);
    }

    return {
      success: true,
      data: {
        rows,
        totals: [...totals.values()],
        withoutWarehouse: { positions: withoutPositions, quantity: withoutQuantity },
      },
    };
  }

  /** Jednostki and their magazyny of a branch, or of the whole organization (branchId null). */
  static async documentUnits(
    supabase: SupabaseClient,
    orgId: string,
    branchId: string | null
  ): Promise<ServiceResult<DocumentUnit[]>> {
    let query = supabase
      .from("branch_warehouses")
      .select(
        "id, code, name, branch_id, default_warehouse_id, branches(name), unit_warehouses!unit_warehouses_unit_id_fkey(id, code, name, is_active, deleted_at)"
      )
      .eq("organization_id", orgId)
      .is("deleted_at", null)
      .order("code");
    if (branchId) query = query.eq("branch_id", branchId);
    const { data, error } = await query;
    if (error) return { success: false, error: error.message };
    type Row = {
      id: string;
      code: string;
      name: string | null;
      branch_id: string;
      default_warehouse_id: string | null;
      branches: { name: string | null } | null;
      unit_warehouses: Array<{
        id: string;
        code: string;
        name: string | null;
        is_active: boolean;
        deleted_at: string | null;
      }> | null;
    };
    return {
      success: true,
      data: ((data ?? []) as unknown as Row[])
        .map((u) => ({
          id: u.id,
          code: u.code,
          name: u.name,
          branchId: u.branch_id,
          branchName: u.branches?.name ?? null,
          defaultWarehouseId: u.default_warehouse_id,
          warehouses: (u.unit_warehouses ?? [])
            .filter((w) => !w.deleted_at && w.is_active)
            .map((w) => ({ id: w.id, code: w.code, name: w.name }))
            .sort((a, b) => a.code.localeCompare(b.code)),
        }))
        .filter((u) => u.warehouses.length > 0),
    };
  }

  static async branchUnits(
    supabase: SupabaseClient,
    orgId: string,
    branchId: string
  ): Promise<ServiceResult<UnitForResolve[]>> {
    const { data, error } = await supabase
      .from("branch_warehouses")
      .select(
        "code, default_warehouse_id, unit_warehouses!unit_warehouses_unit_id_fkey(id, code, is_active, deleted_at)"
      )
      .eq("organization_id", orgId)
      .eq("branch_id", branchId)
      .is("deleted_at", null);
    if (error) return { success: false, error: error.message };
    type Row = {
      code: string;
      default_warehouse_id: string | null;
      unit_warehouses: Array<{
        id: string;
        code: string;
        is_active: boolean;
        deleted_at: string | null;
      }> | null;
    };
    return {
      success: true,
      data: ((data ?? []) as Row[]).map((u) => ({
        code: u.code,
        defaultWarehouseId: u.default_warehouse_id,
        warehouses: (u.unit_warehouses ?? [])
          .filter((w) => !w.deleted_at && w.is_active)
          .map((w) => ({ id: w.id, code: w.code })),
      })),
    };
  }

  /**
   * The magazyn of each Matcher line delivered on a PZ. A WDD line takes the
   * magazyn and ZW of the brand order it was matched to (as the import does),
   * a direct BC order line its own block's.
   */
  static async resolveMatcherLineWarehouses(
    supabase: SupabaseClient,
    orgId: string,
    branchId: string,
    lineIds: string[]
  ): Promise<ServiceResult<Map<string, string>>> {
    const ids = [...new Set(lineIds)];
    const out = new Map<string, string>();
    if (ids.length === 0) return { success: true, data: out };

    const { data: lines, error: linesError } = await supabase
      .from("wdd_matcher_lines")
      .select("id, block_id")
      .eq("organization_id", orgId)
      .in("id", ids);
    if (linesError) return { success: false, error: linesError.message };
    const lineRows = (lines ?? []) as Array<{ id: string; block_id: string }>;
    const blockIds = [...new Set(lineRows.map((l) => l.block_id))];
    if (blockIds.length === 0) return { success: true, data: out };

    const [blocksRes, matchesRes, unitsRes] = await Promise.all([
      supabase
        .from("wdd_matcher_blocks")
        .select("id, block_type, metadata")
        .eq("organization_id", orgId)
        .in("id", blockIds),
      supabase
        .from("wdd_matcher_block_matches")
        .select("bc_block_id, wdd_block_id, brand_block_id, block_confidence")
        .eq("organization_id", orgId)
        .or(`bc_block_id.in.(${blockIds.join(",")}),wdd_block_id.in.(${blockIds.join(",")})`),
      WarehouseStockService.branchUnits(supabase, orgId, branchId),
    ]);
    if (blocksRes.error) return { success: false, error: blocksRes.error.message };
    if (matchesRes.error) return { success: false, error: matchesRes.error.message };
    if (!unitsRes.success) return unitsRes as ServiceResult<never>;

    type Block = { id: string; block_type: string; metadata: Record<string, unknown> | null };
    type Match = {
      bc_block_id: string | null;
      wdd_block_id: string | null;
      brand_block_id: string | null;
      block_confidence: number | null;
    };
    const blocks = new Map(((blocksRes.data ?? []) as Block[]).map((b) => [b.id, b]));
    const bestMatch = new Map<string, Match>();
    for (const m of (matchesRes.data ?? []) as Match[]) {
      const key = m.bc_block_id ?? m.wdd_block_id;
      if (!key) continue;
      const current = bestMatch.get(key);
      if (!current || (m.block_confidence ?? 0) > (current.block_confidence ?? 0)) {
        bestMatch.set(key, m);
      }
    }

    const brandIds = [
      ...new Set(
        [...bestMatch.values()]
          .map((m) => m.brand_block_id)
          .filter((id): id is string => !!id && !blocks.has(id))
      ),
    ];
    if (brandIds.length > 0) {
      const { data: brands, error } = await supabase
        .from("wdd_matcher_blocks")
        .select("id, block_type, metadata")
        .eq("organization_id", orgId)
        .in("id", brandIds);
      if (error) return { success: false, error: error.message };
      for (const b of (brands ?? []) as Block[]) blocks.set(b.id, b);
    }

    for (const line of lineRows) {
      const block = blocks.get(line.block_id);
      if (!block) continue;
      const match = bestMatch.get(block.id);
      const order = match?.brand_block_id ? blocks.get(match.brand_block_id) : undefined;
      const warehouseId = pickWarehouse(
        {
          warehouseCode: warehouseCodeOf(order?.metadata) ?? warehouseCodeOf(block.metadata),
          unitCode: unitCodeFromZw(
            metaString(order?.metadata, "zw_number") ?? metaString(block.metadata, "zw_number")
          ),
        },
        unitsRes.data
      );
      if (warehouseId) out.set(line.id, warehouseId);
    }
    return { success: true, data: out };
  }

  /**
   * forVariant for several variants at once: two reads in total instead of two
   * per variant. Every requested variant gets an entry, empty when it holds nothing.
   */
  static async forVariants(
    supabase: SupabaseClient,
    orgId: string,
    branchId: string,
    variantIds: string[]
  ): Promise<ServiceResult<Map<string, VariantWarehouseStock>>> {
    const out = new Map<string, VariantWarehouseStock>();
    if (variantIds.length === 0) return { success: true, data: out };
    const [stockRes, balanceRes] = await Promise.all([
      supabase
        .from("inventory_warehouse_stock")
        .select(
          "variant_id, quantity, unit_warehouses!inner(id, code, name, branch_warehouses!unit_warehouses_unit_id_fkey(code, name))"
        )
        .eq("organization_id", orgId)
        .eq("branch_id", branchId)
        .in("variant_id", variantIds),
      supabase
        .from("inventory_balances")
        .select("variant_id, on_hand_quantity")
        .eq("organization_id", orgId)
        .eq("branch_id", branchId)
        .in("variant_id", variantIds),
    ]);
    if (stockRes.error) return { success: false, error: stockRes.error.message };
    if (balanceRes.error) return { success: false, error: balanceRes.error.message };

    type Row = {
      variant_id: string;
      quantity: number | string;
      unit_warehouses: {
        id: string;
        code: string;
        name: string | null;
        branch_warehouses: { code: string; name: string | null } | null;
      };
    };
    const rowsByVariant = new Map<string, VariantWarehouseStock["rows"]>();
    for (const r of (stockRes.data ?? []) as unknown as Row[]) {
      const quantity = Number(r.quantity);
      if (quantity === 0) continue;
      const list = rowsByVariant.get(r.variant_id) ?? [];
      list.push({
        warehouseId: r.unit_warehouses.id,
        warehouseCode: r.unit_warehouses.code,
        warehouseName: r.unit_warehouses.name,
        unitCode: r.unit_warehouses.branch_warehouses?.code ?? "",
        unitName: r.unit_warehouses.branch_warehouses?.name ?? null,
        quantity,
      });
      rowsByVariant.set(r.variant_id, list);
    }
    const onHandByVariant = new Map<string, number>();
    for (const b of (balanceRes.data ?? []) as Array<{
      variant_id: string;
      on_hand_quantity: number | string;
    }>) {
      onHandByVariant.set(
        b.variant_id,
        (onHandByVariant.get(b.variant_id) ?? 0) + Number(b.on_hand_quantity)
      );
    }
    for (const variantId of variantIds) {
      const rows = (rowsByVariant.get(variantId) ?? []).sort(
        (a, b) =>
          a.unitCode.localeCompare(b.unitCode) || a.warehouseCode.localeCompare(b.warehouseCode)
      );
      const onHand = onHandByVariant.get(variantId) ?? 0;
      const booked = rows.reduce((sum, r) => sum + r.quantity, 0);
      out.set(variantId, { rows, onHand, withoutWarehouse: Math.max(0, onHand - booked) });
    }
    return { success: true, data: out };
  }

  /**
   * Zakładka Dostępność: what every branch of the organization holds of one
   * product, per magazyn (2026-12-09). Read through a SECURITY DEFINER function,
   * so anyone who may read stock in any branch sees the numbers of all of them,
   * and nothing else. Variants are summed.
   */
  static async productAvailability(
    supabase: SupabaseClient,
    orgId: string,
    productId: string
  ): Promise<ServiceResult<BranchAvailability[]>> {
    const { data, error } = await supabase.rpc("inventory_product_branch_availability", {
      p_org_id: orgId,
      p_product_id: productId,
    });
    if (error) return { success: false, error: error.message };
    type Row = {
      branch_id: string;
      branch_name: string | null;
      warehouse_id: string | null;
      warehouse_code: string | null;
      warehouse_name: string | null;
      unit_code: string | null;
      on_hand: number | string;
      reserved: number | string;
      blocked: number | string;
      available: number | string;
    };
    const byBranch = new Map<string, BranchAvailability>();
    for (const r of (data ?? []) as Row[]) {
      let branch = byBranch.get(r.branch_id);
      if (!branch) {
        branch = {
          branchId: r.branch_id,
          branchName: r.branch_name ?? "",
          onHand: 0,
          available: 0,
          reserved: 0,
          blocked: 0,
          warehouses: [],
          withoutWarehouse: 0,
        };
        byBranch.set(r.branch_id, branch);
      }
      const onHand = Number(r.on_hand);
      const reserved = Number(r.reserved);
      const available = Number(r.available);
      if (!r.warehouse_id) {
        branch.onHand += onHand;
        branch.reserved += reserved;
        branch.blocked += Number(r.blocked);
        branch.available += available;
        continue;
      }
      const existing = branch.warehouses.find((w) => w.warehouseId === r.warehouse_id);
      if (existing) {
        existing.onHand += onHand;
        existing.reserved += reserved;
        existing.available += available;
      } else {
        branch.warehouses.push({
          warehouseId: r.warehouse_id,
          warehouseCode: r.warehouse_code ?? "",
          warehouseName: r.warehouse_name,
          unitCode: r.unit_code ?? "",
          onHand,
          reserved,
          available,
        });
      }
    }
    const out = [...byBranch.values()];
    for (const branch of out) {
      const booked = branch.warehouses.reduce((sum, w) => sum + w.onHand, 0);
      branch.withoutWarehouse = Math.max(0, branch.onHand - booked);
      branch.warehouses.sort(
        (a, b) =>
          a.unitCode.localeCompare(b.unitCode) || a.warehouseCode.localeCompare(b.warehouseCode)
      );
    }
    out.sort((a, b) => a.branchName.localeCompare(b.branchName, "pl"));
    return { success: true, data: out };
  }

  /** What one magazyn of the branch holds of each given part (0 when nothing). */
  static async inWarehouse(
    supabase: SupabaseClient,
    orgId: string,
    branchId: string,
    warehouseId: string,
    variantIds: string[]
  ): Promise<ServiceResult<Record<string, number>>> {
    const out: Record<string, number> = Object.fromEntries(variantIds.map((id) => [id, 0]));
    if (variantIds.length === 0) return { success: true, data: out };
    const { data, error } = await supabase
      .from("inventory_warehouse_stock")
      .select("variant_id, quantity")
      .eq("organization_id", orgId)
      .eq("branch_id", branchId)
      .eq("warehouse_id", warehouseId)
      .in("variant_id", variantIds);
    if (error) return { success: false, error: error.message };
    for (const row of (data ?? []) as Array<{ variant_id: string; quantity: number | string }>) {
      out[row.variant_id] = Number(row.quantity);
    }
    return { success: true, data: out };
  }

  /**
   * The magazyny a products-list filter names: the chosen magazyny, or else
   * every magazyn of the chosen jednostki. Only magazyny of the branch count.
   * null when the filter names none.
   */
  static async resolveScope(
    supabase: SupabaseClient,
    orgId: string,
    branchId: string | null,
    unitIds: string[],
    warehouseIds: string[]
  ): Promise<ServiceResult<string[] | null>> {
    if (unitIds.length === 0 && warehouseIds.length === 0) return { success: true, data: null };
    let query = supabase
      .from("unit_warehouses")
      .select("id, unit_id")
      .eq("organization_id", orgId)
      .is("deleted_at", null);
    if (branchId) query = query.eq("branch_id", branchId);
    query = warehouseIds.length > 0 ? query.in("id", warehouseIds) : query.in("unit_id", unitIds);
    const { data, error } = await query;
    if (error) return { success: false, error: error.message };
    const rows = (data ?? []) as Array<{ id: string; unit_id: string }>;
    // Both chosen: the magazyny that are also in the chosen jednostki.
    const allowedUnits = new Set(unitIds);
    return {
      success: true,
      data: rows
        .filter(
          (r) => warehouseIds.length === 0 || unitIds.length === 0 || allowedUnits.has(r.unit_id)
        )
        .map((r) => r.id),
    };
  }

  /** How much of a part each magazyn of the branch holds, and what is not booked to one. */
  static async forVariant(
    supabase: SupabaseClient,
    orgId: string,
    branchId: string,
    variantId: string
  ): Promise<ServiceResult<VariantWarehouseStock>> {
    const [stockRes, balanceRes] = await Promise.all([
      supabase
        .from("inventory_warehouse_stock")
        .select(
          "quantity, unit_warehouses!inner(id, code, name, branch_warehouses!unit_warehouses_unit_id_fkey(code, name))"
        )
        .eq("organization_id", orgId)
        .eq("branch_id", branchId)
        .eq("variant_id", variantId),
      supabase
        .from("inventory_balances")
        .select("on_hand_quantity")
        .eq("organization_id", orgId)
        .eq("branch_id", branchId)
        .eq("variant_id", variantId),
    ]);
    if (stockRes.error) return { success: false, error: stockRes.error.message };
    if (balanceRes.error) return { success: false, error: balanceRes.error.message };

    type Row = {
      quantity: number | string;
      unit_warehouses: {
        id: string;
        code: string;
        name: string | null;
        branch_warehouses: { code: string; name: string | null } | null;
      };
    };
    const rows = ((stockRes.data ?? []) as unknown as Row[])
      .map((r) => ({
        warehouseId: r.unit_warehouses.id,
        warehouseCode: r.unit_warehouses.code,
        warehouseName: r.unit_warehouses.name,
        unitCode: r.unit_warehouses.branch_warehouses?.code ?? "",
        unitName: r.unit_warehouses.branch_warehouses?.name ?? null,
        quantity: Number(r.quantity),
      }))
      .filter((r) => r.quantity !== 0)
      .sort(
        (a, b) =>
          a.unitCode.localeCompare(b.unitCode) || a.warehouseCode.localeCompare(b.warehouseCode)
      );
    const onHand = ((balanceRes.data ?? []) as Array<{ on_hand_quantity: number | string }>).reduce(
      (sum, b) => sum + Number(b.on_hand_quantity),
      0
    );
    const booked = rows.reduce((sum, r) => sum + r.quantity, 0);
    return {
      success: true,
      data: { rows, onHand, withoutWarehouse: Math.max(0, onHand - booked) },
    };
  }
}
