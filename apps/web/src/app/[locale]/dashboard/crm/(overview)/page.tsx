import { redirect } from "@/i18n/navigation";
import { getLocale } from "next-intl/server";
import { toUnsafeI18nHref } from "@/lib/i18n/unsafe-href";

/**
 * The CRM has no overview of its own: its address opens the list of parties,
 * which checks access itself.
 */
export default async function CrmIndexPage() {
  const locale = await getLocale();
  return redirect({ href: toUnsafeI18nHref("/dashboard/crm/parties"), locale });
}
