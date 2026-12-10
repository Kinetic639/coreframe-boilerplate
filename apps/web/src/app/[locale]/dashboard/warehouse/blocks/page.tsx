import { getLocale, getTranslations } from "next-intl/server";
import { getPathname, redirect } from "@/i18n/navigation";
import { loadDashboardContextV2 } from "@/server/loaders/v2/load-dashboard-context.v2";
import { checkPermission } from "@/lib/utils/permissions";
import { WAREHOUSE_INVENTORY_OPERATE, WAREHOUSE_INVENTORY_READ } from "@/lib/constants/permissions";
import { createClient } from "@/utils/supabase/server";
import { InventoryBlocksService } from "@/server/services/inventory-blocks.service";
import { savedColumns } from "@/components/data-table/saved-columns";
import { WarehouseDocumentsTabs } from "@/components/warehouse/warehouse-documents-tabs";
import { BlocksWorkspace } from "@/components/warehouse/documents/blocks-workspace";
import { documentListLabels } from "@/components/warehouse/documents/document-labels";
import { blockColumnSet } from "@/components/warehouse/documents/document-state";
import "@/components/data-table/ambra-list.css";

/**
 * Blocks (BLK) of the active branch, a tab of the warehouse documents: one
 * row per document; its parts open beside the list, where they can be
 * unblocked, moved, returned to the supplier or scrapped together.
 */
export default async function WarehouseBlocksPage() {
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
  const blocks = await InventoryBlocksService.listActiveDetailed(
    supabase,
    context.app.activeOrgId,
    branchId
  );
  const labels = await documentListLabels("blocks", locale);
  const set = blockColumnSet(labels);
  const cookie = `ambra_blocks_${context.user.user?.id}_${context.app.activeOrgId}`;
  const { layout, widths } = await savedColumns(set, cookie);

  return (
    <div className="flex flex-col gap-3" data-testid="blocks-page">
      <WarehouseDocumentsTabs />
      {blocks.success ? (
        <BlocksWorkspace
          lines={blocks.data}
          canOperate={checkPermission(snapshot, WAREHOUSE_INVENTORY_OPERATE)}
          branchId={branchId}
          path={getPathname({ locale, href: "/dashboard/warehouse/blocks" })}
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
