"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { useQueryState, parseAsString } from "nuqs";
import { toast } from "react-toastify";
import { useRouter } from "@/i18n/navigation";
import { getQrAssignmentForLocationAction } from "@/app/actions/qr/assign-location";
import { changeBranch } from "@/app/actions/shared/changeBranch";
import { useAppStoreV2 } from "@/lib/stores/v2/app-store";
import { AnimatePresence, motion } from "motion/react";
import { List, TreePine } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { cn } from "@/lib/utils";

import {
  useCreateLocationMutation,
  useDeleteLocationMutation,
  useUpdateLocationMutation,
} from "@/hooks/queries/warehouse";
import LocationsPage from "../_ambra/components/locations/LocationsPage";
import type {
  AmbraLocationInventorySnapshot,
  Branch,
  Layout,
  LogicalLocation,
  VisualNode,
} from "../_ambra/types";
import type { WarehouseLocation } from "@/lib/warehouse/location-tree";
import {
  ambraLocationToCreateInput,
  ambraLocationToUpdateInput,
  warehouseLocationsToAmbra,
} from "../_lib/warehouse-location-adapter";
import type { ColumnLayout, ColumnSet, ColumnWidths } from "@/components/data-table/columns";
import type { LocationQrAssignment } from "@/server/services/location-qr-assignments";
import { LocationsListWorkspace } from "./list/locations-list-workspace";

type AmbraLocationsClientProps = {
  organizationId: string;
  activeBranch: Branch;
  initialLocations: LogicalLocation[];
  rawLocations: WarehouseLocation[];
  initialInventorySnapshot: AmbraLocationInventorySnapshot;
  /** The list view's columns, the person's layout and its labels. */
  list: {
    path: string;
    set: ColumnSet<string>;
    layout: ColumnLayout;
    widths: ColumnWidths;
    cookie: string;
    labels: Record<string, string>;
  };
  /** Whether the current user is allowed to create locations (gates the empty-state CTA). */
  canCreateLocation: boolean;
  /** The active QR code of each location, read with the page; null when that read failed. */
  initialQrAssignments: Record<string, LocationQrAssignment> | null;
};

