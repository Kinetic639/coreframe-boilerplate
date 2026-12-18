import { redirect } from "@/i18n/navigation";
import { getLocale } from "next-intl/server";
import { loadAdminContextV2 } from "@/server/loaders/v2/load-admin-context.v2";
import { checkPermission } from "@/lib/utils/permissions";
import { SUPERADMIN_ADMIN_READ } from "@/lib/constants/permissions";
import { createClient } from "@/utils/supabase/server";
import { loadOwnBadgeVisible } from "@/server/services/platform-admins.service";
import { AdminBadgeToggle } from "./_components/admin-badge-toggle";

export default async function AdminHomePage() {
  const locale = await getLocale();
  const context = await loadAdminContextV2();

  if (!context?.adminEntitlements?.enabled) {
    return redirect({ href: "/sign-in", locale });
  }

  if (!checkPermission(context.permissionSnapshot, SUPERADMIN_ADMIN_READ)) {
    return redirect({ href: "/dashboard/start", locale });
  }

  const badgeVisible = await loadOwnBadgeVisible(await createClient(), context.user.id);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Admin Dashboard</h1>
        <p className="mt-1 text-muted-foreground">
          Welcome to the Admin Dashboard V2. Use the sidebar to navigate.
        </p>
      </div>
      <section className="max-w-2xl space-y-3">
        <h2 className="text-base font-semibold">Twoja odznaka</h2>
        <AdminBadgeToggle initialVisible={badgeVisible} />
      </section>
    </div>
  );
}
