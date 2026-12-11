"use client";

import { useCallback, useMemo } from "react";
import { useLocale, useTranslations } from "next-intl";
import { ACCESS_MODULES, ACCESS_TOGGLES, type AccessMap } from "@repo/contracts/access-levels";
import { isWildcard, permissionLabelKey } from "@/lib/permissions/permission-catalog";

/**
 * Names for modules, levels, switches and single permissions in the
 * person's language. Modules and levels come from the access-level manifest
 * (@repo/contracts/access-levels); single permissions from the catalog labels.
 */
export function useAccessLabels() {
  const locale = useLocale();
  const pl = locale !== "en";
  const tRoles = useTranslations("modules.organizationManagement.roles");

  const module = useCallback(
    (key: string) => {
      const mod = ACCESS_MODULES.find((m) => m.key === key);
      return mod ? (pl ? mod.namePl : mod.nameEn) : key;
    },
    [pl]
  );

  const level = useCallback(
    (moduleKey: string, levelKey: string | null | undefined) => {
      if (!levelKey) return null;
      const lvl = ACCESS_MODULES.find((m) => m.key === moduleKey)?.levels.find(
        (l) => l.key === levelKey
      );
      return lvl ? (pl ? lvl.namePl : lvl.nameEn) : levelKey;
    },
    [pl]
  );

  const levelDescription = useCallback(
    (moduleKey: string, levelKey: string) => {
      const lvl = ACCESS_MODULES.find((m) => m.key === moduleKey)?.levels.find(
        (l) => l.key === levelKey
      );
      return lvl ? (pl ? lvl.descPl : lvl.descEn) : "";
    },
    [pl]
  );

  const toggle = useCallback(
    (slug: string) => {
      const t = ACCESS_TOGGLES.find((x) => x.slug === slug);
      return t ? (pl ? t.namePl : t.nameEn) : null;
    },
    [pl]
  );

  const permission = useCallback(
    (slug: string) => {
      const key = `catalog.perms.${permissionLabelKey(slug)}`;
      if (tRoles.has(key as Parameters<typeof tRoles>[0]))
        return tRoles(key as Parameters<typeof tRoles>[0]);
      if (isWildcard(slug)) return tRoles("catalog.all");
      return toggle(slug) ?? slug;
    },
    [tRoles, toggle]
  );

  /** "Magazyn: Pracownik · CRM: Podgląd" */
  const summary = useCallback(
    (access: AccessMap) =>
      ACCESS_MODULES.filter((m) => access[m.key])
        .map((m) => `${module(m.key)}: ${level(m.key, access[m.key])}`)
        .join(" · "),
    [module, level]
  );

  return useMemo(
    () => ({ pl, module, level, levelDescription, toggle, permission, summary }),
    [pl, module, level, levelDescription, toggle, permission, summary]
  );
}
