import type { SupabaseClient } from "@supabase/supabase-js";

type ServiceResult<T> = { success: true; data: T } | { success: false; error: string };

/** A product or product group with a fixed home location ("stałe miejsce"). */
export interface FixedAssignment {
  id: string;
  locationId: string;
  target: "product" | "group";
  /** Set when target is "product". */
  productId: string | null;
  productName: string | null;
  /** Set when target is "group". */
  groupId: string | null;
  groupName: string | null;
  priority: number;
}

/** Where putaway should send a product, by its fixed location. */
export interface FixedPlacement {
  productId: string;
  locationId: string;
  /** Whose rule it is: the product's own, or its group's (or the main group's). */
  via: "product" | "group";
  /** With via "group": the group whose rule applies. */
  groupId?: string;
}

const RULE_COLUMNS =
  "id, destination_location_id, product_id, group_id, priority, inventory_products!inventory_putaway_rules_product_fk(name), inventory_product_groups!inventory_putaway_rules_group_fk(name)" as const;

type Named = { name: string | null } | { name: string | null }[] | null;

/** A putaway rule row with its product and group names (PostgREST or warehouse_locations_view). */
export type RuleRow = {
  id: string;
  destination_location_id: string;
  product_id: string | null;
  group_id: string | null;
  priority: number;
  inventory_products: Named;
  inventory_product_groups: Named;
};

const one = <T>(v: T | T[] | null): T | null => (Array.isArray(v) ? (v[0] ?? null) : v);

export function toAssignment(row: RuleRow): FixedAssignment {
  return {
    id: row.id,
    locationId: row.destination_location_id,
    target: row.group_id ? "group" : "product",
    productId: row.product_id,
    productName: one(row.inventory_products)?.name ?? null,
    groupId: row.group_id,
    groupName: one(row.inventory_product_groups)?.name ?? null,
    priority: row.priority,
  };
}

type PlacementRow = {
  product_id: string | null;
  group_id: string | null;
  destination_location_id: string;
  warehouse_locations: { deleted_at: string | null } | { deleted_at: string | null }[] | null;
};

const PLACEMENT_COLUMNS =
  "product_id, group_id, destination_location_id, priority, warehouse_locations!inventory_putaway_rules_destination_location_fk(deleted_at)" as const;

/**
 * Fixed locations: products assigned to a home location, stored as putaway
 * rules (product -> destination location). Product groups join here once the
 * product groups land; a product rule then wins over a group rule.
 */
export class LocationFixedAssignmentsService {
  /** Product groups to pick from (id, name, parent). Empty before the groups migration. */
  static async listGroupOptions(
    supabase: SupabaseClient,
    orgId: string
  ): Promise<ServiceResult<{ id: string; name: string; parent_id: string | null }[]>> {
    const { data, error } = await supabase
      .from("inventory_product_groups")
      .select("id, name, parent_id")
      .eq("organization_id", orgId)
      .is("deleted_at", null)
      .order("sort_order", { ascending: true })
      .order("name", { ascending: true });
    if (error) {
      if (error.code === "42P01" || error.code === "PGRST205") return { success: true, data: [] };
      return { success: false, error: error.message };
    }
    return {
      success: true,
      data: (data ?? []) as { id: string; name: string; parent_id: string | null }[],
    };
  }

  /** Every fixed assignment of a branch, in one query (the locations page reads them up front). */
  static async listForBranch(
    supabase: SupabaseClient,
    orgId: string,
    branchId: string
  ): Promise<ServiceResult<FixedAssignment[]>> {
    const { data, error } = await supabase
      .from("inventory_putaway_rules")
      .select(RULE_COLUMNS)
      .eq("organization_id", orgId)
      .eq("branch_id", branchId)
      .eq("is_active", true)
      .is("deleted_at", null)
      .or("product_id.not.is.null,group_id.not.is.null")
      .order("priority", { ascending: true });
    if (error) {
      if (error.code === "42P01" || error.code === "PGRST205") return { success: true, data: [] };
      return { success: false, error: error.message };
    }
    return { success: true, data: ((data ?? []) as unknown as RuleRow[]).map(toAssignment) };
  }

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
      .or("product_id.not.is.null,group_id.not.is.null")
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

