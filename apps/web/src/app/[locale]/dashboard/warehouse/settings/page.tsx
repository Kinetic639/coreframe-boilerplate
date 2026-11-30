import { redirect } from "@/i18n/navigation";
import { getLocale } from "next-intl/server";
import { checkPermission } from "@/lib/utils/permissions";
import {
  WAREHOUSE_PRODUCTS_MANAGE,
  WAREHOUSE_PRODUCTS_READ,
  WAREHOUSE_READ,
  WAREHOUSE_LOCATIONS_MANAGE,
  WAREHOUSE_SETTINGS_MANAGE,
} from "@/lib/constants/permissions";
import { loadDashboardContextV2 } from "@/server/loaders/v2/load-dashboard-context.v2";
import { createClient } from "@/utils/supabase/server";
import { InventoryProductsService } from "@/server/services/inventory-products.service";
import { WarehouseLocationLabelSettingsService } from "@/server/services/warehouse-location-label-settings.service";
import { WarehouseInventorySettingsClient } from "./warehouse-inventory-settings-client";
import { parseSettingsTab } from "./settings-tabs";
import { LocationLabelDefaultsSettings } from "./_components/location-label-defaults-settings";
import { BranchCodesSettings } from "./_components/branch-codes-settings";
import { ProductGroupsSettings } from "./_components/product-groups-settings";
import { InventoryProductGroupsService } from "@/server/services/inventory-product-groups.service";
import { InternalOrderOperationsService } from "@/server/services/internal-orders.service";
import { InventoryCounterpartySettingsService } from "@/server/services/inventory-counterparty-settings.service";
import { SvwmsCounterpartySettings } from "./_components/svwms-counterparty-settings";
import { LocationKindsSettings } from "./_components/location-kinds-settings";
import { WarehouseLocationKindsService } from "@/server/services/warehouse-location-kinds.service";

export default async function WarehouseSettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>;
}) {
  const { tab } = await searchParams;
  const initialTab = parseSettingsTab(tab);
  const locale = await getLocale();
  const context = await loadDashboardContextV2();

  if (!context?.app.activeOrgId) return redirect({ href: "/sign-in", locale });
  if (
    !checkPermission(context.user.permissionSnapshot, WAREHOUSE_READ) ||
    !checkPermission(context.user.permissionSnapshot, WAREHOUSE_PRODUCTS_READ)
  ) {
    return redirect({
      href: { pathname: "/dashboard/access-denied", query: { reason: "warehouse_settings_read" } },
      locale,
    });
  }

  const supabase = await createClient();
  const [
    unitsResult,
    conversionsResult,
    customFieldsResult,
    taxRatesResult,
    tagsResult,
    labelSettingsResult,
    branchesResult,
    svwmsDefaultId,
    partiesResult,
    kindsResult,
    groupsResult,
    kindUsageResult,
  ] = await Promise.all([
    InventoryProductsService.listUnits(supabase, context.app.activeOrgId),
    InventoryProductsService.listUnitConversions(supabase, context.app.activeOrgId),
    InventoryProductsService.listCustomFields(supabase, context.app.activeOrgId),
    InventoryProductsService.listTaxRates(supabase, context.app.activeOrgId),
    InventoryProductsService.listTags(supabase, context.app.activeOrgId),
    WarehouseLocationLabelSettingsService.get(supabase, context.app.activeOrgId),
    InternalOrderOperationsService.listBranches(supabase, context.app.activeOrgId),
    InventoryCounterpartySettingsService.getSvwmsDefaultCounterpartyId(
      supabase,
      context.app.activeOrgId
    ),
    supabase
      .from("crm_parties")
      .select("id, counterparty_number, display_name, legal_name")
      .eq("organization_id", context.app.activeOrgId)
      .eq("status", "active")
      .is("deleted_at", null)
      .order("counterparty_number", { ascending: true })
      .limit(500),
    WarehouseLocationKindsService.list(supabase, context.app.activeOrgId),
    InventoryProductGroupsService.list(supabase, context.app.activeOrgId),
    WarehouseLocationKindsService.usageCounts(supabase, context.app.activeOrgId),
  ]);
  const crmParties = (
    (partiesResult.data ?? []) as Array<{
      id: string;
      counterparty_number: number;
      display_name: string;
      legal_name: string | null;
    }>
  ).map((p) => ({
    id: p.id,
    counterparty_number: p.counterparty_number,
    name: p.legal_name ?? p.display_name,
  }));

  const canManageProducts = checkPermission(
    context.user.permissionSnapshot,
    WAREHOUSE_PRODUCTS_MANAGE
  );
  const canManageLocations = checkPermission(
    context.user.permissionSnapshot,
    WAREHOUSE_LOCATIONS_MANAGE
  );
  const canManageSettings = checkPermission(
    context.user.permissionSnapshot,
    WAREHOUSE_SETTINGS_MANAGE
  );

  return (
    <WarehouseInventorySettingsClient
      units={unitsResult.success ? unitsResult.data : []}
      unitConversions={conversionsResult.success ? conversionsResult.data : []}
      customFields={customFieldsResult.success ? customFieldsResult.data : []}
      taxRates={taxRatesResult.success ? taxRatesResult.data : []}
      tags={tagsResult.success ? tagsResult.data : []}
      canManage={canManageProducts}
      initialTab={initialTab}
      groupsPanel={
        <ProductGroupsSettings
          groups={groupsResult.success ? groupsResult.data : []}
          customFields={customFieldsResult.success ? customFieldsResult.data : []}
          units={unitsResult.success ? unitsResult.data : []}
          canManage={canManageProducts}
        />
      }
      locationsPanel={
        <>
          <LocationKindsSettings
            kinds={kindsResult.success ? kindsResult.data : []}
            usage={kindUsageResult.success ? kindUsageResult.data : {}}
            canManage={canManageLocations}
          />
          <LocationLabelDefaultsSettings
            initialConfig={
              labelSettingsResult.success ? (labelSettingsResult.data?.label_config ?? null) : null
            }
            canManage={canManageLocations}
          />
        </>
      }
      generalPanel={
        <>
          <SvwmsCounterpartySettings
            parties={crmParties}
            currentPartyId={
              svwmsDefaultId && crmParties.some((p) => p.id === svwmsDefaultId)
                ? svwmsDefaultId
                : null
            }
            canManage={canManageSettings}
          />
          <BranchCodesSettings
            branches={branchesResult.success ? branchesResult.data : []}
            canManage={canManageSettings}
          />
        </>
      }
    />
  );
}
