import { redirect } from "@/i18n/navigation";
import { getLocale } from "next-intl/server";

/**
 * The warehouse has no start page of its own: its address (used by QR pages
 * and old bookmarks) opens the items list, which checks access itself.
 */
export default async function WarehouseIndexPage() {
  return redirect({ href: "/dashboard/warehouse/items", locale: await getLocale() });
}
