import { redirect } from "@/i18n/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { checkPermission } from "@/lib/utils/permissions";
import { WAREHOUSE_REPORTS_READ, WAREHOUSE_SETTINGS_MANAGE } from "@/lib/constants/permissions";
import { loadDashboardContextV2 } from "@/server/loaders/v2/load-dashboard-context.v2";
import { createClient } from "@/utils/supabase/server";
import { JpkMagService } from "@/server/services/jpk-mag.service";
import { JpkMagClient } from "./_components/jpk-mag-client";

export default async function JpkMagReportPage() {
  const locale = await getLocale();
  const t = await getTranslations("warehouseReports.jpkMag");
  const context = await loadDashboardContextV2();

  if (!context?.app.activeOrgId) return redirect({ href: "/sign-in", locale });
  if (!checkPermission(context.user.permissionSnapshot, WAREHOUSE_REPORTS_READ)) {
    return redirect({
      href: { pathname: "/dashboard/access-denied", query: { reason: "warehouse_reports_read" } },
      locale,
    });
  }

  const supabase = await createClient();
  const orgId = context.app.activeOrgId;
  const [profile, warehouses] = await Promise.all([
    JpkMagService.getTaxProfile(supabase, orgId),
    JpkMagService.listWarehouses(supabase, orgId),
  ]);
  const branchId = context.app.activeBranchId ?? null;
  const warehouseRows = warehouses.success ? warehouses.data : [];

  return (
    <div className="space-y-4 p-4 md:p-6">
      <div>
        <h1 className="text-lg font-bold text-foreground">{t("title")}</h1>
        <p className="text-sm text-muted-foreground">{t("description")}</p>
      </div>
      <JpkMagClient
        initialProfile={profile.success ? profile.data : null}
        warehouses={warehouseRows}
        defaultWarehouseId={
          warehouseRows.find((w) => w.branchId === branchId)?.id ?? warehouseRows[0]?.id ?? null
        }
        canManageProfile={checkPermission(
          context.user.permissionSnapshot,
          WAREHOUSE_SETTINGS_MANAGE
        )}
      />
    </div>
  );
}
