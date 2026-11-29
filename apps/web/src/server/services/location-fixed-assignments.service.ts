import type { SupabaseClient } from "@supabase/supabase-js";

type ServiceResult<T> = { success: true; data: T } | { success: false; error: string };

/** A product with a fixed home location ("stałe miejsce"). */
export interface FixedAssignment {
  id: string;
  locationId: string;
  productId: string;
  productName: string | null;
  priority: number;
}

/** Where putaway should send a product, by its fixed location. */
export interface FixedPlacement {
  productId: string;
  locationId: string;
}

const RULE_COLUMNS =
  "id, destination_location_id, product_id, priority, inventory_products!inventory_putaway_rules_product_fk(name)" as const;

type RuleRow = {
  id: string;
  destination_location_id: string;
  product_id: string | null;
  priority: number;
  inventory_products: { name: string | null } | { name: string | null }[] | null;
};

function toAssignment(row: RuleRow): FixedAssignment {
  const product = Array.isArray(row.inventory_products)
    ? row.inventory_products[0]
    : row.inventory_products;
  return {
    id: row.id,
    locationId: row.destination_location_id,
    productId: row.product_id ?? "",
    productName: product?.name ?? null,
    priority: row.priority,
  };
}

/**
 * Fixed locations: products assigned to a home location, stored as putaway
 * rules (product -> destination location). Product groups join here once the
 * product groups land; a product rule then wins over a group rule.
 */
export class LocationFixedAssignmentsService {
  static async listForLocation(
    supabase: SupabaseClient,
    orgId: string,
    branchId: string,
    locationId: string
  ): Promise<ServiceResult<FixedAssignment[]>> {
    const { data, error } = await supabase
      .from("inventory_putaway_rules")
      .select(RULE_COLUMNS)
      .eq("organization_id", orgId)
      .eq("branch_id", branchId)
      .eq("destination_location_id", locationId)
      .eq("is_active", true)
      .is("deleted_at", null)
      .not("product_id", "is", null)
      .order("priority", { ascending: true });
    if (error) return { success: false, error: error.message };
    return { success: true, data: ((data ?? []) as unknown as RuleRow[]).map(toAssignment) };
  }

  /** Assigns products to a location. A product already assigned there is skipped. */
  static async assignProducts(
    supabase: SupabaseClient,
    orgId: string,
    branchId: string,
    locationId: string,
    productIds: string[],
    userId: string
  ): Promise<ServiceResult<{ added: number }>> {
    const unique = Array.from(new Set(productIds));
    if (unique.length === 0) return { success: true, data: { added: 0 } };

    const { data: existing, error: existingError } = await supabase
      .from("inventory_putaway_rules")
      .select("product_id")
      .eq("organization_id", orgId)
      .eq("branch_id", branchId)
      .eq("destination_location_id", locationId)
      .is("deleted_at", null)
      .in("product_id", unique);
    if (existingError) return { success: false, error: existingError.message };

    const taken = new Set(
      ((existing ?? []) as { product_id: string | null }[]).map((r) => r.product_id)
    );
    const rows = unique
      .filter((id) => !taken.has(id))
      .map((productId) => ({
        organization_id: orgId,
        branch_id: branchId,
        product_id: productId,
        destination_location_id: locationId,
        priority: 0,
        is_active: true,
        created_by: userId,
        updated_by: userId,
      }));
    if (rows.length === 0) return { success: true, data: { added: 0 } };

    const { error } = await supabase.from("inventory_putaway_rules").insert(rows);
    if (error) return { success: false, error: error.message };
    return { success: true, data: { added: rows.length } };
  }

  static async unassign(
    supabase: SupabaseClient,
    orgId: string,
    branchId: string,
    ruleId: string,
    userId: string
  ): Promise<ServiceResult<void>> {
    const { error } = await supabase
      .from("inventory_putaway_rules")
      .update({ deleted_at: new Date().toISOString(), updated_by: userId })
      .eq("id", ruleId)
      .eq("organization_id", orgId)
      .eq("branch_id", branchId)
      .is("deleted_at", null);
    if (error) return { success: false, error: error.message };
    return { success: true, data: undefined };
  }

  /**
   * The fixed location of each product, for putaway suggestions: the active
   * rule with the lowest priority, on a location that is not archived.
   */
  static async placementsForProducts(
    supabase: SupabaseClient,
    orgId: string,
    branchId: string,
    productIds: string[]
  ): Promise<ServiceResult<Record<string, FixedPlacement>>> {
    const unique = Array.from(new Set(productIds)).filter(Boolean);
    if (unique.length === 0) return { success: true, data: {} };

    const { data, error } = await supabase
      .from("inventory_putaway_rules")
      .select(
        "product_id, destination_location_id, priority, warehouse_locations!inventory_putaway_rules_destination_location_fk(deleted_at)"
      )
      .eq("organization_id", orgId)
      .eq("branch_id", branchId)
      .eq("is_active", true)
      .is("deleted_at", null)
      .in("product_id", unique)
      .order("priority", { ascending: true });
    if (error) return { success: false, error: error.message };

    const out: Record<string, FixedPlacement> = {};
    for (const row of (data ?? []) as unknown as Array<{
      product_id: string;
      destination_location_id: string;
      warehouse_locations: { deleted_at: string | null } | { deleted_at: string | null }[] | null;
    }>) {
      const location = Array.isArray(row.warehouse_locations)
        ? row.warehouse_locations[0]
        : row.warehouse_locations;
      if (!location || location.deleted_at) continue;
      if (!out[row.product_id]) {
        out[row.product_id] = {
          productId: row.product_id,
          locationId: row.destination_location_id,
        };
      }
    }
    return { success: true, data: out };
  }
}
