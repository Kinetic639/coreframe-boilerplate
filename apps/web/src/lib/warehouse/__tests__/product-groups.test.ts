/**
 * @vitest-environment node
 */

import { describe, expect, it } from "vitest";
import {
  cleanGroupSettings,
  productGroupRequirementError,
  resolveProductGroup,
} from "../product-groups";
import type { InventoryProductGroupRow } from "../inventory-types";

function group(overrides: Partial<InventoryProductGroupRow>): InventoryProductGroupRow {
  return {
    id: "g",
    parent_id: null,
    name: "Grupa",
    description: null,
    color: null,
    sort_order: 0,
    settings: {},
    fields: [],
    product_count: 0,
    ...overrides,
  };
}

const MAIN = group({
  id: "main",
  name: "Materiały lakiernicze",
  settings: { default_product_type: "consumable", require_supplier: true, default_unit_id: "u-l" },
  fields: [
    { field_id: "f-color", is_required: true, sort_order: 0 },
    { field_id: "f-oe", is_required: false, sort_order: 1 },
  ],
});
const SUB = group({
  id: "sub",
  parent_id: "main",
  name: "spoza VGP",
  settings: { require_supplier: false },
  fields: [
    { field_id: "f-oe", is_required: true, sort_order: 0 },
    { field_id: "f-batch", is_required: false, sort_order: 1 },
  ],
});

describe("resolveProductGroup", () => {
  it("returns null for no group or an unknown group", () => {
    expect(resolveProductGroup([MAIN], null)).toBeNull();
    expect(resolveProductGroup([MAIN], "missing")).toBeNull();
  });

  it("gives a main group its own settings and fields", () => {
    expect(resolveProductGroup([MAIN, SUB], "main")).toEqual({
      group_id: "main",
      main_group_id: "main",
      settings: {
        default_product_type: "consumable",
        default_unit_id: "u-l",
        require_supplier: true,
      },
      fields: MAIN.fields,
    });
  });

  it("lets a subgroup inherit and override single settings and fields", () => {
    const effective = resolveProductGroup([MAIN, SUB], "sub");

    expect(effective?.main_group_id).toBe("main");
    expect(effective?.settings).toEqual({
      default_product_type: "consumable",
      default_unit_id: "u-l",
      require_supplier: false,
    });
    expect(effective?.fields).toEqual([
      { field_id: "f-color", is_required: true, sort_order: 0 },
      { field_id: "f-oe", is_required: true, sort_order: 0 },
      { field_id: "f-batch", is_required: false, sort_order: 1 },
    ]);
  });
});

describe("cleanGroupSettings", () => {
  it("drops empty keys so they are inherited", () => {
    expect(
      cleanGroupSettings({
        default_product_type: undefined,
        default_unit_id: "",
        require_supplier: false,
      })
    ).toEqual({ require_supplier: false });
  });
});

describe("productGroupRequirementError", () => {
  const effective = (
    settings: Record<string, unknown>,
    fields: Array<{ field_id: string; is_required: boolean }> = []
  ) => ({
    group_id: "g",
    main_group_id: "g",
    settings,
    fields: fields.map((field, index) => ({ ...field, sort_order: index })),
  });

  it("requires a supplier only when the group says so", () => {
    expect(
      productGroupRequirementError(effective({ require_supplier: true }), "Z VGP", {
        supplierCount: 0,
        filledFieldIds: [],
      })
    ).toBe("Grupa „Z VGP” wymaga dostawcy. Dodaj dostawcę z CRM.");
    expect(
      productGroupRequirementError(effective({ require_supplier: true }), "Z VGP", {
        supplierCount: 1,
        filledFieldIds: [],
      })
    ).toBeNull();
    expect(
      productGroupRequirementError(effective({}), "Z VGP", { supplierCount: 0, filledFieldIds: [] })
    ).toBeNull();
  });

  it("requires the group's required fields, not its optional ones", () => {
    const group = effective({}, [
      { field_id: "oe", is_required: true },
      { field_id: "fits", is_required: false },
    ]);
    expect(
      productGroupRequirementError(group, "Szyby", { supplierCount: 0, filledFieldIds: [] })
    ).toBe("Uzupełnij pola wymagane w grupie „Szyby”.");
    expect(
      productGroupRequirementError(group, "Szyby", { supplierCount: 0, filledFieldIds: ["oe"] })
    ).toBeNull();
  });
});
