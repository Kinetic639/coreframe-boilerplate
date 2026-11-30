import type { SupabaseClient } from "@supabase/supabase-js";
import { LOCATION_KIND_ERRORS, type WarehouseLocationKind } from "@/lib/warehouse/location-kinds";

type ServiceResult<T> = { success: true; data: T } | { success: false; error: string };

const KIND_COLUMNS =
  "id, organization_id, name, icon_name, color, code_prefix, sort_order, is_hidden, seed_key" as const;

export interface LocationKindInput {
  name: string;
  icon_name: string;
  color: string | null;
  code_prefix: string | null;
}

function mapWriteError(error: { code?: string; message: string }): string {
  if (error.code === "23505") return LOCATION_KIND_ERRORS.NAME_TAKEN;
  if (error.code === "23503") return LOCATION_KIND_ERRORS.IN_USE;
  return error.message;
}

/**
 * Location kinds of an organisation (Settings → Lokalizacje → Rodzaje).
 * A kind is only how a location looks; it never changes stock behaviour.
 */
export class WarehouseLocationKindsService {
  /** How many live locations use each kind (all branches). */
  static async usageCounts(
    supabase: SupabaseClient,
    orgId: string
  ): Promise<ServiceResult<Record<string, number>>> {
    const { data, error } = await supabase
      .from("warehouse_locations")
      .select("kind_id")
      .eq("organization_id", orgId)
      .is("deleted_at", null)
      .not("kind_id", "is", null)
      .limit(20000);
    if (error) return { success: false, error: error.message };
    const out: Record<string, number> = {};
    for (const row of (data ?? []) as { kind_id: string }[]) {
      out[row.kind_id] = (out[row.kind_id] ?? 0) + 1;
    }
    return { success: true, data: out };
  }

  static async list(
    supabase: SupabaseClient,
    orgId: string
  ): Promise<ServiceResult<WarehouseLocationKind[]>> {
    const { data, error } = await supabase
      .from("warehouse_location_kinds")
      .select(KIND_COLUMNS)
      .eq("organization_id", orgId)
      .order("sort_order", { ascending: true })
      .order("name", { ascending: true });
    if (error) return { success: false, error: error.message };
    return { success: true, data: (data ?? []) as WarehouseLocationKind[] };
  }

  static async create(
    supabase: SupabaseClient,
    orgId: string,
    input: LocationKindInput,
    userId: string
  ): Promise<ServiceResult<WarehouseLocationKind>> {
    const { data: last } = await supabase
      .from("warehouse_location_kinds")
      .select("sort_order")
      .eq("organization_id", orgId)
      .order("sort_order", { ascending: false })
      .limit(1)
      .maybeSingle();
    const sortOrder = ((last as { sort_order: number } | null)?.sort_order ?? -1) + 1;

    const { data, error } = await supabase
      .from("warehouse_location_kinds")
      .insert({
        organization_id: orgId,
        name: input.name.trim(),
        icon_name: input.icon_name,
        color: input.color,
        code_prefix: input.code_prefix?.trim() || null,
        sort_order: sortOrder,
        created_by: userId,
        updated_by: userId,
      })
      .select(KIND_COLUMNS)
      .single();
    if (error) return { success: false, error: mapWriteError(error) };
    return { success: true, data: data as WarehouseLocationKind };
  }

  static async update(
    supabase: SupabaseClient,
    orgId: string,
    id: string,
    input: Partial<LocationKindInput> & { is_hidden?: boolean },
    userId: string
  ): Promise<ServiceResult<WarehouseLocationKind>> {
    const payload: Record<string, unknown> = { updated_by: userId };
    if (input.name !== undefined) payload.name = input.name.trim();
    if (input.icon_name !== undefined) payload.icon_name = input.icon_name;
    if (input.color !== undefined) payload.color = input.color;
    if (input.code_prefix !== undefined) payload.code_prefix = input.code_prefix?.trim() || null;
    if (input.is_hidden !== undefined) payload.is_hidden = input.is_hidden;

    const { data, error } = await supabase
      .from("warehouse_location_kinds")
      .update(payload)
      .eq("id", id)
      .eq("organization_id", orgId)
      .select(KIND_COLUMNS)
      .maybeSingle();
    if (error) return { success: false, error: mapWriteError(error) };
    if (!data) return { success: false, error: LOCATION_KIND_ERRORS.NOT_FOUND };
    return { success: true, data: data as WarehouseLocationKind };
  }

  /** Deletes a kind no location uses; a kind in use can only be hidden. */
  static async remove(
    supabase: SupabaseClient,
    orgId: string,
    id: string
  ): Promise<ServiceResult<void>> {
    const { count, error: countError } = await supabase
      .from("warehouse_locations")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", orgId)
      .eq("kind_id", id);
    if (countError) return { success: false, error: countError.message };
    if ((count ?? 0) > 0) return { success: false, error: LOCATION_KIND_ERRORS.IN_USE };

    const { error } = await supabase
      .from("warehouse_location_kinds")
      .delete()
      .eq("id", id)
      .eq("organization_id", orgId);
    if (error) return { success: false, error: mapWriteError(error) };
    return { success: true, data: undefined };
  }
}
