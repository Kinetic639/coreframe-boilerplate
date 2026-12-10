"use client";

import { CompactBreadcrumbs } from "@/components/v2/layout/compact-breadcrumbs";
import { DashboardStatusBarActivity } from "@/components/activity/DashboardStatusBarActivity";
import { StatusBarBranchSwitcher } from "@/app/[locale]/dashboard/_components/sidebar-branch-switcher";
import type { ProjectedEvent } from "@/server/audit/types";
import type { BranchDataV2 } from "@/lib/stores/v2/app-store";

// ---------------------------------------------------------------------------
// Props
// ---------------------------------------------------------------------------

interface DashboardStatusBarProps {
  /** SSR-loaded single latest event for the compact activity preview */
  initialLatestEvent: ProjectedEvent | null;
  /** Server-computed accessible branches, for the compact branch switcher */
  branches?: BranchDataV2[];
  /** Server-resolved active branch ID */
  activeBranchId?: string | null;
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export function DashboardStatusBar({
  initialLatestEvent,
  branches = [],
  activeBranchId = null,
}: DashboardStatusBarProps) {
  // TODO: Make breadcrumbs dynamic based on current route/page context
  const breadcrumbs = [{ label: "Dashboard", href: "/dashboard/start" }];

  return (
    <div className="sticky bottom-0 z-20 grid h-8 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-3 border-t bg-surface-canvas px-3 text-xs sm:px-6">
      <div className="flex min-w-0 items-center space-x-2">
        <CompactBreadcrumbs breadcrumbs={breadcrumbs} />
      </div>
      <div className="flex min-w-0 justify-center">
        <StatusBarBranchSwitcher branches={branches} activeBranchId={activeBranchId} />
      </div>
      <div className="flex min-w-0 justify-end">
        <DashboardStatusBarActivity initialLatestEvent={initialLatestEvent} />
      </div>
    </div>
  );
}
