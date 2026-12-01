import { getLocale } from "next-intl/server";
import { redirect } from "@/i18n/navigation";
import { checkPermission } from "@/lib/utils/permissions";
import {
  WAREHOUSE_LOCATIONS_MANAGE,
  WAREHOUSE_LOCATIONS_READ,
  WAREHOUSE_READ,
} from "@/lib/constants/permissions";
import { loadDashboardContextV2 } from "@/server/loaders/v2/load-dashboard-context.v2";
import { WarehouseLocationsService } from "@/server/services/warehouse-locations.service";
import { WarehouseLocationKindsService } from "@/server/services/warehouse-location-kinds.service";
import { createClient } from "@/utils/supabase/server";

/** What both form pages need: the branch's locations and the kinds. Managers only. */
export async function loadLocationFormData() {
  const [locale, context] = await Promise.all([getLocale(), loadDashboardContextV2()]);
  if (!context?.app.activeOrgId) return redirect({ href: "/sign-in", locale });
  const snapshot = context.user.permissionSnapshot;
  if (
    !checkPermission(snapshot, WAREHOUSE_READ) ||
    !checkPermission(snapshot, WAREHOUSE_LOCATIONS_READ) ||
    !checkPermission(snapshot, WAREHOUSE_LOCATIONS_MANAGE)
  ) {
    return redirect({
      href: {
        pathname: "/dashboard/access-denied",
        query: { reason: "warehouse_locations_manage_required" },
      },
      locale,
    });
  }
  const branchId = context.app.activeBranchId;
  if (!branchId) return redirect({ href: "/dashboard/warehouse/locations", locale });
  const supabase = await createClient("locations.form");
  const orgId = context.app.activeOrgId;
  const [locationsResult, kindsResult] = await Promise.all([
    WarehouseLocationsService.listByBranch(supabase, orgId, branchId),
    WarehouseLocationKindsService.list(supabase, orgId),
  ]);
  if (!locationsResult.success) throw new Error("Failed to load warehouse locations");
  return {
    locale,
    locations: locationsResult.data,
    kinds: kindsResult.success ? kindsResult.data : [],
  };
}