export function AmbraLocationsClient({
  activeBranch,
  initialLocations,
  rawLocations,
  initialInventorySnapshot,
  list,
  canCreateLocation,
  initialQrAssignments,
}: AmbraLocationsClientProps) {
  const t = useTranslations("warehouseLocations.listView");
  const router = useRouter();
  const [viewParam, setViewParam] = useQueryState("view", parseAsString.withDefault("tree"));
  const viewMode = (viewParam === "list" ? "list" : "tree") as "tree" | "list";

  // Zone 1 / Phase 6: read the QR resolver's cross-branch deep-link hint once,
  // on initial mount, alongside the existing `selected` param. If present, we
  // deliberately do NOT seed `treeSelectedId` with the cross-branch target's
  // own ID -- that ID belongs to a DIFFERENT branch's location list, and
  // passing it straight into LocationsPage's own controlled prop would let
  // its existing reset-effect immediately overwrite it with a same-branch
  // fallback before the user ever sees the confirm dialog below. The pending
  // target is held separately instead, and only becomes `selected` after a
  // server-confirmed branch switch.
  const [initialUrlState] = useState(() => {
    if (typeof window === "undefined") return { selected: null, crossBranch: null };
    const params = new URL(window.location.href).searchParams;
    return {
      selected: params.get("selected") || null,
      crossBranch: params.get("crossBranch") || null,
    };
  });

  const [treeSelectedId, setTreeSelectedId] = useState<string | null>(
    initialUrlState.crossBranch ? null : initialUrlState.selected
  );

  const [pendingCrossBranch, setPendingCrossBranch] = useState<{
    targetBranchId: string;
    targetLocationId: string;
  } | null>(
    initialUrlState.crossBranch && initialUrlState.selected
      ? { targetBranchId: initialUrlState.crossBranch, targetLocationId: initialUrlState.selected }
      : null
  );
  const [isSwitchingBranch, setIsSwitchingBranch] = useState(false);

  const handleCancelCrossBranch = useCallback(() => {
    setPendingCrossBranch(null);
    // Clear the crossBranch param; `selected` (if present) is left exactly as
    // today's existing reset-effect already handles it -- silently dropped in
    // favor of the current branch's own first location. No branch switch, no
    // target opened, matching the plan's own explicit cancel contract.
    const url = new URL(window.location.href);
    url.searchParams.delete("crossBranch");
    window.history.replaceState(null, "", url.toString());
  }, []);

  const handleConfirmCrossBranch = useCallback(async () => {
    if (!pendingCrossBranch) return;
    setIsSwitchingBranch(true);
    try {
      // Reuses the SAME authoritative server action and transition contract as
      // the centralized sidebar switcher (Zone 1 Phase 1) -- server-confirmed
      // switch only, then client store update, then a safe navigation +
      // refresh. The only difference from the sidebar's own flow is the
      // destination: the exact intended location, not the generic safe-start
      // route, since the whole point of this flow is preserving deep-link intent.
      const result = await changeBranch(pendingCrossBranch.targetBranchId);
      if (!result.success) {
        toast.error("error" in result ? result.error : t("crossBranchDialog.switchFailed"));
        setIsSwitchingBranch(false);
        return;
      }
      useAppStoreV2.getState().setActiveBranch(pendingCrossBranch.targetBranchId);
      router.replace({
        pathname: "/dashboard/warehouse/locations",
        query: { selected: pendingCrossBranch.targetLocationId, view: "tree" },
      });
      router.refresh();
    } catch {
      toast.error(t("crossBranchDialog.switchFailed"));
      setIsSwitchingBranch(false);
    }
  }, [pendingCrossBranch, router, t]);

  const selectedLocationId = viewMode === "tree" ? treeSelectedId : null;

  const setSelectedLocationId = useCallback((id: string | null) => setTreeSelectedId(id), []);

  const setViewMode = useCallback(
    (mode: "tree" | "list") => {
      if (mode === "list" && treeSelectedId) {
        const url = new URL(window.location.href);
        url.searchParams.set("selected", treeSelectedId);
        url.searchParams.set("view", "list");
        window.history.replaceState(null, "", url.toString());
      } else if (mode === "tree") {
        const url = new URL(window.location.href);
        const sel = url.searchParams.get("selected");
        if (sel) setTreeSelectedId(sel);
        url.searchParams.delete("selected");
        url.searchParams.set("view", "tree");
        window.history.replaceState(null, "", url.toString());
      }
      void setViewParam(mode, { history: "replace" });
    },
    [setViewParam, treeSelectedId]
  );
  type QrAssignmentInfo = {
    assignmentId: string;
    qrCodeId: string;
    token: string;
    label: string | null;
    status: string;
  };
  // Every location's QR code came with the page, so selecting a location needs
  // no request. Only when that read failed is it asked for per location.
  const [qrCache, setQrCache] = useState<Map<string, QrAssignmentInfo | null>>(() =>
    initialQrAssignments
      ? new Map(
          rawLocations.map((location) => [location.id, initialQrAssignments[location.id] ?? null])
        )
      : new Map()
  );
  const [qrAssignment, setQrAssignment] = useState<QrAssignmentInfo | null>(null);

  useEffect(() => {
    if (!selectedLocationId) {
      setQrAssignment(null);
      return;
    }
    if (qrCache.has(selectedLocationId)) {
      setQrAssignment(qrCache.get(selectedLocationId) ?? null);
      return;
    }
    getQrAssignmentForLocationAction(selectedLocationId)
      .then((r) => {
        const val = r.success && r.data ? (r.data as QrAssignmentInfo) : null;
        setQrAssignment(val);
        setQrCache((prev) => new Map(prev).set(selectedLocationId, val));
      })
      .catch(() => {
        setQrAssignment(null);
        setQrCache((prev) => new Map(prev).set(selectedLocationId, null));
      });
  }, [selectedLocationId, qrCache]);

  const handleQrChange = useCallback(
    (locationId: string, assignment: QrAssignmentInfo | null) =>
      setQrCache((prev) => new Map(prev).set(locationId, assignment)),
    []
  );

  /** From the list: the tree, with this location open. */
  const showInTree = useCallback(
    (locationId: string) => {
      setTreeSelectedId(locationId);
      const url = new URL(window.location.href);
      url.search = "";
      url.searchParams.set("view", "tree");
      window.history.replaceState(null, "", url.toString());
      void setViewParam("tree", { history: "replace" });
    },
    [setViewParam]
  );

  const [locations, setLocations] = useState<LogicalLocation[]>(initialLocations);
  // The same locations as stored (the list reads their level, mode and stock flag).
  const [storedLocations, setStoredLocations] = useState<WarehouseLocation[]>(rawLocations);
  const [layouts] = useState<Layout[]>([]);
  const [visuals] = useState<VisualNode[]>([]);
  const effectiveBranch = activeBranch;
  const createLocation = useCreateLocationMutation(activeBranch.id);
  const updateLocation = useUpdateLocationMutation(activeBranch.id);
  const deleteLocation = useDeleteLocationMutation(activeBranch.id);

  const branchLocations = useMemo(
    () => locations.filter((location) => location.branchId === effectiveBranch.id),
    [effectiveBranch.id, locations]
  );

  const branchLayouts = useMemo(
    () => layouts.filter((layout) => layout.branchId === effectiveBranch.id),
    [effectiveBranch.id, layouts]
  );

  const branchVisuals = useMemo(
    () =>
      visuals.filter((visual) => {
        const layout = layouts.find((item) => item.id === visual.layoutId);
        return layout?.branchId === effectiveBranch.id;
      }),
    [effectiveBranch.id, layouts, visuals]
  );

  const handleCreateLocation = async (location: LogicalLocation) => {
    const created = await createLocation.mutateAsync(ambraLocationToCreateInput(location));
    const [createdAmbraLocation] = warehouseLocationsToAmbra([created]);
    if (!createdAmbraLocation) return;

    setLocations((current) => [...current, createdAmbraLocation]);
    setStoredLocations((current) => [...current, created]);
  };

  const handleUpdateLocation = async (location: Partial<LogicalLocation> & { id: string }) => {
    const stored = storedLocations.find((item) => item.id === location.id);
    const input = ambraLocationToUpdateInput(location, stored);
    // Nothing differs from what is stored: no write, no "updated" toast.
    if (Object.keys(input).length === 1) return;
    const updated = await updateLocation.mutateAsync(input);
    const [updatedAmbraLocation] = warehouseLocationsToAmbra([updated]);
    if (!updatedAmbraLocation) return;

    setLocations((current) =>
      current.map((item) => (item.id === location.id ? updatedAmbraLocation : item))
    );
    setStoredLocations((current) =>
      current.map((item) => (item.id === location.id ? updated : item))
    );
  };

  const handleDeleteLocation = async (locationId: string) => {
    await deleteLocation.mutateAsync(locationId);
    setLocations((current) => current.filter((item) => item.id !== locationId));
    setStoredLocations((current) => current.filter((item) => item.id !== locationId));
  };

  return (
    <div className="h-[calc(100vh-4rem)] overflow-hidden bg-background text-foreground selection:bg-primary/30 flex flex-col">
      <div className="flex items-center gap-1 px-4 pt-2 pb-1">
        <Button
          variant="ghost"
          size="sm"
          className={cn("gap-1.5", viewMode === "tree" && "bg-muted")}
          onClick={() => setViewMode("tree")}
        >
          <TreePine className="h-4 w-4" />
          {t("treeView")}
        </Button>
        <Button
          variant="ghost"
          size="sm"
          className={cn("gap-1.5", viewMode === "list" && "bg-muted")}
          onClick={() => setViewMode("list")}
        >
          <List className="h-4 w-4" />
          {t("listView")}
        </Button>
      </div>
      <div className="flex-1 min-h-0">
        {viewMode === "list" ? (
          <div className="h-full px-4 pb-4">
            <LocationsListWorkspace
              {...list}
              locations={storedLocations.filter(
                (location) => location.branch_id === effectiveBranch.id
              )}
              ambraLocations={branchLocations}
              inventorySnapshot={initialInventorySnapshot}
              qrCache={qrCache}
              onQrChange={handleQrChange}
              onShowInTree={showInTree}
            />
          </div>
        ) : (
          <AnimatePresence mode="wait">
            <motion.div
              key="locations"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              transition={{ duration: 0.2 }}
              className="h-full"
            >
              <LocationsPage
                locations={branchLocations}
                visuals={branchVisuals}
                layouts={branchLayouts}
                inventorySnapshot={initialInventorySnapshot}
                selectedLocationId={selectedLocationId}
                onSelectLocation={setSelectedLocationId}
                onCreateLocation={handleCreateLocation}
                onUpdateLocation={handleUpdateLocation}
                onDeleteLocation={handleDeleteLocation}
                onNavigateToWorkspace={() => undefined}
                canCreateLocation={canCreateLocation}
                qrAssignment={qrAssignment}
                onQrAssigned={(a) => {
                  setQrAssignment(a);
                  if (selectedLocationId)
                    setQrCache((prev) => new Map(prev).set(selectedLocationId, a));
                }}
                onQrUnassigned={() => {
                  setQrAssignment(null);
                  if (selectedLocationId)
                    setQrCache((prev) => new Map(prev).set(selectedLocationId, null));
                }}
              />
            </motion.div>
          </AnimatePresence>
        )}
      </div>

      <AlertDialog
        open={!!pendingCrossBranch}
        onOpenChange={(open) => {
          if (!open && !isSwitchingBranch) handleCancelCrossBranch();
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("crossBranchDialog.title")}</AlertDialogTitle>
            <AlertDialogDescription>{t("crossBranchDialog.description")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            {/* AlertDialogCancel/Action are Radix DialogPrimitive.Close under the
                hood, which fires onOpenChange(false) itself on every click --
                preventDefault() stops that so OUR handlers stay the single
                source of truth for closing (critical for Action: without this,
                a FAILED switch would still have its dialog silently closed by
                Radix before handleConfirmCrossBranch's async result comes back). */}
            <AlertDialogCancel
              onClick={(e) => {
                e.preventDefault();
                handleCancelCrossBranch();
              }}
              disabled={isSwitchingBranch}
            >
              {t("crossBranchDialog.cancel")}
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault();
                handleConfirmCrossBranch();
              }}
              disabled={isSwitchingBranch}
            >
              {isSwitchingBranch
                ? t("crossBranchDialog.switching")
                : t("crossBranchDialog.confirm")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
