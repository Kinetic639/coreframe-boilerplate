import { getLocale, getTranslations } from "next-intl/server";
import { getPathname, redirect } from "@/i18n/navigation";
import { loadDashboardContextV2 } from "@/server/loaders/v2/load-dashboard-context.v2";
import { checkPermission } from "@/lib/utils/permissions";
import { WAREHOUSE_INVENTORY_OPERATE, WAREHOUSE_INVENTORY_READ } from "@/lib/constants/permissions";
import { createClient } from "@/utils/supabase/server";
import { InventoryReservationsService } from "@/server/services/inventory-reservations.service";
import { savedColumns } from "@/components/data-table/saved-columns";
import { WarehouseDocumentsTabs } from "@/components/warehouse/warehouse-documents-tabs";
import { ReservationsWorkspace } from "@/components/warehouse/documents/reservations-workspace";
import { documentListLabels } from "@/components/warehouse/documents/document-labels";
import { reservationColumnSet } from "@/components/warehouse/documents/document-state";
import "@/components/data-table/ambra-list.css";

type PageProps = { searchParams?: Promise<Record<string, string | string[] | undefined>> };

/**
 * Reservations (REZ) of the active branch, a tab of the warehouse documents:
 * one row per document; its parts open beside the list, where they can be
 * released, moved or blocked together.
 */
export default async function WarehouseReservationsPage({ searchParams }: PageProps) {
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
  // Blocks were a tab of this screen; old links land on their own tab.
  if ((searchParams ? await searchParams : {}).tab === "blocks") {
    return redirect({ href: "/dashboard/warehouse/blocks", locale });
  }
  const t = await getTranslations("modules.warehouse.stockCommitments.pages");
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
  const reservations = await InventoryReservationsService.listActiveDetailed(
    supabase,
    context.app.activeOrgId,
    branchId
  );
  const labels = await documentListLabels("reservations", locale);
  const set = reservationColumnSet(labels);
  const cookie = `ambra_reservations_${context.user.user?.id}_${context.app.activeOrgId}`;
  const { layout, widths } = await savedColumns(set, cookie);

  return (
    <div className="flex flex-col gap-3" data-testid="reservations-page">
      <WarehouseDocumentsTabs />
      {reservations.success ? (
        <ReservationsWorkspace
          lines={reservations.data}
          canOperate={checkPermission(snapshot, WAREHOUSE_INVENTORY_OPERATE)}
          path={getPathname({ locale, href: "/dashboard/warehouse/reservations" })}
          set={set}
          layout={layout}
          widths={widths}
          cookie={cookie}
          labels={labels}
        />
      ) : (
        <p className="text-sm text-destructive">{t("loadError")}</p>
      )}
    </div>
  );
}
