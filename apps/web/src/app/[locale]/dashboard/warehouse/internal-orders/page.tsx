import { getLocale, getTranslations } from "next-intl/server";
import { getPathname, redirect } from "@/i18n/navigation";
import { loadDashboardContextV2 } from "@/server/loaders/v2/load-dashboard-context.v2";
import { checkPermission } from "@/lib/utils/permissions";
import { WAREHOUSE_INVENTORY_OPERATE, WAREHOUSE_INVENTORY_READ } from "@/lib/constants/permissions";
import { NewStandaloneInternalOrderButton } from "./_components/new-standalone-internal-order";
import { BranchWarehousesService } from "@/server/services/branch-warehouses.service";
import { createClient } from "@/utils/supabase/server";
import { InternalOrdersService } from "@/server/services/internal-orders.service";
import { savedColumns } from "@/components/data-table/saved-columns";
import { WarehouseDocumentsTabs } from "@/components/warehouse/warehouse-documents-tabs";
import { InternalOrdersWorkspace } from "@/components/warehouse/documents/internal-orders-workspace";
import { documentListLabels } from "@/components/warehouse/documents/document-labels";
import { internalOrderColumnSet } from "@/components/warehouse/documents/document-state";
import "@/components/data-table/ambra-list.css";

type PageProps = { searchParams?: Promise<Record<string, string | string[] | undefined>> };

/** How many ZW of the branch the list loads (newest first). */
const LOADED = 1000;

/**
 * Internal orders (ZW) of the active branch, a tab of the warehouse documents:
 * under repair orders or on their own (ordered by another branch). One row per
 * Ambra ZW, with its AutoStacja number and what of it is reserved and issued;
 * its lines open beside the list.
 */
export default async function InternalOrdersPage({ searchParams }: PageProps) {
  const locale = await getLocale();
  const context = await loadDashboardContextV2();
  if (!context?.app.activeOrgId) return redirect({ href: "/sign-in", locale });
  const snapshot = context.user.permissionSnapshot;
  if (!checkPermission(snapshot, WAREHOUSE_INVENTORY_READ)) {
    return redirect({
      href: {
        pathname: "/dashboard/access-denied",
        query: { reason: "warehouse_inventory_read_required" },
      },
      locale,
    });
  }
  // Old links: kind=repair_order|standalone is now the "rodzaj" filter.
  const old = searchParams ? await searchParams : {};
  const oldKind = Array.isArray(old.kind) ? old.kind[0] : old.kind;
  if (oldKind === "repair_order" || oldKind === "standalone") {
    const q = Array.isArray(old.q) ? old.q[0] : old.q;
    return redirect({
      href: {
        pathname: "/dashboard/warehouse/internal-orders",
        query: { rodzaj: oldKind, ...(q ? { q } : {}) },
      },
      locale,
    });
  }
  const t = await getTranslations("modules.warehouse.internalOrders");
  const branchId = context.app.activeBranchId;
  if (!branchId) {
    return (
      <div className="flex flex-col gap-3">
        <WarehouseDocumentsTabs />
        <p className="text-sm text-muted-foreground">{t("noBranch")}</p>
      </div>
    );
  }

  const supabase = await createClient();
  const [result, warehousesResult] = await Promise.all([
    InternalOrdersService.list(supabase, context.app.activeOrgId, branchId, { limit: LOADED }),
    BranchWarehousesService.list(supabase, context.app.activeOrgId, branchId),
  ]);
  const warehouses = (warehousesResult.success ? warehousesResult.data : []).map((w) => ({
    code: w.code,
    name: w.name ?? null,
  }));
  const labels = await documentListLabels("internalOrders", locale);
  const set = internalOrderColumnSet(labels);
  const cookie = `ambra_internal_orders_${context.user.user?.id}_${context.app.activeOrgId}`;
  const { layout, widths } = await savedColumns(set, cookie);

  return (
    <div className="flex flex-col gap-3" data-testid="internal-orders-page">
      <WarehouseDocumentsTabs />
      {result.success ? (
        <InternalOrdersWorkspace
          orders={result.data}
          path={getPathname({ locale, href: "/dashboard/warehouse/internal-orders" })}
          set={set}
          layout={layout}
          widths={widths}
          cookie={cookie}
          labels={labels}
          headerAction={
            checkPermission(snapshot, WAREHOUSE_INVENTORY_OPERATE) ? (
              <NewStandaloneInternalOrderButton warehouses={warehouses} />
            ) : null
          }
        />
      ) : (
        <p className="text-sm text-destructive">{t("loadError")}</p>
      )}
    </div>
  );
}
