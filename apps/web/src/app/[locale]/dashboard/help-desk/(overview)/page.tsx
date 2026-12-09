import { redirect } from "@/i18n/navigation";
import { getLocale } from "next-intl/server";

/**
 * The help desk has no overview of its own: its address opens the ticket list,
 * which checks access itself.
 */
export default async function HelpDeskIndexPage() {
  const locale = await getLocale();
  return redirect({ href: "/dashboard/help-desk/tickets", locale });
}
