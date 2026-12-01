import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import type { WarehouseLocation } from "@/lib/warehouse/location-tree";
import type { WarehouseLocationKind } from "@/lib/warehouse/location-kinds";
import type { AmbraLocationInventorySnapshot } from "@/app/[locale]/dashboard/warehouse/locations/_ambra/types";
import { WarehouseLocationsService } from "./warehouse-locations.service";
import {
  AmbraLocationInventoryService,
  toLocationContainer,
  toLocationInventoryLine,
  type BalanceRow,
  type ContainerRow,
} from "./ambra-location-inventory.service";
import {
  listLocationQrAssignments,
  qrAssignmentsByLocation,
  type LocationQrAssignment,
  type LocationQrAssignmentRow,
} from "./location-qr-assignments";
import { WarehouseLocationKindsService } from "./warehouse-location-kinds.service";
import {
  LocationFixedAssignmentsService,
  toAssignment,
  type RuleRow,
} from "./location-fixed-assignments.service";

export type LocationGroupOption = { id: string; name: string; parent_id: string | null };

/** Everything the locations page shows before any click. */
export type LocationsPageData = {
  locations: WarehouseLocation[];
  snapshot: AmbraLocationInventorySnapshot;
  qrAssignments: Record<string, LocationQrAssignment> | null;
  kinds: WarehouseLocationKind[];
  groups: LocationGroupOption[];
};

type ServiceResult<T> = { success: true; data: T } | { success: false; error: string };

type ViewJson = {
  locations?: WarehouseLocation[];
  balances?: BalanceRow[];
  containers?: ContainerRow[];
  fixed?: RuleRow[];
  qr?: LocationQrAssignmentRow[];
  kinds?: WarehouseLocationKind[];
  groups?: LocationGroupOption[];
};

/** Set once the database says warehouse_locations_view() is not there (migration not applied). */
let viewRpcMissing = false;

/** For tests: forget that the view RPC was missing. */
export function resetLocationsViewRpcState(): void {
  viewRpcMissing = false;
}

const EMPTY_SNAPSHOT: AmbraLocationInventorySnapshot = {
  balances: [],
  movements: [],
  containers: [],
  fixed: [],
};

export function locationsPageFromView(view: ViewJson): LocationsPageData {
  return {
    locations: view.locations ?? [],
    snapshot: {
      balances: (view.balances ?? []).map(toLocationInventoryLine),
      movements: [],
      containers: (view.containers ?? []).map(toLocationContainer),
      fixed: (view.fixed ?? []).map(toAssignment),
    },
    qrAssignments: qrAssignmentsByLocation(view.qr ?? []),
    kinds: view.kinds ?? [],
    groups: view.groups ?? [],
  };
}

/**
 * The locations page in one query: warehouse_locations_view() returns the
 * locations, stock lines, containers, fixed assignments, QR codes, kinds and
 * product groups of the branch, read under the caller's RLS. Until the
 * migration is applied (or if the function fails) the page falls back to the
 * separate reads it used before, run side by side.
 */
export class WarehouseLocationsViewService {
  static async load(
    supabase: SupabaseClient,
    orgId: string,
    branchId: string | null
  ): Promise<ServiceResult<LocationsPageData>> {
    if (branchId && !viewRpcMissing) {
      try {
        const { data, error } = await supabase.rpc("warehouse_locations_view", {
          p_org_id: orgId,
          p_branch_id: branchId,
        });
        if (!error && data) return { success: true, data: locationsPageFromView(data as ViewJson) };
        // PGRST202: not in the schema cache; 42883: no such function.
        if (error?.code === "PGRST202" || error?.code === "42883") viewRpcMissing = true;
      } catch {
        // Fall through to the separate reads.
      }
    }
    return WarehouseLocationsViewService.loadSeparately(supabase, orgId, branchId);
  }

  /** The reads the page made before warehouse_locations_view(), side by side. */
  static async loadSeparately(
    supabase: SupabaseClient,
    orgId: string,
    branchId: string | null
  ): Promise<ServiceResult<LocationsPageData>> {
    const [locations, snapshot, qrAssignments, kinds, groups] = await Promise.all([
      branchId
        ? WarehouseLocationsService.listByBranch(supabase, orgId, branchId)
        : Promise.resolve({ success: true as const, data: [] as WarehouseLocation[] }),
      branchId
        ? AmbraLocationInventoryService.getSnapshot(supabase, orgId, branchId)
        : Promise.resolve({ success: true as const, data: EMPTY_SNAPSHOT }),
      branchId ? listLocationQrAssignments(supabase, orgId, branchId) : Promise.resolve(null),
      WarehouseLocationKindsService.list(supabase, orgId),
      LocationFixedAssignmentsService.listGroupOptions(supabase, orgId),
    ]);
    // A failed read must not render as an empty tree with zero stock.
    if (locations.success === false) return { success: false, error: locations.error };
    if (snapshot.success === false) return { success: false, error: snapshot.error };
    return {
      success: true,
      data: {
        locations: locations.data,
        snapshot: snapshot.data,
        qrAssignments,
        kinds: kinds.success ? kinds.data : [],
        groups: groups.success ? groups.data : [],
      },
    };
  }
}
