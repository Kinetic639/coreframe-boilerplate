"use client";

import { SidebarTrigger } from "@/components/ui/sidebar";
import { InstallAppButton } from "@/components/pwa/install-app-button";
import { Separator } from "@/components/ui/separator";
import { GlobalSearchDialog } from "@/components/v2/global-search/global-search-dialog";
import {
  GlobalScanTrigger,
  GlobalSearchTrigger,
} from "@/components/v2/global-search/global-search-trigger";
import type { SearchEntry } from "@/lib/global-search/types";
import type { SearchSourceId } from "@/lib/global-search/sources";
import { HeaderMessagesLink } from "@/components/v2/messages/header-messages-link";
import { HeaderNotifications } from "./header-notifications";
import { HeaderContacts } from "./header-contacts";
import { HeaderQuickAdd } from "./header-quick-add";
import { ReportFeedbackHost } from "@/components/platform-feedback/report-feedback-dialog";
import type { AmbraWorkApp } from "@repo/app-urls";
import { HeaderAppSwitcher } from "./header-app-switcher";

/**
 * Dashboard Header V2
 *
 * Main header component for Dashboard V2 layout
 * Follows shadcn/ui sidebar-07 pattern
 *
 * Features:
 * - Sidebar toggle button (integrated from shadcn)
 * - Global search palette (Ctrl+K / ⌘K) — pages and actions resolved server-side
 * - Notifications drawer
 * - Contacts drawer
 *
 * Layout:
 * - Left: Sidebar trigger + separator
 * - Center: Search bar
 * - Right: Contacts + Notifications (messages live in the right bar; below lg a header icon)
 *   + the Ambra app switcher
 *
 * Note: Recent activity is accessible via the status bar at the bottom.
 * Note: User menu is available in the sidebar footer.
 */
interface DashboardHeaderV2Props {
  /** Server-resolved global search entries (pages + actions) */
  searchEntries?: SearchEntry[];
  /** Data sources the user may search (scope chips) */
  searchSources?: SearchSourceId[];
  /** Ambra apps this user may open; empty hides the app switcher */
  ambraApps?: AmbraWorkApp[];
}

export function DashboardHeaderV2({
  searchEntries = [],
  searchSources = [],
  ambraApps = [],
}: DashboardHeaderV2Props) {
  return (
    <header className="sticky top-0 z-50 flex h-12 shrink-0 items-center gap-2 border-b bg-surface-canvas transition-[width,height] ease-linear group-has-data-[collapsible=icon]/sidebar-wrapper:h-12">
      <div className="flex items-center gap-2 px-3 md:px-6">
        <SidebarTrigger />
        <Separator orientation="vertical" className="mr-2 h-4" />
      </div>

      {/* Center: Search */}
      <div className="hidden md:flex flex-1 max-w-md">
        <GlobalSearchTrigger variant="bar" />
      </div>

      {/* Right: Quick Add + Contacts + Notifications */}
      <div className="flex items-center gap-1 ml-auto px-3 sm:gap-2 md:px-6">
        {/* Mobile: scan + search icons (scanning is the main way in on the floor) */}
        <div className="flex items-center gap-1 md:hidden">
          <GlobalScanTrigger />
          <GlobalSearchTrigger variant="icon" />
        </div>

        <InstallAppButton />
        <HeaderQuickAdd />
        <HeaderContacts />
        {/* Below lg the messages bar is hidden: the icon opens the Messages page */}
        <HeaderMessagesLink />
        <HeaderNotifications />
        {ambraApps.length > 0 ? <HeaderAppSwitcher apps={ambraApps} /> : null}
      </div>

      {/* Mounted once: both triggers open this palette */}
      <GlobalSearchDialog entries={searchEntries} sources={searchSources} />
      {/* Opened from the user menu or the search palette */}
      <ReportFeedbackHost />
    </header>
  );
}
