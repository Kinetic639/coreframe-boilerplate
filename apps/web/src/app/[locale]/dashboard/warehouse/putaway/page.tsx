import { getLocale, getTranslations } from "next-intl/server";
import { getPathname, redirect } from "@/i18n/navigation";
import { loadDashboardContextV2 } from "@/server/loaders/v2/load-dashboard-context.v2";
import { checkPermission } from "@/lib/utils/permissions";
import { WAREHOUSE_INVENTORY_OPERATE, WAREHOUSE_INVENTORY_READ } from "@/lib/constants/permissions";
import { createClient } from "@/utils/supabase/server";
import { InventoryReceivingService } from "@/server/services/inventory-receiving.service";
import { PutawayScanService } from "@/server/services/putaway-scan.service";
import { InternalOrderOperationsService } from "@/server/services/internal-orders.service";
import { LocationFixedAssignmentsService } from "@/server/services/location-fixed-assignments.service";
import type { ReceivingPendingItem } from "@/server/services/inventory-receiving.service";
import { InventoryContainersService } from "@/server/services/inventory-containers.service";
import { BranchWarehousesService } from "@/server/services/branch-warehouses.service";
import { savedColumns } from "@/components/data-table/saved-columns";
import { PutawayWorkspace } from "./_components/putaway-workspace";
import { putawayColumnSet, unitOfNumber } from "./_components/putaway-rows";
import type { RepairOrderInfo } from "./_components/putaway-utils";
import "@/components/data-table/ambra-list.css";

/**
 * Zone 5 -- "Rozlokowanie": everything waiting in the active branch's
 * receiving zone, in the order it is worked through: fixed locations,
 * orders that already lie somewhere (add to their container), new orders
 * (new container), free stock. The history of location changes is on its
 * own page (putaway/changes).
 */
