"use server";

import { createClient } from "@/utils/supabase/server";
import { loadDashboardContextV2 } from "@/server/loaders/v2/load-dashboard-context.v2";
import { checkPermission } from "@/lib/utils/permissions";
import { ANALYTICS_ACTIVITY_READ } from "@/lib/constants/permissions";
import { projectEvents, type ProjectionResult } from "@/server/audit/projection";
import {
  collectReferences,
  batchLoadReferences,
  applyReferenceEnrichment,
} from "@/server/audit/reference-enrichment";
import {
  fetchPlatformEvents,
  computeFetchLimit,
  validatePagination,
  validateBranchId,
  DEFAULT_PAGE_LIMIT,
} from "./_query";

export type GetOrgActivityResult =
  | { success: true; data: ProjectionResult }
  | { success: false; error: string };

/**
 * Returns organization-visible activity events.
 *
 * Scope: org — events visible to org members and admins.
 * Requires analytics.activity.read (same as the page that shows it).
 * Sensitive fields and ip/ua are stripped by the projection layer.
 * RLS on platform_events returns organisation-wide rows only to holders of
 * events.org_activity.read (or branch-wide for a branch grant).
 *
 * Pagination is validated server-side before use.
 * Query strategy: bounded fetch of (offset + limit) * 2, capped at 500.
 * Buffer accounts for auditor-only events being filtered out by projection.
 *
 * @param rawLimit   Page size (clamped 1–50 server-side).
 * @param rawOffset  Zero-based offset (clamped ≥ 0 server-side).
 * @param rawBranchId Optional branch UUID. When provided, results are scoped to
 *                   events with branch_id = branchId. Invalid UUIDs are silently
 *                   ignored and the unfiltered feed is returned instead.
 */
export async function getOrgActivityAction(
  rawLimit = DEFAULT_PAGE_LIMIT,
  rawOffset = 0,
  rawBranchId?: string
): Promise<GetOrgActivityResult> {
  const { limit, offset } = validatePagination(rawLimit, rawOffset);
  const branchId = validateBranchId(rawBranchId);

  const context = await loadDashboardContextV2();
  if (!context?.app.activeOrgId || !context.user.user?.id) {
    return { success: false, error: "No active organization" };
  }

  if (!checkPermission(context.user.permissionSnapshot, ANALYTICS_ACTIVITY_READ)) {
    return { success: false, error: "Unauthorized" };
  }

  const userId = context.user.user.id;
  const orgId = context.app.activeOrgId;
  const supabase = await createClient();

  const { rows, dbError } = await fetchPlatformEvents(
    supabase,
    orgId,
    computeFetchLimit(offset, limit),
    undefined,
    branchId
  );

  if (dbError) {
    console.error("[getOrgActivityAction] DB query failed", {
      orgId,
      userId,
      error: dbError,
    });
    return { success: false, error: "Failed to load activity" };
  }

  const result = projectEvents({
    events: rows,
    context: {
      viewerUserId: userId,
      viewerScope: "org",
      organizationId: orgId,
      permissions: context.user.permissionSnapshot.allow,
    },
    limit,
    offset,
  });

  // Batch-enrich all entity references (actor, target user, role, branch) — best effort, non-fatal.
  const refs = collectReferences(result.events);
  const ctx = await batchLoadReferences(refs);
  const enrichedEvents = applyReferenceEnrichment(result.events, ctx);

  return { success: true, data: { ...result, events: enrichedEvents } };
}
