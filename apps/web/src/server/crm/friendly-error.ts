import "server-only";

import { getTranslations } from "next-intl/server";
import { crmErrorCode } from "@/lib/crm/errors";

type Result = { success: true } | { success: false; error: string };

/**
 * Replaces a recognised database error of a CRM write with a message for the
 * user, in their language. Other results pass through unchanged.
 */
export async function friendlyCrmResult<T extends Result>(result: T | Promise<T>): Promise<T> {
  const value = await result;
  if (value.success || !("error" in value)) return value;
  const raw = value.error;
  const code = crmErrorCode(raw);
  if (!code) return value;
  console.error("[crm] write refused:", raw);
  try {
    const t = await getTranslations("modules.crm.errors.db");
    return { ...value, error: t(code) };
  } catch {
    return value;
  }
}