export default async function PutawayPage() {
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

  const t = await getTranslations("modules.warehouse.putaway");
  const branchId = context.app.activeBranchId;
  if (!branchId) {
    return <p className="text-muted-foreground p-6 text-sm">{t("noBranch")}</p>;
  }

  const supabase = await createClient();
  // The QR codes of the organization load alongside: scans are then
  // recognised on the phone. Without them each scan asks the server (slower,
  // still correct), so a failed read does not block the screen.
  const [pending, qrIndex, transfers, branches, units] = await Promise.all([
    InventoryReceivingService.listPending(supabase, context.app.activeOrgId, branchId),
    PutawayScanService.listQrIndex(supabase, context.app.activeOrgId),
    // Between branches: arriving here, and reserved here by other branches.
    InternalOrderOperationsService.listTransfers(supabase, context.app.activeOrgId, branchId),
    InternalOrderOperationsService.listBranches(supabase, context.app.activeOrgId),
    // Jednostki (3112, 3332...) and their magazyny: which an order belongs to.
    BranchWarehousesService.list(supabase, context.app.activeOrgId, branchId),
  ]);
  const unitByCode = new Map((units.success ? units.data : []).map((u) => [u.code, u]));
  const warehouseById = new Map(
    (units.success ? units.data : []).flatMap((u) => u.warehouses.map((w) => [w.id, { w, u }]))
  );

  // Per repair order in the receiving zone: client and existing containers,
  // so the list says where each order already sits.
  // Each waiting quantity carries the documents (PZ, MM, ...) that brought it in.
  const sourced = pending.success
    ? await InventoryReceivingService.attachSources(
        supabase,
        context.app.activeOrgId,
        branchId,
        pending.data.receivingLocationId,
        pending.data.items
      )
    : null;
  let items = sourced?.success ? sourced.data : [];
  let loadError = !pending.success || !sourced?.success;
  // Free stock with no default location of its own goes to the fixed
  // location of its product or its product group, when there is one. A
  // failed read only loses the suggestion.
  items = await withFixedLocations(supabase, context.app.activeOrgId, branchId, items);
  // Locations that take only their assigned products: which waiting products
  // each takes. Without it the warning is simply not shown.
  const onlyAssigned = await LocationFixedAssignmentsService.onlyAssignedAllowance(
    supabase,
    context.app.activeOrgId,
    branchId,
    items.map((i) => i.productId)
  );
  const orderIds = [
    ...new Set(items.map((i) => i.repairOrderId).filter((id): id is string => !!id)),
  ];
  const orders: Record<string, RepairOrderInfo> = {};
  if (orderIds.length > 0) {
    const [roRes, containersRes, looseRes] = await Promise.all([
      supabase
        .from("repair_orders")
        .select("id, zl_number, client_name, vehicle_brand")
        .in("id", orderIds),
      PutawayScanService.containersForRepairOrders(
        supabase,
        context.app.activeOrgId,
        branchId,
        orderIds
      ),
      // Reserved parts of these orders lying outside containers (bulk material).
      supabase
        .from("inventory_reservation_lines")
        .select(
          "location_id, warehouse_id, repair_order_line_id, reserved_quantity, released_quantity, fulfilled_quantity, repair_order_lines!inner(repair_order_id), warehouse_locations(id, code, name)"
        )
        .eq("organization_id", context.app.activeOrgId)
        .eq("branch_id", branchId)
        .in("repair_order_lines.repair_order_id", orderIds),
    ]);
    // Without them every order would look like it has nothing put away yet.
    if (roRes.error || !containersRes.success || looseRes.error) loadError = true;
    const containers = containersRes.success ? containersRes.data : {};
    // What each container of these orders holds: the order view opens them.
    // Without it the containers still show, only without their parts.
    const contents = await InventoryContainersService.contentsOf(
      supabase,
      context.app.activeOrgId,
      Object.values(containers).flatMap((list) => list.map((c) => c.id))
    );
    const receivingId = pending.success ? pending.data.receivingLocationId : null;
    const looseByOrder = new Map<
      string,
      Map<string, NonNullable<RepairOrderInfo["looseLocations"]>[number]>
    >();
    const warehousesByOrder = new Map<string, Set<string>>();
    // Order lines already put away somewhere outside the zone: the list
    // shows how many parts of the order are left of its whole.
    const placedByOrder = new Map<string, Set<string>>();
    for (const row of (looseRes.data ?? []) as unknown as Array<{
      location_id: string;
      repair_order_line_id: string | null;
      warehouse_id: string | null;
      reserved_quantity: number;
      released_quantity: number;
      fulfilled_quantity: number;
      repair_order_lines: { repair_order_id: string } | Array<{ repair_order_id: string }>;
      warehouse_locations: { id: string; code: string | null; name: string | null } | null;
    }>) {
      const open =
        Number(row.reserved_quantity) -
        Number(row.released_quantity) -
        Number(row.fulfilled_quantity);
      const rol = Array.isArray(row.repair_order_lines)
        ? row.repair_order_lines[0]
        : row.repair_order_lines;
      if (open > 0 && rol && row.warehouse_id) {
        const codes = warehousesByOrder.get(rol.repair_order_id) ?? new Set();
        codes.add(row.warehouse_id);
        warehousesByOrder.set(rol.repair_order_id, codes);
      }
      if (open > 0 && rol && row.repair_order_line_id && row.location_id !== receivingId) {
        const lines = placedByOrder.get(rol.repair_order_id) ?? new Set();
        lines.add(row.repair_order_line_id);
        placedByOrder.set(rol.repair_order_id, lines);
      }
      if (open <= 0 || !rol || !row.warehouse_locations || row.location_id === receivingId)
        continue;
      const places = looseByOrder.get(rol.repair_order_id) ?? new Map();
      places.set(row.location_id, row.warehouse_locations);
      looseByOrder.set(rol.repair_order_id, places);
    }
    for (const ro of (roRes.data ?? []) as Array<{
      id: string;
      zl_number: string | null;
      client_name: string | null;
      vehicle_brand: string | null;
    }>) {
      // The jednostka: of the magazyn its parts are reserved in, else the one
      // in its number (ZL/174340/26/3112/BL).
      const held = [...(warehousesByOrder.get(ro.id) ?? [])]
        .map((id) => warehouseById.get(id))
        .filter((x): x is NonNullable<typeof x> => !!x);
      const unitCode = held[0]?.u.code ?? unitOfNumber(ro.zl_number);
      orders[ro.id] = {
        unitCode,
        unitName: (unitCode ? unitByCode.get(unitCode)?.name : null) ?? null,
        warehouseCodes: [...new Set(held.map((x) => x.w.code))].sort(),
        zlNumber: ro.zl_number,
        clientName: ro.client_name,
        vehicleBrand: ro.vehicle_brand,
        containers: (containers[ro.id] ?? []).map((c) => ({
          ...c,
          lines: contents.success ? (contents.data.get(c.id) ?? []) : [],
        })),
        looseLocations: [...(looseByOrder.get(ro.id)?.values() ?? [])],
        placedLineIds: [...(placedByOrder.get(ro.id) ?? [])],
      };
    }
  }

  const tl = await getTranslations("modules.warehouse.putaway.list");
  const labels: Record<string, string> = {
    locale,
    close: tl("close"),
    notFound: tl("notFound"),
    loadError: tl("loadError"),
    retry: tl("retry"),
    loading: tl("loading"),
    countSuffix: "",
    emptyFiltered: tl("emptyFiltered"),
    search: tl("search"),
    ...Object.fromEntries(
      Object.entries(tl.raw("columns") as Record<string, string>).map(([id, label]) => [
        `column_${id}`,
        label,
      ])
    ),
  };
  const set = putawayColumnSet(labels);
  const cookie = `ambra_putaway_${context.user.user?.id}_${context.app.activeOrgId}`;
  const { layout, widths } = await savedColumns(set, cookie);

  return (
    <PutawayWorkspace
      path={getPathname({ locale, href: "/dashboard/warehouse/putaway" })}
      set={set}
      layout={layout}
      widths={widths}
      cookie={cookie}
      labels={labels}
      branchId={branchId}
      organizationId={context.app.activeOrgId}
      qrCodes={qrIndex.success ? qrIndex.data : []}
      receivingLocationId={pending.success ? pending.data.receivingLocationId : null}
      items={items}
      orders={orders}
      loadError={loadError}
      canOperate={checkPermission(snapshot, WAREHOUSE_INVENTORY_OPERATE)}
      transfers={transfers.success ? transfers.data : { incoming: [], toSend: [], outgoing: [] }}
      transfersLoadError={!transfers.success}
      branches={(branches.success ? branches.data : []).filter((b) => b.id !== branchId)}
      onlyAssigned={onlyAssigned.success ? onlyAssigned.data : {}}
    />
  );
}

