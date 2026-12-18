import { cache } from "react";
import { loadMyAmbraApps } from "@/server/ambra-apps/load-my-ambra-apps";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "@/i18n/navigation";
import { getLocale } from "next-intl/server";
import { loadDashboardContextV2 } from "@/server/loaders/v2/load-dashboard-context.v2";
import { AdminEntitlementsService } from "@/server/services/admin-entitlements.service";
import { EntitlementsService } from "@/server/services/entitlements-service";
import { buildSidebarModel } from "@/server/sidebar/build-sidebar-model";
import { buildSearchEntries } from "@/lib/global-search/build-entries";
import { resolveSearchSources } from "@/lib/global-search/sources";
import { createClient } from "@/utils/supabase/server";
import { UserToolsService } from "@/server/services/tools.service";
import { getLatestActivityAction } from "@/app/actions/audit/get-latest-activity";
import type { SidebarItem } from "@/lib/types/v2/sidebar";
import { DashboardV2Providers } from "./_providers";
import { loadPlatformAdminIds } from "@/server/services/platform-admins.service";
import { PlatformAdminsProvider } from "@/components/v2/platform-admin/platform-admins-context";
import { DashboardShell } from "./_components/dashboard-shell";
import { getCachedSiteSettings } from "@/server/services/site-settings.cached";
import { DashboardColorThemeLoader } from "./_components/dashboard-color-theme-loader";

// Authenticated area — never indexable, regardless of whether an individual
// dashboard page sets its own metadata via generateDashboardMetadata().
export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

// Root tools child — matches the main tools page (/dashboard/tools).
// Added as the first child when pinned tools are injected so the parent
// group is active whenever the user is on the root tools page.
const TOOLS_ROOT_CHILD: SidebarItem = {
  id: "tools.root",
  title: "Tools",
  titleKey: "modules.tools.titleSidebar",
  iconKey: "tools",
  href: "/dashboard/tools",
  match: { exact: "/dashboard/tools" },
};

/**
 * Per-request memoized fetch of pinned tools for the sidebar.
 *
 * Uses a minimal join query (tool_slug + tools_catalog name) instead of two
 * parallel full-row fetches. React.cache() deduplicates within a single SSR
 * request so multiple server components querying the same userId never re-hit
 * the database.
 *
 * State scoping: user_enabled_tools has no org_id — tool state is user-global.
 */
/**
 * Whether the user may open the Admin Panel (the link in the user menu).
 * One read of the user's own admin_entitlements row. The full admin context
 * (loadAdminContextV2) also asked Supabase Auth for the user and loaded the
 * profile and avatar on every dashboard render, only for this flag. The Admin
 * Panel itself still loads the full context and checks the session there.
 */
async function loadIsAdmin(userId: string): Promise<boolean> {
  if (!userId) return false;
  const supabase = await createClient();
  const entitlements = await AdminEntitlementsService.loadAdminEntitlements(supabase, userId);
  return entitlements?.enabled ?? false;
}

const fetchPinnedToolsForSidebar = cache(async (userId: string) => {
  if (!userId) return [];
  const supabase = await createClient();
  const result = await UserToolsService.listPinnedToolsForSidebar(supabase, userId);
  return result.success ? result.data : [];
});

/**
 * Injects pinned tools as children of the "tools" sidebar item, turning it
 * into a collapsible group. Skips silently if the tools item was pruned (no tools.read permission).
 */
async function injectPinnedToolsIntoSidebar(
  model: ReturnType<typeof buildSidebarModel>,
  userId: string
): Promise<ReturnType<typeof buildSidebarModel>> {
  const toolsIndex = model.main.findIndex((item) => item.id === "tools");
  if (toolsIndex === -1) return model;

  const pinned = await fetchPinnedToolsForSidebar(userId);

  const pinnedChildren: SidebarItem[] = pinned.map(
    (pt) =>
      ({
        id: `tools.pinned.${pt.tool_slug}`,
        title: pt.name,
        iconKey: "tools" as const,
        href: `/dashboard/tools/${pt.tool_slug}`,
        match: { exact: `/dashboard/tools/${pt.tool_slug}` },
      }) satisfies SidebarItem
  );

  const updatedMain = model.main.map((item) => {
    if (item.id !== "tools") return item;
    return {
      ...item,
      // Remove href so the L1 item acts as a group trigger, not a link
      href: undefined,
      // Root tools page first, then pinned tools
      children: [TOOLS_ROOT_CHILD, ...pinnedChildren],
    };
  });

  return { ...model, main: updatedMain };
}

