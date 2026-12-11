"use client";

import { useCallback } from "react";
import { useTranslations } from "next-intl";
import { isSystemRoleName } from "@/lib/permissions/role-errors";

/**
 * The two system roles are stored as org_owner and org_member; people see
 * them as "Właściciel" and "Członek (podstawowy)". Every other role keeps the
 * name its organization gave it.
 */
export function useRoleDisplayName() {
  const t = useTranslations("modules.organizationManagement.roles.systemRoles");
  return useCallback((name: string) => (isSystemRoleName(name) ? t(name) : name), [t]);
}
