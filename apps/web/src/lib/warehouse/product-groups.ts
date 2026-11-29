import type {
  InventoryProductGroupEffective,
  InventoryProductGroupField,
  InventoryProductGroupRow,
  InventoryProductGroupSettings,
} from "@/lib/warehouse/inventory-types";

/** Drops keys without a value so a subgroup inherits them from its main group. */
export function cleanGroupSettings(
  settings: InventoryProductGroupSettings
): InventoryProductGroupSettings {
  const result: InventoryProductGroupSettings = {};
  if (settings.default_product_type) result.default_product_type = settings.default_product_type;
  if (settings.default_unit_id) result.default_unit_id = settings.default_unit_id;
  if (typeof settings.require_supplier === "boolean")
    result.require_supplier = settings.require_supplier;
  return result;
}

/**
 * What a group gives its products: a subgroup takes the main group's settings
 * and fields and adds its own on top (its own value wins for a setting, its
 * own entry wins for a field).
 */
export function resolveProductGroup(
  groups: InventoryProductGroupRow[],
  groupId: string | null | undefined
): InventoryProductGroupEffective | null {
  if (!groupId) return null;
  const group = groups.find((item) => item.id === groupId);
  if (!group) return null;
  const main = group.parent_id ? groups.find((item) => item.id === group.parent_id) : null;

  const settings: InventoryProductGroupSettings = {
    ...cleanGroupSettings(main?.settings ?? {}),
    ...cleanGroupSettings(group.settings),
  };
  const fields = new Map<string, InventoryProductGroupField>();
  for (const field of main?.fields ?? []) fields.set(field.field_id, field);
  for (const field of group.fields) fields.set(field.field_id, field);

  return {
    group_id: group.id,
    main_group_id: main?.id ?? group.id,
    settings,
    fields: [...fields.values()],
  };
}
