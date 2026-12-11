/**
 * Access levels → permissions. Mirrors the database function
 * role_permission_slugs_for_access (migration 20270112090000).
 */

import {
  ACCESS_MODULES,
  BASE_BUNDLE,
  ERP_BUNDLE,
  type AccessMap,
} from "@repo/contracts/access-levels";

/** Every permission a role with this access map and these extras holds. */
export function permissionsForAccess(access: AccessMap, extra: readonly string[] = []): string[] {
  const out = new Set<string>(BASE_BUNDLE);
  let erp = false;
  for (const mod of ACCESS_MODULES) {
    const levelKey = access[mod.key];
    if (!levelKey) continue;
    const level = mod.levels.find((l) => l.key === levelKey);
    if (!level) continue;
    if (mod.erp) erp = true;
    for (const l of mod.levels) {
      if (l.rank <= level.rank) l.adds.forEach((s) => out.add(s));
    }
  }
  if (erp) ERP_BUNDLE.forEach((s) => out.add(s));
  extra.forEach((s) => out.add(s));
  return [...out].sort();
}

export type { AccessMap };

type ModuleDef = (typeof ACCESS_MODULES)[number];

/** True when `held` holds every permission of `mod` up to and including `rank`. */
function coversRank(mod: ModuleDef, rank: number, held: ReadonlySet<string>): boolean {
  return mod.levels.filter((l) => l.rank <= rank).every((l) => l.adds.every((s) => held.has(s)));
}

/**
 * Reads levels back from a list of permissions: per module the highest level
 * whose permissions are all held. What the levels do not explain is returned
 * as `extra`. Used for roles saved as a hand-picked list and for people.
 */
export function levelsFromPermissions(perms: Iterable<string>): {
  access: AccessMap;
  extra: string[];
} {
  const held = new Set(perms);
  const access: AccessMap = {};
  for (const mod of ACCESS_MODULES) {
    let best: string | null = null;
    for (const level of [...mod.levels].sort((a, b) => a.rank - b.rank)) {
      if (coversRank(mod, level.rank, held)) best = level.key;
      else break;
    }
    if (best) access[mod.key] = best;
  }
  const explained = new Set(permissionsForAccess(access));
  const extra = [...held].filter((s) => !explained.has(s)).sort();
  return { access, extra };
}

export interface ModuleAccessSummary {
  module: ModuleDef["key"];
  /** Highest level fully held, or null. */
  level: string | null;
  /** Holds some permissions of the module above `level` (a custom mix). */
  partial: boolean;
}

/** Per module: which level a set of permissions amounts to. */
export function summarizeAccess(perms: Iterable<string>): ModuleAccessSummary[] {
  const held = new Set(perms);
  const { access } = levelsFromPermissions(held);
  const explained = new Set(permissionsForAccess(access));
  return ACCESS_MODULES.map((mod) => {
    const level = access[mod.key] ?? null;
    const rank = level ? (mod.levels.find((l) => l.key === level)?.rank ?? 0) : 0;
    const partial = mod.levels.some(
      (l) => l.rank > rank && l.adds.some((s) => held.has(s) && !explained.has(s))
    );
    return { module: mod.key, level, partial };
  });
}

/** The apps a role with these levels opens. */
export function appsForAccess(access: AccessMap): { erp: boolean; requests: boolean } {
  let erp = false;
  for (const mod of ACCESS_MODULES) if (access[mod.key] && mod.erp) erp = true;
  return { erp, requests: !!access.helpdesk };
}

/** Whether the organization's plan includes the module behind this access area. */
export function isAccessModuleInPlan(
  moduleKey: ModuleDef["key"],
  enabledModules: readonly string[] | null | undefined
): boolean {
  if (!enabledModules) return true;
  const mod = ACCESS_MODULES.find((m) => m.key === moduleKey);
  return !mod || enabledModules.includes(mod.planModule);
}

/** Modules whose level differs between two access maps. */
export function changedModules(before: AccessMap, after: AccessMap): ModuleDef["key"][] {
  return ACCESS_MODULES.filter((m) => (before[m.key] ?? null) !== (after[m.key] ?? null)).map(
    (m) => m.key
  );
}

/** The lowest module level that gives a permission, if a level gives it. */
export function levelForPermission(
  slug: string
): { module: ModuleDef["key"]; level: string } | null {
  for (const mod of ACCESS_MODULES) {
    const level = [...mod.levels]
      .sort((a, b) => a.rank - b.rank)
      .find((l) => l.adds.includes(slug));
    if (level) return { module: mod.key, level: level.key };
  }
  return null;
}

/** Whether `held` (expanded permissions, wildcards allowed) covers `slug`. */
export function holdsPermission(held: ReadonlySet<string>, slug: string): boolean {
  if (held.has(slug) || held.has("*")) return true;
  const parts = slug.split(".");
  for (let i = parts.length - 1; i > 0; i--) {
    if (held.has(`${parts.slice(0, i).join(".")}.*`)) return true;
  }
  return false;
}

/** Permissions of a role that the giver does not hold: giving it would hand out more. */
export function permissionsBeyond(roleSlugs: readonly string[], held: Iterable<string>): string[] {
  const set = new Set(held);
  return roleSlugs.filter((s) => !holdsPermission(set, s));
}