  /** Assigns product groups to a location. A group already assigned there is skipped. */
  static async assignGroups(
    supabase: SupabaseClient,
    orgId: string,
    branchId: string,
    locationId: string,
    groupIds: string[],
    userId: string
  ): Promise<ServiceResult<{ added: number }>> {
    const unique = Array.from(new Set(groupIds));
    if (unique.length === 0) return { success: true, data: { added: 0 } };

    const { data: existing, error: existingError } = await supabase
      .from("inventory_putaway_rules")
      .select("group_id")
      .eq("organization_id", orgId)
      .eq("branch_id", branchId)
      .eq("destination_location_id", locationId)
      .is("deleted_at", null)
      .in("group_id", unique);
    if (existingError) return { success: false, error: existingError.message };

    const taken = new Set(
      ((existing ?? []) as { group_id: string | null }[]).map((r) => r.group_id)
    );
    const rows = unique
      .filter((id) => !taken.has(id))
      .map((groupId) => ({
        organization_id: orgId,
        branch_id: branchId,
        group_id: groupId,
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
   * The fixed location of each product, for putaway suggestions. A rule for
   * the product wins; otherwise a rule for its group; otherwise a rule for the
   * main group above it. Within one level the lowest priority wins, and rules
   * on archived locations are skipped.
   */
  static async placementsForProducts(
    supabase: SupabaseClient,
    orgId: string,
    branchId: string,
    productIds: string[]
  ): Promise<ServiceResult<Record<string, FixedPlacement>>> {
    const unique = Array.from(new Set(productIds)).filter(Boolean);
    if (unique.length === 0) return { success: true, data: {} };

    const usable = (row: PlacementRow) => {
      const location = one(row.warehouse_locations);
      return !!location && !location.deleted_at;
    };

    const { data, error } = await supabase
      .from("inventory_putaway_rules")
      .select(PLACEMENT_COLUMNS)
      .eq("organization_id", orgId)
      .eq("branch_id", branchId)
      .eq("is_active", true)
      .is("deleted_at", null)
      .in("product_id", unique)
      .order("priority", { ascending: true });
    if (error) return { success: false, error: error.message };

    const out: Record<string, FixedPlacement> = {};
    for (const row of (data ?? []) as unknown as PlacementRow[]) {
      if (!row.product_id || !usable(row) || out[row.product_id]) continue;
      out[row.product_id] = {
        productId: row.product_id,
        locationId: row.destination_location_id,
        via: "product",
      };
    }

    const missing = unique.filter((id) => !out[id]);
    if (missing.length === 0) return { success: true, data: out };

    // Group rules for the products without a product rule.
    const { data: products, error: productsError } = await supabase
      .from("inventory_products")
      .select("id, group_id")
      .eq("organization_id", orgId)
      .in("id", missing);
    if (productsError) return { success: false, error: productsError.message };
    const groupOf = new Map<string, string>();
    for (const p of (products ?? []) as { id: string; group_id: string | null }[]) {
      if (p.group_id) groupOf.set(p.id, p.group_id);
    }
    if (groupOf.size === 0) return { success: true, data: out };

    const { data: groups, error: groupsError } = await supabase
      .from("inventory_product_groups")
      .select("id, parent_id")
      .eq("organization_id", orgId)
      .is("deleted_at", null)
      .in("id", Array.from(new Set(groupOf.values())));
    if (groupsError) return { success: false, error: groupsError.message };
    const parentOf = new Map<string, string | null>();
    for (const g of (groups ?? []) as { id: string; parent_id: string | null }[]) {
      parentOf.set(g.id, g.parent_id);
    }

    const candidateGroups = new Set<string>();
    for (const [id, parent] of parentOf) {
      candidateGroups.add(id);
      if (parent) candidateGroups.add(parent);
    }
    if (candidateGroups.size === 0) return { success: true, data: out };

    const { data: groupRules, error: groupRulesError } = await supabase
      .from("inventory_putaway_rules")
      .select(PLACEMENT_COLUMNS)
      .eq("organization_id", orgId)
      .eq("branch_id", branchId)
      .eq("is_active", true)
      .is("deleted_at", null)
      .in("group_id", Array.from(candidateGroups))
      .order("priority", { ascending: true });
    if (groupRulesError) return { success: false, error: groupRulesError.message };

    const locationOfGroup = new Map<string, string>();
    for (const row of (groupRules ?? []) as unknown as PlacementRow[]) {
      if (!row.group_id || !usable(row) || locationOfGroup.has(row.group_id)) continue;
      locationOfGroup.set(row.group_id, row.destination_location_id);
    }

    for (const productId of missing) {
      const groupId = groupOf.get(productId);
      // A soft-deleted group is not in parentOf, so it gives no suggestion.
      if (!groupId || !parentOf.has(groupId)) continue;
      const parentId = parentOf.get(groupId) ?? null;
      const ruleGroup = locationOfGroup.has(groupId)
        ? groupId
        : parentId && locationOfGroup.has(parentId)
          ? parentId
          : null;
      if (ruleGroup) {
        out[productId] = {
          productId,
          locationId: locationOfGroup.get(ruleGroup)!,
          via: "group",
          groupId: ruleGroup,
        };
      }
    }
    return { success: true, data: out };
  }

  /**
   * Locations that take only their assigned products ("tylko przypisane"),
   * each with which of `productIds` it takes: assigned directly, through the
   * product's group, or through that group's main group.
   */
  static async onlyAssignedAllowance(
    supabase: SupabaseClient,
    orgId: string,
    branchId: string,
    productIds: string[]
  ): Promise<ServiceResult<Record<string, string[]>>> {
    const { data: locations, error } = await supabase
      .from("warehouse_locations")
      .select("id")
      .eq("organization_id", orgId)
      .eq("branch_id", branchId)
      .eq("purpose", "fixed")
      .eq("only_assigned_items", true)
      .is("deleted_at", null);
    if (error) return { success: false, error: error.message };
    const ids = ((locations ?? []) as { id: string }[]).map((l) => l.id);
    if (ids.length === 0) return { success: true, data: {} };

    const unique = Array.from(new Set(productIds)).filter(Boolean);
    const [rulesResult, productsResult] = await Promise.all([
      supabase
        .from("inventory_putaway_rules")
        .select("destination_location_id, product_id, group_id")
        .eq("organization_id", orgId)
        .eq("branch_id", branchId)
        .eq("is_active", true)
        .is("deleted_at", null)
        .in("destination_location_id", ids),
      unique.length
        ? supabase
            .from("inventory_products")
            .select("id, group_id")
            .eq("organization_id", orgId)
            .in("id", unique)
        : Promise.resolve({ data: [], error: null }),
    ]);
    if (rulesResult.error) return { success: false, error: rulesResult.error.message };
    if (productsResult.error) return { success: false, error: productsResult.error.message };

    const groupOf = new Map<string, string>();
    for (const p of (productsResult.data ?? []) as { id: string; group_id: string | null }[]) {
      if (p.group_id) groupOf.set(p.id, p.group_id);
    }
    const parentOf = new Map<string, string | null>();
    if (groupOf.size) {
      const { data: groups, error: groupsError } = await supabase
        .from("inventory_product_groups")
        .select("id, parent_id")
        .eq("organization_id", orgId)
        .is("deleted_at", null)
        .in("id", Array.from(new Set(groupOf.values())));
      if (groupsError) return { success: false, error: groupsError.message };
      for (const g of (groups ?? []) as { id: string; parent_id: string | null }[]) {
        parentOf.set(g.id, g.parent_id);
      }
    }

    const out: Record<string, string[]> = Object.fromEntries(ids.map((id) => [id, []]));
    const rules = (rulesResult.data ?? []) as {
      destination_location_id: string;
      product_id: string | null;
      group_id: string | null;
    }[];
    for (const productId of unique) {
      const groupId = groupOf.get(productId);
      const groups = new Set<string>();
      if (groupId && parentOf.has(groupId)) {
        groups.add(groupId);
        const parent = parentOf.get(groupId);
        if (parent) groups.add(parent);
      }
      for (const rule of rules) {
        const takes =
          rule.product_id === productId || (!!rule.group_id && groups.has(rule.group_id));
        if (takes && !out[rule.destination_location_id].includes(productId)) {
          out[rule.destination_location_id].push(productId);
        }
      }
    }
    return { success: true, data: out };
  }

  /** Products to assign, by name or SKU (at most 20). */
  static async searchProducts(
    supabase: SupabaseClient,
    orgId: string,
    query: string
  ): Promise<ServiceResult<{ id: string; name: string; sku: string | null }[]>> {
    const q = query
      .trim()
      .replace(/[%_,()]/g, " ")
      .trim();
    if (q.length < 2) return { success: true, data: [] };
    const [byName, bySku] = await Promise.all([
      supabase
        .from("inventory_products")
        .select("id, name, inventory_variants!inventory_variants_product_fk(sku)")
        .eq("organization_id", orgId)
        .is("deleted_at", null)
        .ilike("name", `%${q}%`)
        .order("name", { ascending: true })
        .limit(20),
      supabase
        .from("inventory_variants")
        .select(
          "sku, product_id, inventory_products!inventory_variants_product_fk!inner(id, name, deleted_at)"
        )
        .eq("organization_id", orgId)
        .is("inventory_products.deleted_at", null)
        .is("deleted_at", null)
        .ilike("sku", `%${q}%`)
        .limit(20),
    ]);
    if (byName.error) return { success: false, error: byName.error.message };
    if (bySku.error) return { success: false, error: bySku.error.message };
    const out = new Map<string, { id: string; name: string; sku: string | null }>();
    for (const row of (bySku.data ?? []) as unknown as {
      sku: string | null;
      inventory_products: { id: string; name: string } | { id: string; name: string }[];
    }[]) {
      const product = one(row.inventory_products);
      if (product) out.set(product.id, { id: product.id, name: product.name, sku: row.sku });
    }
    for (const row of (byName.data ?? []) as unknown as {
      id: string;
      name: string;
      inventory_variants: { sku: string | null }[] | null;
    }[]) {
      if (!out.has(row.id)) {
        out.set(row.id, {
          id: row.id,
          name: row.name,
          sku: row.inventory_variants?.[0]?.sku ?? null,
        });
      }
    }
    return { success: true, data: [...out.values()].slice(0, 20) };
  }
}
