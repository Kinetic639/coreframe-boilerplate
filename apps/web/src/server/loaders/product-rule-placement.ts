import type { SupabaseClient } from "@supabase/supabase-js";
import { LocationFixedAssignmentsService } from "@/server/services/location-fixed-assignments.service";

/** The fixed place a location rule gives a product: its own rule or its group's. */
export type RulePlacement = {
  location: string;
  via: "product" | "group";
  groupName: string | null;
};

/**
 * The fixed place a location rule gives this product in the branch: a rule
 * for the product itself, else for its group or main group. Null when there
 * is none or it cannot be read (the card then simply shows no hint).
 */
export async function loadRulePlacement(
  supabase: SupabaseClient,
  orgId: string,
  branchId: string,
  productId: string
): Promise<RulePlacement | null> {
  const placements = await LocationFixedAssignmentsService.placementsForProducts(
    supabase,
    orgId,
    branchId,
    [productId]
  );
  const placement = placements.success ? placements.data[productId] : undefined;
  if (!placement) return null;
  const [locationResult, groupResult] = await Promise.all([
    supabase
      .from("warehouse_locations")
      .select("code, name")
      .eq("organization_id", orgId)
      .eq("id", placement.locationId)
      .is("deleted_at", null)
      .maybeSingle(),
    placement.groupId
      ? supabase
          .from("inventory_product_groups")
          .select("name")
          .eq("organization_id", orgId)
          .eq("id", placement.groupId)
          .maybeSingle()
      : Promise.resolve({ data: null, error: null }),
  ]);
  const location = locationResult.data as { code: string | null; name: string | null } | null;
  if (locationResult.error || !location) return null;
  const label =
    location.code && location.name
      ? `${location.code} · ${location.name}`
      : (location.code ?? location.name ?? "—");
  return {
    location: label,
    via: placement.via,
    groupName: (groupResult.data as { name: string } | null)?.name ?? null,
  };
}
