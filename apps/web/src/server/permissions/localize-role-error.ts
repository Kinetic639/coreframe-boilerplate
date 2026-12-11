import "server-only";

import { getTranslations } from "next-intl/server";
import { roleErrorKey } from "@/lib/permissions/role-errors";

/**
 * Swap a role-guard error from the database for a message in the user's
 * language. Any other result is returned unchanged.
 */
export async function localizeRoleResult<T>(result: T): Promise<T> {
  const r = result as { success?: boolean; error?: string };
  if (r?.success !== false) return result;
  const key = roleErrorKey(r.error);
  if (!key) return result;
  const t = await getTranslations("modules.organizationManagement.roles.errors");
  return { ...r, error: t(key) } as T;
}
