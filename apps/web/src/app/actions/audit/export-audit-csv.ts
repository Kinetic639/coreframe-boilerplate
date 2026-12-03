"use server";

import { getTranslations } from "next-intl/server";
import { createClient } from "@/utils/supabase/server";
import { loadDashboardContextV2 } from "@/server/loaders/v2/load-dashboard-context.v2";
import { checkPermission } from "@/lib/utils/permissions";
import { AUDIT_EVENTS_READ } from "@/lib/constants/permissions";
import { projectEvents } from "@/server/audit/projection";
import { getRegistryEntry } from "@/server/audit/event-registry";
import {
  collectReferences,
  batchLoadReferences,
  applyReferenceEnrichment,
} from "@/server/audit/reference-enrichment";
import { eventService } from "@/server/services/event.service";
import { resolveEventSummary, type EventSummaryTranslator } from "@/lib/audit/event-summary";
import {
  fetchPlatformEvents,
  fetchEventForensics,
  validateAuditFilters,
  type AuditFeedFilters,
} from "./_query";
import { toCsv } from "./_csv";

/** Most rows one export returns; narrower dates fetch older entries. */
const EXPORT_MAX_ROWS = 2000;

export type ExportAuditCsvResult =
  | { success: true; data: { csv: string; fileName: string; rowCount: number; limited: boolean } }
  | { success: false; error: string };

/**
 * The audit log (current filters) as a CSV file, newest first, with the same
 * translated summaries as the screen plus IP and browser. Needs
 * audit.events.read. The export itself is logged (audit.events.exported).
 */
export async function exportAuditCsvAction(
  rawFilters?: AuditFeedFilters
): Promise<ExportAuditCsvResult> {
  const filters = validateAuditFilters(rawFilters);

  const context = await loadDashboardContextV2();
  const orgId = context?.app.activeOrgId;
  const userId = context?.user.user?.id;
  if (!orgId || !userId) {
    return { success: false, error: "No active organization" };
  }
  if (!checkPermission(context.user.permissionSnapshot, AUDIT_EVENTS_READ)) {
    return { success: false, error: "Unauthorized" };
  }

  const supabase = await createClient("audit.export");
  const { rows, dbError } = await fetchPlatformEvents(
    supabase,
    orgId,
    EXPORT_MAX_ROWS,
    undefined,
    undefined,
    filters
  );
  if (dbError) {
    console.error("[exportAuditCsvAction] DB query failed", { orgId, error: dbError });
    return { success: false, error: "Failed to load audit log" };
  }

  const projected = projectEvents({
    events: rows,
    context: {
      viewerUserId: userId,
      viewerScope: "audit",
      organizationId: orgId,
      permissions: context.user.permissionSnapshot.allow,
    },
    limit: EXPORT_MAX_ROWS,
    offset: 0,
  });
  const refs = collectReferences(projected.events);
  const events = applyReferenceEnrichment(projected.events, await batchLoadReferences(refs));
  const forensics = await fetchEventForensics(
    orgId,
    events.map((event) => event.id)
  );

  const [t, tCsv, tModules] = await Promise.all([
    getTranslations(),
    getTranslations("activityFeed.csv"),
    getTranslations("activityFeed.filters.modules"),
  ]);
  const translator = t as unknown as EventSummaryTranslator;
  const moduleLabel = (slug: string) => (tModules.has(slug) ? tModules(slug) : slug);

  const csv = toCsv([
    [
      tCsv("time"),
      tCsv("actor"),
      tCsv("module"),
      tCsv("action"),
      tCsv("summary"),
      tCsv("entityType"),
      tCsv("entityId"),
      tCsv("branch"),
      tCsv("ip"),
      tCsv("userAgent"),
    ],
    ...events.map((event) => {
      const extra = forensics.get(event.id);
      const slug = getRegistryEntry(event.action_key)?.moduleSlug ?? "";
      return [
        event.created_at,
        event.actor_display,
        moduleLabel(slug),
        event.action_key,
        resolveEventSummary(translator, event),
        event.entity_type,
        event.entity_id,
        event.branch_id ?? "",
        extra?.ip_address ?? "",
        extra?.user_agent ?? "",
      ];
    }),
  ]);

  const fileName = `audyt-${new Date().toISOString().slice(0, 10)}.csv`;

  await eventService.emit({
    actionKey: "audit.events.exported",
    actorType: "user",
    actorUserId: userId,
    organizationId: orgId,
    entityType: "organization",
    entityId: orgId,
    eventTier: "enhanced",
    metadata: {
      row_count: events.length,
      file_name: fileName,
      module_filter: filters.module ?? null,
      date_from: filters.from ?? null,
      date_to: filters.to ?? null,
    },
  });

  return {
    success: true,
    data: { csv, fileName, rowCount: events.length, limited: rows.length >= EXPORT_MAX_ROWS },
  };
}
