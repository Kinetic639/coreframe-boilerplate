import { describe, expect, it } from "vitest";

import type { WarehouseLocation } from "@/lib/warehouse/location-tree";
import {
  archiveErrorMessage,
  duplicateCodeMessage,
  LOCATION_ARCHIVE_ERRORS,
  LOCATION_CODE_TAKEN,
  LOCATION_CODE_TAKEN_SAME_PARENT,
} from "@/lib/warehouse/location-errors";
import { LocationRole, type LogicalLocation } from "../../_ambra/types";
import {
  ambraLocationToCreateInput,
  ambraLocationToUpdateInput,
  warehouseLocationsToAmbra,
} from "../warehouse-location-adapter";

function stored(overrides: Partial<WarehouseLocation> = {}): WarehouseLocation {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    organization_id: "org",
    branch_id: "branch",
    name: "Regał 1",
    code: "R01",
    description: null,
    icon_name: "Server",
    color: "#60A5FA",
    parent_id: null,
    group_id: null,
    inherit_group_color: false,
    inherit_parent_color: false,
    physical_width_m: 1.2,
    physical_depth_m: 0.8,
    physical_height_m: 2,
    physical_elevation_start_m: null,
    weight_capacity_kg: null,
    elevation_level: 1,
    map_role: "logical",
    storage_mode: "rack",
    allow_top_storage: false,
    can_store_inventory: false,
    purpose: "standard",
    level: 0,
    sort_order: 0,
    qr_code: "qr",
    created_by: null,
    updated_by: null,
    created_at: "2026-11-01T00:00:00Z",
    updated_at: "2026-11-01T00:00:00Z",
    deleted_at: null,
    ...overrides,
  } as WarehouseLocation;
}

function formLocation(overrides: Partial<LogicalLocation> = {}): LogicalLocation {
  return {
    id: "l-new",
    branchId: "branch",
    code: "A-01",
    name: "Strefa A",
    parentId: null,
    role: LocationRole.ZONE,
    capabilities: {
      canStoreInventory: false,
      canReceive: false,
      canPick: false,
      canShip: false,
      canReserve: false,
      isVirtual: false,
      isTemporary: false,
    },
    status: "active",
    pathCode: "",
    pathName: "",
    createdAt: "",
    updatedAt: "",
    ...overrides,
  } as LogicalLocation;
}

describe("ambraLocationToCreateInput", () => {
  it("keeps the chosen type, stock policy and dimensions", () => {
    const input = ambraLocationToCreateInput(
      formLocation({
        physicalKind: "zone",
        stockPolicy: "none",
        physicalMetadata: { width: 250, height: 0, depth: 120, weightCapacity: 500 },
      })
    );
    expect(input.storage_mode).toBe("zone");
    expect(input.can_store_inventory).toBe(false);
    expect(input.physical_width_m).toBe(2.5);
    expect(input.physical_height_m).toBeNull();
    expect(input.physical_depth_m).toBe(1.2);
    expect(input.weight_capacity_kg).toBe(500);
  });

  it("saves the code exactly as typed, only trimmed", () => {
    expect(ambraLocationToCreateInput(formLocation({ code: "  A.01.02  " })).code).toBe("A.01.02");
    expect(ambraLocationToCreateInput(formLocation({ code: "   " })).code).toBeNull();
  });
});

describe("ambraLocationToUpdateInput", () => {
  it("writes nothing when the form sends the stored values back", () => {
    const location = stored();
    const [form] = warehouseLocationsToAmbra([location]);
    expect(ambraLocationToUpdateInput({ ...form, id: location.id }, location)).toEqual({
      id: location.id,
    });
  });

  it("keeps a custom colour the form only showed", () => {
    const location = stored({ color: "#123456" });
    const [form] = warehouseLocationsToAmbra([location]);
    expect(ambraLocationToUpdateInput({ ...form, id: location.id }, location)).toEqual({
      id: location.id,
    });
  });

  it("never resets a map role the map editor set", () => {
    const location = stored({ map_role: "top_down_unit" });
    const [form] = warehouseLocationsToAmbra([location]);
    const input = ambraLocationToUpdateInput(
      { ...form, id: location.id, physicalKind: "shelf" },
      location
    );
    expect(input.storage_mode).toBe("shelf");
    expect(input).not.toHaveProperty("map_role");
  });

  it("writes only the changed fields", () => {
    const location = stored();
    const [form] = warehouseLocationsToAmbra([location]);
    const input = ambraLocationToUpdateInput(
      { ...form, id: location.id, name: "Regał 1A", stockPolicy: "stockable" },
      location
    );
    expect(input).toEqual({
      id: location.id,
      name: "Regał 1A",
      can_store_inventory: true,
      allow_top_storage: true,
    });
  });
});

describe("location error texts", () => {
  it("turns an archive refusal into its stable text", () => {
    expect(archiveErrorMessage("ERROR: LOCATION_HAS_STOCK (P0001)")).toBe(
      LOCATION_ARCHIVE_ERRORS.LOCATION_HAS_STOCK
    );
    expect(archiveErrorMessage("LOCATION_IS_RECEIVING")).toBe(
      LOCATION_ARCHIVE_ERRORS.LOCATION_IS_RECEIVING
    );
    expect(archiveErrorMessage("something else")).toBe("something else");
  });

  it("names the branch-wide code index when it refuses", () => {
    expect(
      duplicateCodeMessage({ message: 'violates unique constraint "wl_code_unique_in_branch_idx"' })
    ).toBe(LOCATION_CODE_TAKEN);
    expect(duplicateCodeMessage({ message: "wl_code_unique_in_parent_scope_idx" })).toBe(
      LOCATION_CODE_TAKEN_SAME_PARENT
    );
  });
});
