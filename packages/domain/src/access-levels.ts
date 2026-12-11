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
