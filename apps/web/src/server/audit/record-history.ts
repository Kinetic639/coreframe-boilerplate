import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { fetchUserDisplayNames } from "./reference-enrichment";

/** One row of audit.record_changes as returned by public.audit_record_history(). */
interface RecordChangeRow {
  id: string;
  changed_at: string;
  table_name: string;
  record_id: string | null;
  op: "INSERT" | "UPDATE" | "DELETE";
  actor_user_id: string | null;
  changed_fields: string[] | null;
  old_values: Record<string, unknown> | null;
  new_values: Record<string, unknown> | null;
  client_info: string | null;
}

export interface RecordFieldChange {
  field: string;
  from: string | null;
  to: string | null;
}

export interface RecordHistoryEntry {
  id: string;
  changedAt: string;
  /** Table of the changed row: the record itself or one of its child rows (lines, comments). */
  tableName: string;
  op: RecordChangeRow["op"];
  actorUserId: string | null;
  actorName: string | null;
  /** The app operation (`op=` from x-client-info), when the request named one. */
  operation: string | null;
  changes: RecordFieldChange[];
}

export interface RecordHistoryPage {
  entries: RecordHistoryEntry[];
  /** Pass as `before` to load the next page; null when there is no more. */
  nextBefore: string | null;
}

export const RECORD_HISTORY_PAGE_SIZE = 30;

/** Columns that only repeat what the entry already says (who, when, which org). */
const HIDDEN_FIELDS = new Set([
  "id",
  "organization_id",
  "branch_id",
  "created_at",
  "created_by",
  "updated_by",
  "deleted_by",
]);

const MAX_VALUE_LENGTH = 200;

function formatValue(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return text.length > MAX_VALUE_LENGTH ? `${text.slice(0, MAX_VALUE_LENGTH)}…` : text;
}

export function parseOperation(clientInfo: string | null): string | null {
  const match = clientInfo?.match(/(?:^|;\s*)op=([0-9a-zA-Z._-]+)/);
  return match ? match[1] : null;
}

export function toFieldChanges(
  row: Pick<RecordChangeRow, "op" | "changed_fields" | "old_values" | "new_values">
): RecordFieldChange[] {
  const oldValues = row.old_values ?? {};
  const newValues = row.new_values ?? {};
  const fields =
    row.op === "UPDATE"
      ? (row.changed_fields ?? Object.keys(newValues))
      : Object.keys(row.op === "INSERT" ? newValues : oldValues);

  return fields
    .filter((field) => !HIDDEN_FIELDS.has(field))
    .map((field) => ({
      field,
      from: row.op === "INSERT" ? null : formatValue(oldValues[field]),
      to: row.op === "DELETE" ? null : formatValue(newValues[field]),
    }))
    .filter((change) => row.op === "UPDATE" || change.from !== null || change.to !== null)
    .sort((a, b) => a.field.localeCompare(b.field));
}

/**
 * Change history of one record from the automatic change trail, newest first.
 * The database function checks audit.events.read for the signed-in user; a
 * user without it gets an error, returned here as null.
 */
export async function loadRecordHistory(
  supabase: SupabaseClient,
  organizationId: string,
  tableName: string,
  recordId: string,
  before?: string | null
): Promise<RecordHistoryPage | null> {
  // audit_record_history is not in the generated types yet.
  const { data, error } = await (supabase as any).rpc("audit_record_history", {
    p_organization_id: organizationId,
    p_table_name: tableName,
    p_record_id: recordId,
    p_before: before ?? null,
    p_limit: RECORD_HISTORY_PAGE_SIZE + 1,
  });

  if (error) {
    console.warn("[record-history] load failed", { tableName, error: error.message });
    return null;
  }

  const rows = (data ?? []) as RecordChangeRow[];
  const page = rows.slice(0, RECORD_HISTORY_PAGE_SIZE);
  const actorIds = [
    ...new Set(page.map((r) => r.actor_user_id).filter((id): id is string => !!id)),
  ];
  const names =
    actorIds.length > 0 ? await fetchUserDisplayNames(actorIds) : new Map<string, string>();

  return {
    entries: page.map((row) => ({
      id: row.id,
      changedAt: row.changed_at,
      tableName: row.table_name,
      op: row.op,
      actorUserId: row.actor_user_id,
      actorName: row.actor_user_id ? (names.get(row.actor_user_id) ?? null) : null,
      operation: parseOperation(row.client_info),
      changes: toFieldChanges(row),
    })),
    nextBefore: rows.length > RECORD_HISTORY_PAGE_SIZE ? page[page.length - 1].changed_at : null,
  };
}
