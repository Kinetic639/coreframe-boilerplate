import { cookies } from "next/headers";
import { redirect as redirectUrl } from "next/navigation";
import { getPathname, redirect } from "@/i18n/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { checkPermission } from "@/lib/utils/permissions";
import {
  WAREHOUSE_LOCATIONS_MANAGE,
  WAREHOUSE_LOCATIONS_READ,
  WAREHOUSE_READ,
} from "@/lib/constants/permissions";
import { loadDashboardContextV2 } from "@/server/loaders/v2/load-dashboard-context.v2";
import { WarehouseLocationsService } from "@/server/services/warehouse-locations.service";
import { AmbraLocationInventoryService } from "@/server/services/ambra-location-inventory.service";
import { listLocationQrAssignments } from "@/server/services/location-qr-assignments";
import { createClient } from "@/utils/supabase/server";
import { WarehouseLocationKindsService } from "@/server/services/warehouse-location-kinds.service";
import { LocationFixedAssignmentsService } from "@/server/services/location-fixed-assignments.service";
import { parseLayout, parseWidths } from "@/components/data-table/columns";
import { migrateLocationSearch } from "./_components/list/locations-list-state";
import { LocationsWorkspace } from "./_components/workspace/locations-workspace";
import { locationsColumnSet } from "./_components/workspace/locations-columns";
import "@/components/data-table/ambra-list.css";
import "./_components/workspace/locations-view.css";

type PageProps = {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
};

function cookieValue(value: string | undefined) {
  try {
    return value ? decodeURIComponent(value) : null;
  } catch {
    return null;
  }
}

export default async function AmbraWarehouseLocationsPage({ searchParams }: PageProps) {
  const [locale, context, t] = await Promise.all([
    getLocale(),
    loadDashboardContextV2(),
    getTranslations("warehouseLocations.workspace"),
  ]);

  if (!context?.app.activeOrgId) {
    return redirect({ href: "/sign-in", locale });
  }

  if (
    !checkPermission(context.user.permissionSnapshot, WAREHOUSE_READ) ||
    !checkPermission(context.user.permissionSnapshot, WAREHOUSE_LOCATIONS_READ)
  ) {
    return redirect({
      href: {
        pathname: "/dashboard/access-denied",
        query: { reason: "warehouse_locations_read_required" },
      },
      locale,
    });
  }

  const canManageLocations = checkPermission(
    context.user.permissionSnapshot,
    WAREHOUSE_LOCATIONS_MANAGE
  );

  const path = getPathname({ locale, href: "/dashboard/warehouse/locations" });
  // Old links (the DataView list, global search "?search=") become this list's address.
  const raw = searchParams ? await searchParams : {};
  if (raw.view === "list" || raw.search !== undefined) {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(raw)) {
      for (const item of Array.isArray(value) ? value : value === undefined ? [] : [value]) {
        query.append(key, item);
      }
    }
    const migrated = migrateLocationSearch(query.toString());
    if (migrated !== null) return redirectUrl(`${path}?${migrated}`);
  }

  const branchId = context.app.activeBranchId;
  const orgId = context.app.activeOrgId;
  const supabase = await createClient();
  // One round trip: the locations, the stock the tree sums up, the QR code of
  // every location, the kinds (their look) and the product groups (fixed
  // locations). The movement history is read per location when its tab opens.
  const [locationsResult, snapshotResult, qrAssignments, kindsResult, groupsResult] =
    await Promise.all([
      branchId
        ? WarehouseLocationsService.listByBranch(supabase, orgId, branchId)
        : Promise.resolve({ success: true as const, data: [] }),
      branchId
        ? AmbraLocationInventoryService.getSnapshot(supabase, orgId, branchId)
        : Promise.resolve({
            success: true as const,
            data: { balances: [], movements: [], containers: [], putawayRules: [] },
          }),
      branchId ? listLocationQrAssignments(supabase, orgId, branchId) : Promise.resolve(null),
      WarehouseLocationKindsService.list(supabase, orgId),
      LocationFixedAssignmentsService.listGroupOptions(supabase, orgId),
    ]);
  // A failed read must not render as an empty tree with zero stock.
  if (!locationsResult.success || !snapshotResult.success) {
    throw new Error("Failed to load warehouse locations or their stock");
  }

  const set = locationsColumnSet({
    location: t("cols.location"),
    kind: t("cols.kind"),
    behaviour: t("cols.behaviour"),
    skus: t("cols.skus"),
    quantity: t("cols.quantity"),
    status: t("cols.status"),
  });
  const cookie = `ambra_locations_v2_${context.user.user.id}_${orgId}`;
  const jar = await cookies();

  return (
    <LocationsWorkspace
      // A branch switch (the cross-branch QR flow) remounts the workspace, so
      // no state of the previous branch survives.
      key={branchId ?? "no-branch"}
      path={path}
      locations={locationsResult.data}
      kinds={kindsResult.success ? kindsResult.data : []}
      groups={groupsResult.success ? groupsResult.data : []}
      snapshot={snapshotResult.data}
      qrAssignments={qrAssignments}
      canManage={canManageLocations}
      set={set}
      layout={parseLayout(set, cookieValue(jar.get(cookie)?.value))}
      widths={parseWidths(cookieValue(jar.get(`${cookie}_widths`)?.value), set)}
      cookie={cookie}
    />
  );
}
