import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { ServiceResult } from "@/server/services/kanban-boards.service";
import {
  ABSENCE_KINDS,
  type AbsenceKind,
  type PlanningAbsence,
} from "@/lib/types/planning-absences";
import type { ListAbsencesInput, SaveAbsenceInput } from "@/lib/validations/planning-absences";

const ABSENCE_FIELDS =
  "id, user_id, kind, start_date, end_date, status, note, approved_by, created_by";
/** Enough for a team over a year; the view asks for at most a month or so. */
const ABSENCE_LIST_LIMIT = 1000;

function failure(e: unknown): { success: false; error: string } {
  return { success: false, error: e instanceof Error ? e.message : "Unexpected error" };
}

export function mapAbsence(row: Record<string, unknown>): PlanningAbsence {
  const kind = (ABSENCE_KINDS as readonly string[]).includes(row.kind as string)
    ? (row.kind as AbsenceKind)
    : "other";
  return {
    id: String(row.id),
    userId: String(row.user_id),
    kind,
    startDate: String(row.start_date),
    endDate: String(row.end_date),
    status: row.status === "approved" ? "approved" : "requested",
    note: typeof row.note === "string" && row.note.length > 0 ? row.note : null,
    approvedBy: typeof row.approved_by === "string" ? row.approved_by : null,
    createdBy: typeof row.created_by === "string" ? row.created_by : null,
  };
}

/** Readable reasons for the database's own refusals. */
function absenceError(message: string): string {
  if (message.includes("planning_absence_user_not_member")) return "Person is not a member";
  if (message.includes("planning_absence_approve_denied")) return "Insufficient permissions";
  if (message.includes("row-level security")) return "Insufficient permissions";
  return message;
}

export const PlanningAbsencesService = {
  /** Absences that touch the days (RLS limits them to what the caller may see). */
  async list(
    supabase: SupabaseClient,
    orgId: string,
    range: ListAbsencesInput
  ): Promise<ServiceResult<PlanningAbsence[]>> {
    try {
      const { data, error } = await supabase
        .from("planning_absences")
        .select(ABSENCE_FIELDS)
        .eq("organization_id", orgId)
        .lte("start_date", range.rangeEnd)
        .gte("end_date", range.rangeStart)
        .order("start_date", { ascending: true })
        .limit(ABSENCE_LIST_LIMIT);
      if (error) return { success: false, error: error.message };
      return { success: true, data: (data ?? []).map(mapAbsence) };
    } catch (e) {
      return failure(e);
    }
  },

  /** Adds or changes an absence. Status and approval are set by the database. */
  async save(
    supabase: SupabaseClient,
    orgId: string,
    input: SaveAbsenceInput
  ): Promise<ServiceResult<PlanningAbsence>> {
    try {
      const values = {
        user_id: input.userId,
        kind: input.kind,
        start_date: input.startDate,
        end_date: input.endDate,
        note: input.note ? input.note : null,
      };
      const query = input.id
        ? supabase
            .from("planning_absences")
            .update(values)
            .eq("organization_id", orgId)
            .eq("id", input.id)
        : supabase
            .from("planning_absences")
            .insert({ ...values, organization_id: orgId, status: "requested" });
      const { data, error } = await query.select(ABSENCE_FIELDS).maybeSingle();
      if (error) return { success: false, error: absenceError(error.message) };
      if (!data) return { success: false, error: "Absence not found" };
      return { success: true, data: mapAbsence(data) };
    } catch (e) {
      return failure(e);
    }
  },

  async approve(
    supabase: SupabaseClient,
    orgId: string,
    id: string
  ): Promise<ServiceResult<PlanningAbsence>> {
    try {
      const { data, error } = await supabase
        .from("planning_absences")
        .update({ status: "approved" })
        .eq("organization_id", orgId)
        .eq("id", id)
        .select(ABSENCE_FIELDS)
        .maybeSingle();
      if (error) return { success: false, error: absenceError(error.message) };
      if (!data) return { success: false, error: "Absence not found" };
      return { success: true, data: mapAbsence(data) };
    } catch (e) {
      return failure(e);
    }
  },

  async remove(supabase: SupabaseClient, orgId: string, id: string): Promise<ServiceResult<void>> {
    try {
      const { data, error } = await supabase
        .from("planning_absences")
        .delete()
        .eq("organization_id", orgId)
        .eq("id", id)
        .select("id");
      if (error) return { success: false, error: absenceError(error.message) };
      if (!data || data.length === 0) return { success: false, error: "Absence not found" };
      return { success: true, data: undefined };
    } catch (e) {
      return failure(e);
    }
  },
};