/**
 * Dashboard V2 Layout
 *
 * Server layout component that:
 * 1. Loads context server-side via loadDashboardContextV2()
 * 2. Redirects to sign-in if no context (unauthenticated)
 * 3. Loads entitlements for sidebar filtering
 * 4. Builds sidebar model server-side (SSR)
 * 5. Passes context to DashboardV2Providers for client hydration
 * 6. Renders sidebar and main content area
 *
 * Pattern: Server loads → Client hydrates → Components use data
 */
export default async function DashboardV2Layout({ children }: { children: React.ReactNode }) {
  // Load context server-side
  const context = await loadDashboardContextV2();
  const locale = await getLocale();

  // Unauthenticated — redirect to sign-in, preserving the requested URL so the
  // user lands back here after a successful login (signInAction honours returnUrl).
  // x-pathname is set by proxy.ts from request.nextUrl.pathname — server-controlled,
  // not spoofable. We validate it starts with "/" to prevent open-redirect attacks.
  if (!context) {
    const headersList = await headers();
    const rawPath = headersList.get("x-pathname") ?? "";
    const safeReturnUrl = rawPath.startsWith("/") && rawPath !== "/" ? rawPath : undefined;
    if (safeReturnUrl) {
      return redirect({
        href: { pathname: "/sign-in", query: { returnUrl: safeReturnUrl } },
        locale,
      });
    }
    return redirect({ href: "/sign-in", locale });
  }

  // Authenticated but no org membership — show protection screen, not broken shell
  if (!context.app.activeOrgId) {
    return redirect({ href: "/onboarding", locale });
  }

  const userId = context.user?.user?.id ?? "";

  // Independent loads run together: entitlements, pinned tools, admin
  // entitlements and the latest activity event do not depend on each other.
  // Entitlements are null-safe (fail-closed if the org has none).
  const [
    entitlements,
    pinnedTools,
    isAdmin,
    latestActivityResult,
    myApps,
    platformAdminIds,
    siteSettings,
  ] = await Promise.all([
    EntitlementsService.loadEntitlements(context.app.activeOrgId),
    fetchPinnedToolsForSidebar(userId),
    loadIsAdmin(userId),
    getLatestActivityAction(),
    loadMyAmbraApps(context.app.activeOrgId),
    createClient().then(loadPlatformAdminIds),
    // Admin Panel switches for the update notes; on if the settings cannot be read
    getCachedSiteSettings().catch(() => null),
  ]);

  // A portal-only account (plan or permission without the ERP) goes to the app
  // chooser. If the rule could not run, the ERP stays open as before.
  if (myApps.ok && !myApps.apps.includes("erp")) {
    return redirect({ href: "/apps", locale });
  }
  void pinnedTools; // warms the per-request cache read by injectPinnedToolsIntoSidebar

  // Build sidebar model server-side (deterministic, permission-filtered)
  const rawSidebarModel = buildSidebarModel(context.app, context.user, entitlements, locale);

  // Inject pinned tools as children of the "tools" sidebar item
  const sidebarModel = await injectPinnedToolsIntoSidebar(rawSidebarModel, userId);

  // Global search (Ctrl+K): sidebar pages + search-only pages and actions,
  // filtered with the same permissions and entitlements as the sidebar
  const searchEntries = buildSearchEntries(sidebarModel, {
    locale,
    permissionSnapshot: context.user.permissionSnapshot,
    entitlements,
    context: {
      activeOrgId: context.app.activeOrgId,
      activeBranchId: context.app.activeBranchId,
      userModules: context.app.userModules,
    },
  });

  // Data sources the user may search (scope chips); the server action re-checks them
  const searchSources = resolveSearchSources(
    context.user.permissionSnapshot,
    entitlements?.enabled_modules ?? []
  );

  const initialLatestEvent = latestActivityResult.success ? latestActivityResult.data.event : null;

  return (
    <>
      <DashboardColorThemeLoader />
      <DashboardV2Providers context={context}>
        <PlatformAdminsProvider userIds={platformAdminIds}>
          <DashboardShell
            sidebarModel={sidebarModel}
            searchEntries={searchEntries}
            searchSources={searchSources}
            ambraApps={myApps.apps}
            isAdmin={isAdmin}
            accessibleBranches={context.app.accessibleBranches}
            activeBranchId={context.app.activeBranchId}
            initialLatestEvent={initialLatestEvent}
            versionNotices={{
              updatePrompt: siteSettings?.versionUpdatePromptEnabled ?? true,
              whatsNew: siteSettings?.versionWhatsNewEnabled ?? true,
            }}
          >
            {children}
          </DashboardShell>
        </PlatformAdminsProvider>
      </DashboardV2Providers>
    </>
  );
}
// Force rebuild: 1769765116
