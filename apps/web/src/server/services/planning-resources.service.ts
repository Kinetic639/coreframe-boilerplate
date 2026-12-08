import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { ServiceResult } from "@/server/services/kanban-boards.service";
import {
  RESOURCE_KINDS,
  type PlanningResource,
  type ResourceConflict,
  type ResourceKind,
} from "@/lib/types/planning-resources";
import type { SaveResourceInput } from "@/lib/validations/planning-resources";
import type { CalendarScheduleInput } from "@/lib/validations/planning-calendar";
import { addDaysToDateOnly } from "@/lib/planning/recurrence-occurrences";
import { dateOnlyToZonedIso } from "@/lib/planning/calendar-dates";

const RESOURCE_FIELDS = "id, name, kind, color, description, is_active";
const RESOURCE_LIST_LIMIT = 500;

function failure(e: unknown): { success: false; error: string } {
  return { success: false, error: e instanceof Error ? e.message : "Unexpected error" };
}

export function mapResource(row: Record<string, unknown>): PlanningResource {
  const kind = (RESOURCE_KINDS as readonly string[]).includes(row.kind as string)
    ? (row.kind as ResourceKind)
    : "other";
  return {
    id: String(row.id),
    name: String(row.name),
    kind,
    color: typeof row.color === "string" ? row.color : null,
    description:
      typeof row.description === "string" && row.description.length > 0 ? row.description : null,
    isActive: row.is_active !== false,
  };
}

/** Readable reasons for the database's own refusals. */
function resourceError(message: string, code?: string): string {
  if (code === "23505") return "A resource with this name already exists";
  if (message.includes("row-level security")) return "Insufficient permissions";
  return message;
}

/**
 * The moments a schedule takes: an all-day one from the start of its first
 * day to the start of the day after its last, in its own zone.
 */
export function scheduleBounds(schedule: CalendarScheduleInput): { start: string; end: string } {
  if (schedule.allDay === true) {
    return {
      start: dateOnlyToZonedIso(schedule.startDate, schedule.timezone, { hour: 0 }),
      end: dateOnlyToZonedIso(addDaysToDateOnly(schedule.endDate, 1), schedule.timezone, {
        hour: 0,
      }),
    };
  }
  const timed = schedule as Extract<CalendarScheduleInput, { allDay: false }>;
  return { start: timed.startAt, end: timed.endAt };
}

export const PlanningResourcesService = {
  async list(
    supabase: SupabaseClient,
    orgId: string,
    includeInactive = false
  ): Promise<ServiceResult<PlanningResource[]>> {
    try {
      let query = supabase
        .from("planning_resources")
        .select(RESOURCE_FIELDS)
        .eq("organization_id", orgId)
        .is("deleted_at", null);
      if (!includeInactive) query = query.eq("is_active", true);
      const { data, error } = await query
        .order("name", { ascending: true })
        .limit(RESOURCE_LIST_LIMIT);
      if (error) return { success: false, error: resourceError(error.message, error.code) };
      return { success: true, data: (data ?? []).map(mapResource) };
    } catch (e) {
      return failure(e);
    }
  },

  async save(
    supabase: SupabaseClient,
    orgId: string,
    input: SaveResourceInput
  ): Promise<ServiceResult<PlanningResource>> {
    try {
      const fields = {
        name: input.name.trim(),
        kind: input.kind,
        color: input.color ?? null,
        description: input.description?.trim() || null,
      };
      const query = input.id
        ? supabase
            .from("planning_resources")
            .update(fields)
            .eq("id", input.id)
            .eq("organization_id", orgId)
            .is("deleted_at", null)
        : supabase.from("planning_resources").insert({ ...fields, organization_id: orgId });
      const { data, error } = await query.select(RESOURCE_FIELDS).single();
      if (error) return { success: false, error: resourceError(error.message, error.code) };
      return { success: true, data: mapResource(data) };
    } catch (e) {
      return failure(e);
    }
  },

  async setActive(
    supabase: SupabaseClient,
    orgId: string,
    id: string,
    isActive: boolean
  ): Promise<ServiceResult<PlanningResource>> {
    try {
      const { data, error } = await supabase
        .from("planning_resources")
        .update({ is_active: isActive })
        .eq("id", id)
        .eq("organization_id", orgId)
        .is("deleted_at", null)
        .select(RESOURCE_FIELDS)
        .single();
      if (error) return { success: false, error: resourceError(error.message, error.code) };
      return { success: true, data: mapResource(data) };
    } catch (e) {
      return failure(e);
    }
  },

  /** Removes a resource; its past bookings keep their dates and lose the link. */
  async remove(supabase: SupabaseClient, orgId: string, id: string): Promise<ServiceResult<void>> {
    try {
      const { error } = await supabase
        .from("planning_resources")
        .update({ deleted_at: new Date().toISOString(), is_active: false })
        .eq("id", id)
        .eq("organization_id", orgId)
        .is("deleted_at", null);
      if (error) return { success: false, error: resourceError(error.message, error.code) };
      return { success: true, data: undefined };
    } catch (e) {
      return failure(e);
    }
  },

  /** Other bookings of the resource that overlap the schedule. */
  async findConflicts(
    supabase: SupabaseClient,
    orgId: string,
    resourceId: string,
    schedule: CalendarScheduleInput,
    excludeEventId?: string
  ): Promise<ServiceResult<ResourceConflict[]>> {
    try {
      const bounds = scheduleBounds(schedule);
      const { data, error } = await supabase.rpc("planning_resource_conflicts", {
        p_org_id: orgId,
        p_resource_id: resourceId,
        p_start: bounds.start,
        p_end: bounds.end,
        p_exclude_event_id: excludeEventId ?? null,
      });
      if (error) return { success: false, error: error.message };
      return {
        success: true,
        data: ((data ?? []) as Array<Record<string, unknown>>).map((row) => ({
          eventId: String(row.event_id),
          title: typeof row.title === "string" ? row.title : null,
          startsAt: String(row.starts_at),
          endsAt: String(row.ends_at),
          allDay: row.all_day === true,
        })),
      };
    } catch (e) {
      return failure(e);
    }
  },
};
