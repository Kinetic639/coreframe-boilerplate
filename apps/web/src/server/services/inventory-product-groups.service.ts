import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  InventoryProductGroupField,
  InventoryProductGroupRow,
  InventoryProductGroupSettings,
} from "@/lib/warehouse/inventory-types";
import { cleanGroupSettings } from "@/lib/warehouse/product-groups";

type ServiceResult<T> = { success: true; data: T } | { success: false; error: string };

type GroupDbRow = {
  id: string;
  parent_id: string | null;
  name: string;
  description: string | null;
  color: string | null;
  sort_order: number;
  settings: InventoryProductGroupSettings | null;
};

const GROUP_COLUMNS = "id, parent_id, name, description, color, sort_order, settings" as const;

/** Error codes PostgREST returns while the groups migration is not applied yet. */
const MISSING_SCHEMA_CODES = new Set(["42P01", "42703", "PGRST205", "PGRST204"]);

function isMissingSchema(error: { code?: string } | null | undefined) {
  return !!error?.code && MISSING_SCHEMA_CODES.has(error.code);
}

export type SaveProductGroupInput = {
  parent_id?: string | null;
  name: string;
  description?: string | null;
  color?: string | null;
  settings: InventoryProductGroupSettings;
  fields: Array<{ field_id: string; is_required: boolean }>;
};

function groupMessage(error: { code?: string; message: string }) {
  if (error.code === "23505") return "Grupa o tej nazwie już istnieje";
  if (error.message.includes("cannot have its own subgroups"))
    return "Podgrupa nie może mieć własnych podgrup";
  if (error.message.includes("cannot become a subgroup"))
    return "Grupa z podgrupami nie może zostać podgrupą";
  if (error.message.includes("Remove the subgroups first")) return "Najpierw usuń podgrupy";
  if (error.message.includes("Default unit not found")) return "Wybrana jednostka nie istnieje";
  if (error.message.includes("Product field not found")) return "Wybrane pole nie istnieje";
  return error.message;
}

