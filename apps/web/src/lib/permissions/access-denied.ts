import { ACCESS_MODULES } from "@repo/contracts/access-levels";
import { levelForPermission } from "@repo/domain/access-levels";

/**
 * Reads the permission behind an access-denied reason such as
 * "warehouse_products_read" or "members_read_required" and the module level
 * that gives it. Unknown reasons return null.
 */
export function levelForDeniedReason(
  reason: string | null | undefined
): { slug: string; module: string; level: string } | null {
  if (!reason) return null;
  const key = reason.replace(/_required$/, "");
  const norm = (s: string) => s.replace(/[.-]/g, "_");
  for (const mod of ACCESS_MODULES) {
    for (const lvl of mod.levels) {
      for (const slug of lvl.adds) {
        if (norm(slug) === key) {
          const found = levelForPermission(slug);
          if (found) return { slug, ...found };
        }
      }
    }
  }
  return null;
}

/** The access area behind a plan module, e.g. "help-desk" → "helpdesk". */
export function accessModuleForPlanModule(planModule: string | null | undefined) {
  if (!planModule) return null;
  return ACCESS_MODULES.find((m) => m.planModule === planModule)?.key ?? null;
}