async function withFixedLocations(
  supabase: Awaited<ReturnType<typeof createClient>>,
  orgId: string,
  branchId: string,
  items: ReceivingPendingItem[]
): Promise<ReceivingPendingItem[]> {
  const open = items.filter((i) => !i.defaultLocation && !i.repairOrderId && !i.internalOrder);
  if (open.length === 0) return items;
  const placements = await LocationFixedAssignmentsService.placementsForProducts(
    supabase,
    orgId,
    branchId,
    open.map((i) => i.productId)
  );
  if (!placements.success) return items;
  const locationIds = [...new Set(Object.values(placements.data).map((p) => p.locationId))];
  if (locationIds.length === 0) return items;
  const groupIds = [
    ...new Set(Object.values(placements.data).flatMap((p) => (p.groupId ? [p.groupId] : []))),
  ];
  const [locationsResult, groupsResult] = await Promise.all([
    supabase
      .from("warehouse_locations")
      .select("id, code, name")
      .eq("organization_id", orgId)
      .eq("branch_id", branchId)
      .is("deleted_at", null)
      .in("id", locationIds),
    groupIds.length
      ? supabase
          .from("inventory_product_groups")
          .select("id, name")
          .eq("organization_id", orgId)
          .in("id", groupIds)
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (locationsResult.error) return items;
  const byId = new Map(
    (
      (locationsResult.data ?? []) as { id: string; code: string | null; name: string | null }[]
    ).map((l) => [l.id, l])
  );
  const groupName = new Map(
    ((groupsResult.data ?? []) as { id: string; name: string }[]).map((g) => [g.id, g.name])
  );
  return items.map((item) => {
    if (item.defaultLocation || item.repairOrderId || item.internalOrder) return item;
    const placement = placements.data[item.productId];
    const location = placement ? byId.get(placement.locationId) : undefined;
    if (!placement || !location) return item;
    return {
      ...item,
      defaultLocation: location,
      fixedSource: {
        via: placement.via,
        groupName: placement.groupId ? (groupName.get(placement.groupId) ?? null) : null,
      },
    };
  });
}