export const InventoryProductGroupsService = {
  /** Groups of the organization with their fields and product counts. Empty before the migration. */
  async list(
    supabase: SupabaseClient,
    orgId: string
  ): Promise<ServiceResult<InventoryProductGroupRow[]>> {
    const [groupsResult, fieldsResult, productsResult] = await Promise.all([
      supabase
        .from("inventory_product_groups")
        .select(GROUP_COLUMNS)
        .eq("organization_id", orgId)
        .is("deleted_at", null)
        .order("sort_order", { ascending: true })
        .order("name", { ascending: true }),
      supabase
        .from("inventory_product_group_fields")
        .select("group_id, field_id, is_required, sort_order")
        .eq("organization_id", orgId)
        .order("sort_order", { ascending: true }),
      supabase
        .from("inventory_products")
        .select("group_id")
        .eq("organization_id", orgId)
        .is("deleted_at", null)
        .not("group_id", "is", null),
    ]);

    if (groupsResult.error) {
      if (isMissingSchema(groupsResult.error)) return { success: true, data: [] };
      return { success: false, error: groupsResult.error.message };
    }

    const fieldsByGroup = new Map<string, InventoryProductGroupField[]>();
    for (const row of (fieldsResult.data ?? []) as Array<
      InventoryProductGroupField & { group_id: string }
    >) {
      const list = fieldsByGroup.get(row.group_id) ?? [];
      list.push({
        field_id: row.field_id,
        is_required: row.is_required,
        sort_order: row.sort_order,
      });
      fieldsByGroup.set(row.group_id, list);
    }

    const counts = new Map<string, number>();
    for (const row of (productsResult.data ?? []) as Array<{ group_id: string }>) {
      counts.set(row.group_id, (counts.get(row.group_id) ?? 0) + 1);
    }

    return {
      success: true,
      data: ((groupsResult.data ?? []) as GroupDbRow[]).map((row) => ({
        id: row.id,
        parent_id: row.parent_id,
        name: row.name,
        description: row.description,
        color: row.color,
        sort_order: row.sort_order,
        settings: row.settings ?? {},
        fields: fieldsByGroup.get(row.id) ?? [],
        product_count: counts.get(row.id) ?? 0,
      })),
    };
  },

  async create(
    supabase: SupabaseClient,
    orgId: string,
    input: SaveProductGroupInput,
    userId: string
  ): Promise<ServiceResult<{ id: string }>> {
    const { data, error } = await supabase
      .from("inventory_product_groups")
      .insert({
        organization_id: orgId,
        parent_id: input.parent_id ?? null,
        name: input.name.trim(),
        description: input.description?.trim() || null,
        color: input.color || null,
        settings: cleanGroupSettings(input.settings),
        created_by: userId,
        updated_by: userId,
      })
      .select("id")
      .single();
    if (error) return { success: false, error: groupMessage(error) };

    const id = (data as { id: string }).id;
    const fields = await InventoryProductGroupsService.replaceFields(
      supabase,
      orgId,
      id,
      input.fields,
      userId
    );
    if (!fields.success) return fields;
    return { success: true, data: { id } };
  },

  async update(
    supabase: SupabaseClient,
    orgId: string,
    id: string,
    input: Omit<SaveProductGroupInput, "parent_id">,
    userId: string
  ): Promise<ServiceResult<{ id: string }>> {
    const { data, error } = await supabase
      .from("inventory_product_groups")
      .update({
        name: input.name.trim(),
        description: input.description?.trim() || null,
        color: input.color || null,
        settings: cleanGroupSettings(input.settings),
        updated_by: userId,
      })
      .eq("id", id)
      .eq("organization_id", orgId)
      .is("deleted_at", null)
      .select("id")
      .maybeSingle();
    if (error) return { success: false, error: groupMessage(error) };
    if (!data) return { success: false, error: "Nie znaleziono grupy" };

    const fields = await InventoryProductGroupsService.replaceFields(
      supabase,
      orgId,
      id,
      input.fields,
      userId
    );
    if (!fields.success) return fields;
    return { success: true, data: { id } };
  },

  /** Removes a group (kept in history). Its products stay without a group. */
  async archive(
    supabase: SupabaseClient,
    orgId: string,
    id: string,
    userId: string
  ): Promise<ServiceResult<{ id: string }>> {
    const { data, error } = await supabase
      .from("inventory_product_groups")
      .update({ deleted_at: new Date().toISOString(), deleted_by: userId, updated_by: userId })
      .eq("id", id)
      .eq("organization_id", orgId)
      .is("deleted_at", null)
      .select("id")
      .maybeSingle();
    if (error) return { success: false, error: groupMessage(error) };
    if (!data) return { success: false, error: "Nie znaleziono grupy" };
    return { success: true, data: { id } };
  },

  async replaceFields(
    supabase: SupabaseClient,
    orgId: string,
    groupId: string,
    fields: Array<{ field_id: string; is_required: boolean }>,
    userId: string
  ): Promise<ServiceResult<null>> {
    const unique = [...new Map(fields.map((field) => [field.field_id, field])).values()];
    const { error: deleteError } = await supabase
      .from("inventory_product_group_fields")
      .delete()
      .eq("organization_id", orgId)
      .eq("group_id", groupId);
    if (deleteError) return { success: false, error: groupMessage(deleteError) };
    if (unique.length === 0) return { success: true, data: null };

    const { error } = await supabase.from("inventory_product_group_fields").insert(
      unique.map((field, index) => ({
        organization_id: orgId,
        group_id: groupId,
        field_id: field.field_id,
        is_required: field.is_required,
        sort_order: index,
        created_by: userId,
      }))
    );
    if (error) return { success: false, error: groupMessage(error) };
    return { success: true, data: null };
  },

  /** The product's group id, or null (also before the migration is applied). */
  async getProductGroupId(
    supabase: SupabaseClient,
    orgId: string,
    productId: string
  ): Promise<string | null> {
    const { data, error } = await supabase
      .from("inventory_products")
      .select("group_id")
      .eq("organization_id", orgId)
      .eq("id", productId)
      .maybeSingle();
    if (error || !data) return null;
    return (data as { group_id: string | null }).group_id ?? null;
  },

  /** "Main group / subgroup" (or just the group's name) for the card, null without a group. */
  async getGroupPath(
    supabase: SupabaseClient,
    orgId: string,
    groupId: string | null
  ): Promise<string | null> {
    if (!groupId) return null;
    const { data, error } = await supabase
      .from("inventory_product_groups")
      .select("name, parent_id")
      .eq("organization_id", orgId)
      .eq("id", groupId)
      .maybeSingle();
    if (error || !data) return null;
    const group = data as { name: string; parent_id: string | null };
    if (!group.parent_id) return group.name;
    const parent = await supabase
      .from("inventory_product_groups")
      .select("name")
      .eq("organization_id", orgId)
      .eq("id", group.parent_id)
      .maybeSingle();
    const parentName = (parent.data as { name: string } | null)?.name;
    return parentName ? `${parentName} / ${group.name}` : group.name;
  },

  async setProductGroup(
    supabase: SupabaseClient,
    orgId: string,
    productId: string,
    groupId: string | null,
    userId: string
  ): Promise<ServiceResult<{ previous_group_id: string | null }>> {
    const previous = await InventoryProductGroupsService.getProductGroupId(
      supabase,
      orgId,
      productId
    );
    const { data, error } = await supabase
      .from("inventory_products")
      .update({ group_id: groupId, updated_by: userId })
      .eq("organization_id", orgId)
      .eq("id", productId)
      .is("deleted_at", null)
      .select("id")
      .maybeSingle();
    if (error) {
      if (error.message.includes("Group not found"))
        return { success: false, error: "Wybrana grupa nie istnieje" };
      return { success: false, error: error.message };
    }
    if (!data) return { success: false, error: "Nie znaleziono produktu" };
    return { success: true, data: { previous_group_id: previous } };
  },
};
