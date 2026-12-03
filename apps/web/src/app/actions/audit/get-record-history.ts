"use server";

import { createClient } from "@/utils/supabase/server";
import { loadDashboardContextV2 } from "@/server/loaders/v2/load-dashboard-context.v2";
import { checkPermission } from "@/lib/utils/permissions";
import { AUDIT_EVENTS_READ } from "@/lib/constants/permissions";
import { loadRecordHistory, type RecordHistoryPage } from "@/server/audit/record-history";
import { TRACKED_TABLES } from "@/server/audit/tracked-tables";

const TRACKED = new Set<string>(TRACKED_TABLES);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type GetRecordHistoryResult =
  | { success: true; data: RecordHistoryPage }
  | { success: false; error: string };

/**
 * Next page of a record's change history ("Historia zmian" tab).
 * Needs audit.events.read; the database function checks it again.
 */
export async function getRecordHistoryAction(
  tableName: string,
  recordId: string,
  before?: string | null
): Promise<GetRecordHistoryResult> {
  if (!TRACKED.has(tableName) || !UUID.test(recordId)) {
    return { success: false, error: "Invalid record" };
  }
  if (before && Number.isNaN(Date.parse(before))) {
    return { success: false, error: "Invalid cursor" };
  }

  const context = await loadDashboardContextV2();
  const orgId = context?.app.activeOrgId;
  if (!orgId || !context?.user.user?.id) {
    return { success: false, error: "No active organization" };
  }
  if (!checkPermission(context.user.permissionSnapshot, AUDIT_EVENTS_READ)) {
    return { success: false, error: "Unauthorized" };
  }

  const supabase = await createClient("audit.record_history");
  const page = await loadRecordHistory(supabase, orgId, tableName, recordId, before);
  return page ? { success: true, data: page } : { success: false, error: "Failed to load" };
}
