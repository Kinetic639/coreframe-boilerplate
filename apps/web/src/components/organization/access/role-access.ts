import { levelsFromPermissions, appsForAccess } from "@repo/domain/access-levels";
import type { AccessMap } from "@repo/contracts/access-levels";
import { ROLE_TEMPLATES } from "@repo/contracts/access-levels";
import type { OrgRole } from "@/server/services/organization.service";

/** A role's levels: stored ones, or read back from its permission list. */
export function roleAccess(
  role: Pick<OrgRole, "access" | "extra_permissions" | "permission_slugs">
): {
  access: AccessMap;
  extra: string[];
  /** The role is a hand-picked list, its levels were read back. */
  custom: boolean;
} {
  if (role.access) {
    return { access: role.access, extra: role.extra_permissions ?? [], custom: false };
  }
  const read = levelsFromPermissions(role.permission_slugs ?? []);
  return { access: read.access, extra: read.extra, custom: true };
}

export function isOwnerRole(role: Pick<OrgRole, "is_basic" | "name">) {
  return role.is_basic && role.name === "org_owner";
}

/** Apps a role opens. The owner opens everything. */
export function roleApps(role: OrgRole): { erp: boolean; requests: boolean } {
  if (isOwnerRole(role)) return { erp: true, requests: true };
  const slugs = role.permission_slugs ?? [];
  if (!role.access && slugs.length) {
    return {
      erp: slugs.includes("app.erp.access"),
      requests: slugs.includes("module.helpdesk.access"),
    };
  }
  return appsForAccess(roleAccess(role).access);
}

const TEMPLATE_ORDER = new Map(ROLE_TEMPLATES.map((t, i) => [t.key, i]));

/**
 * Roles people can be given, in the order people expect: starter roles as
 * the plan lists them, then the organization's own by name. The system roles
 * (owner, old base role) are left out.
 */
export function givableRoles(roles: OrgRole[]): OrgRole[] {
  return roles
    .filter((r) => !r.deleted_at && !r.is_basic)
    .sort((a, b) => {
      const ta = a.template_key ? (TEMPLATE_ORDER.get(a.template_key) ?? 99) : 100;
      const tb = b.template_key ? (TEMPLATE_ORDER.get(b.template_key) ?? 99) : 100;
      return ta - tb || a.name.localeCompare(b.name, "pl");
    });
}

/** The role new people get when nobody picks one. */
export function defaultRole(roles: OrgRole[]): OrgRole | undefined {
  return roles.find((r) => r.template_key === "employee" && !r.deleted_at);
}
