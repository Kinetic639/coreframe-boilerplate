import { describe, expect, it } from "vitest";
import { ROLE_TEMPLATES } from "@repo/contracts/access-levels";
import {
  appsForAccess,
  changedModules,
  isAccessModuleInPlan,
  levelForPermission,
  levelsFromPermissions,
  permissionsBeyond,
  permissionsForAccess,
  summarizeAccess,
} from "../access-levels";

describe("levelsFromPermissions", () => {
  it("reads every starter role back to its levels and switches", () => {
    for (const t of ROLE_TEMPLATES) {
      const perms = permissionsForAccess(t.access, t.extra);
      const read = levelsFromPermissions(perms);
      expect(read.access).toEqual(t.access);
      expect(read.extra).toEqual([...t.extra].sort());
    }
  });

  it("keeps permissions the levels do not explain as extra", () => {
    const read = levelsFromPermissions([
      ...permissionsForAccess({ crm: "view" }),
      "warehouse.read",
    ]);
    expect(read.access).toEqual({ crm: "view" });
    expect(read.extra).toEqual(["warehouse.read"]);
  });
});

describe("summarizeAccess", () => {
  it("marks a module partial when it holds part of a higher level", () => {
    const perms = [...permissionsForAccess({ warehouse: "work" }), "warehouse.pricing.read"];
    const wh = summarizeAccess(perms).find((m) => m.module === "warehouse");
    expect(wh).toEqual({ module: "warehouse", level: "work", partial: true });
    const crm = summarizeAccess(perms).find((m) => m.module === "crm");
    expect(crm).toEqual({ module: "crm", level: null, partial: false });
  });
});

describe("apps, plans and changes", () => {
  it("knows which apps a role opens", () => {
    expect(appsForAccess({ helpdesk: "send" })).toEqual({ erp: false, requests: true });
    expect(appsForAccess({ crm: "view" })).toEqual({ erp: true, requests: false });
  });

  it("checks the plan module behind an access area", () => {
    const free = ["home", "organization-management", "support", "tools"];
    expect(isAccessModuleInPlan("warehouse", free)).toBe(false);
    expect(isAccessModuleInPlan("wdd_matcher", free)).toBe(true);
    expect(isAccessModuleInPlan("admin", free)).toBe(true);
    expect(isAccessModuleInPlan("helpdesk", null)).toBe(true);
  });

  it("lists changed modules", () => {
    expect(
      changedModules({ crm: "view", warehouse: "work" }, { crm: "work", warehouse: "work" })
    ).toEqual(["crm"]);
  });

  it("finds the level that gives a permission", () => {
    expect(levelForPermission("warehouse.products.manage")).toEqual({
      module: "warehouse",
      level: "manage",
    });
    expect(levelForPermission("nope.nope")).toBeNull();
  });

  it("finds permissions beyond what the giver holds, wildcards included", () => {
    expect(permissionsBeyond(["crm.read", "warehouse.read"], ["crm.*"])).toEqual([
      "warehouse.read",
    ]);
  });
});
