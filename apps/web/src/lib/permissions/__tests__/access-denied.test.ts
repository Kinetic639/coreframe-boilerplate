import { describe, expect, it } from "vitest";
import { accessModuleForPlanModule, levelForDeniedReason } from "../access-denied";

describe("levelForDeniedReason", () => {
  it("finds the level behind a reason", () => {
    expect(levelForDeniedReason("warehouse_audits_manage")).toEqual({
      slug: "warehouse.audits.manage",
      module: "warehouse",
      level: "manage",
    });
    expect(levelForDeniedReason("members_read_required")).toMatchObject({ module: "admin" });
    expect(levelForDeniedReason("crm_read_required")).toMatchObject({
      module: "crm",
      level: "view",
    });
  });

  it("returns null for unknown reasons", () => {
    expect(levelForDeniedReason("something_else")).toBeNull();
    expect(levelForDeniedReason(undefined)).toBeNull();
  });

  it("maps plan modules to access areas", () => {
    expect(accessModuleForPlanModule("help-desk")).toBe("helpdesk");
    expect(accessModuleForPlanModule("nope")).toBeNull();
  });
});
