"use client";

import * as React from "react";
import { useTransition } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ChevronsUpDown, Building2, Check } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@/components/ui/sidebar";
import { useAppStoreV2 } from "@/lib/stores/v2/app-store";
import { changeBranch } from "@/app/actions/shared/changeBranch";
import { useRouter } from "@/i18n/navigation";
import { toast } from "react-toastify";
import type { BranchDataV2 } from "@/lib/stores/v2/app-store";

// Branch-neutral safe route to land on after a switch. Static (no branch-bound
// data), so it can never 404 or resolve to a stale/inaccessible object under
// the new branch context. Already used elsewhere as the canonical "go home"
// destination (see components/v2/layout/quick-switcher.tsx).
const SAFE_ROUTE_AFTER_BRANCH_SWITCH = "/dashboard/start";

interface SidebarBranchSwitcherProps {
  /** Server-computed accessible branches for the current user */
  branches: BranchDataV2[];
  /** Server-resolved active branch ID */
  activeBranchId: string | null;
}

/** Shared switch flow for every branch switcher (sidebar and status bar). */
function useBranchSwitch(branches: BranchDataV2[], activeBranchId: string | null) {
  const [isPending, startTransition] = useTransition();
  const router = useRouter();
  const queryClient = useQueryClient();

  // Branch list comes from server-computed props — NOT from the store.
  // activeBranchId from the store is used for display (updated optimistically on switch).
  // The prop is the server-authoritative initial value and SSR fallback.
  const { activeOrg, setActiveBranch, activeBranchId: storeActiveBranchId } = useAppStoreV2();

  // Prefer store value (reflects optimistic switch), fall back to server prop for SSR
  const currentActiveBranchId = storeActiveBranchId ?? activeBranchId;
  const activeBranch = branches.find((b) => b.id === currentActiveBranchId) ?? null;

  const handleBranchSelect = (branchId: string) => {
    if (branchId === currentActiveBranchId) return;

    startTransition(async () => {
      try {
        const result = await changeBranch(branchId);
        if (!result.success) {
          toast.error("error" in result ? result.error : "Failed to switch branch");
          return;
        }

        // Server-confirmed switch only past this point. Update the client store,
        // then move off any branch-bound object route and force Server Components
        // to re-render against the new active branch — otherwise the sidebar shows
        // the new branch while the page body keeps rendering the old one.
        setActiveBranch(branchId);
        toast.success("Branch switched successfully");
        router.replace(SAFE_ROUTE_AFTER_BRANCH_SWITCH);
        router.refresh();
        // Cached lists were read under the old branch (e.g. branch tasks,
        // visible only in their active branch): read them again.
        void queryClient.invalidateQueries();
      } catch (error) {
        console.error("Failed to change branch:", error);
        toast.error("Failed to switch branch");
      }
    });
  };

  return { activeOrg, activeBranch, currentActiveBranchId, isPending, handleBranchSelect };
}

function BranchMenuItems({
  branches,
  currentActiveBranchId,
  isPending,
  onSelect,
}: {
  branches: BranchDataV2[];
  currentActiveBranchId: string | null;
  isPending: boolean;
  onSelect: (branchId: string) => void;
}) {
  return (
    <>
      {branches.map((branch) => (
        <DropdownMenuItem
          key={branch.id}
          onClick={() => onSelect(branch.id)}
          className="gap-2 p-2"
          disabled={isPending}
        >
          <div className="flex size-6 items-center justify-center rounded-sm border">
            <Building2 className="size-4 shrink-0" />
          </div>
          <span className="flex-1">{branch.name}</span>
          {currentActiveBranchId === branch.id && (
            <Check className="size-4 text-muted-foreground" />
          )}
        </DropdownMenuItem>
      ))}
    </>
  );
}

/** Compact switcher for the status bar: the active branch name, opening upwards. */
export function StatusBarBranchSwitcher({ branches, activeBranchId }: SidebarBranchSwitcherProps) {
  const { activeOrg, activeBranch, currentActiveBranchId, isPending, handleBranchSelect } =
    useBranchSwitch(branches, activeBranchId);
  if (!activeOrg || !activeBranch) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          disabled={isPending}
          data-testid="statusbar-branch-switcher"
          title={activeOrg.name ?? undefined}
          className="inline-flex h-6 min-w-0 max-w-full items-center gap-1.5 rounded px-2 text-xs font-medium text-foreground/80 transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60 data-[state=open]:bg-accent"
        >
          <Building2 aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
          <span data-testid="statusbar-branch-name" className="truncate">
            {activeBranch.name}
          </span>
          <ChevronsUpDown aria-hidden="true" className="size-3 shrink-0 text-muted-foreground" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent className="min-w-56 rounded-lg" align="center" side="top" sideOffset={6}>
        <BranchMenuItems
          branches={branches}
          currentActiveBranchId={currentActiveBranchId}
          isPending={isPending}
          onSelect={handleBranchSelect}
        />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function SidebarBranchSwitcher({ branches, activeBranchId }: SidebarBranchSwitcherProps) {
  const { isMobile } = useSidebar();
  const { activeOrg, activeBranch, currentActiveBranchId, isPending, handleBranchSelect } =
    useBranchSwitch(branches, activeBranchId);

  if (!activeOrg || !activeBranch) {
    return null;
  }

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <SidebarMenuButton
              size="default"
              className="data-[state=open]:bg-sidebar-accent data-[state=open]:text-sidebar-accent-foreground group-data-[collapsible=icon]:!p-1"
              disabled={isPending}
              tooltip={activeBranch.name}
              data-testid="sidebar-branch-switcher"
            >
              <div className="flex aspect-square size-6 items-center justify-center rounded bg-sidebar-primary text-sidebar-primary-foreground shrink-0">
                <Building2 className="size-3.5" />
              </div>
              <span className="truncate font-medium flex-1 text-left text-sm group-data-[collapsible=icon]:hidden">
                {activeBranch.name}
              </span>
              <ChevronsUpDown className="ml-auto group-data-[collapsible=icon]:hidden" />
            </SidebarMenuButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            className="w-[--radix-dropdown-menu-trigger-width] min-w-56 rounded-lg"
            align="start"
            side={isMobile ? "bottom" : "right"}
            sideOffset={4}
          >
            <DropdownMenuLabel className="text-xs text-muted-foreground">
              Branches
            </DropdownMenuLabel>
            <BranchMenuItems
              branches={branches}
              currentActiveBranchId={currentActiveBranchId}
              isPending={isPending}
              onSelect={handleBranchSelect}
            />
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}
