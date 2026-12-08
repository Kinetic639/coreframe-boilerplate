"use server";

import { createClient } from "@/utils/supabase/server";
import { loadDashboardContextV2 } from "@/server/loaders/v2/load-dashboard-context.v2";
import { checkPermission } from "@/lib/utils/permissions";
import { MODULE_HELPDESK, MODULE_WAREHOUSE } from "@/lib/constants/modules";
import { PlanningCalendarService } from "@/server/services/planning-calendar.service";
import { PlanningTasksService } from "@/server/services/planning-tasks.service";
import { HelpdeskTicketsService } from "@/server/services/helpdesk-tickets.service";
import { KanbanBoardsService } from "@/server/services/kanban-boards.service";
import { EntitlementsService } from "@/server/services/entitlements-service";
import { AppCalendarService } from "@/server/services/app-calendar.service";
import { PlanningResourcesService } from "@/server/services/planning-resources.service";
import { RESOURCE_CONFLICT_ERROR, type ResourceConflict } from "@/lib/types/planning-resources";
import { dateOnlyToZonedIso } from "@/lib/planning/calendar-dates";
import {
  PLANNING_CALENDAR_SOURCE_REGISTRY,
  sourceIdToKanbanBoardId,
  sourceIdToNativeCalendarId,
} from "@/server/planning/calendar-source-registry";
import { serverLogger } from "@/server/observability/logger";
import { countingClient, jsonByteSize } from "@/server/observability/counting-client";
import { withServerSpan } from "@/server/observability/tracing";
import {
  createNativeCalendarSchema,
  deleteNativeCalendarEventSchema,
  deleteNativeCalendarSchema,
  getPlanningCalendarDataSchema,
  nativeCalendarEventSchema,
  resetCalendarSourceColorSchema,
  updateCalendarSourceSettingsSchema,
  updateCalendarItemDueDateSchema,
  updateCalendarItemScheduleSchema,
  rescheduleOccurrenceSchema,
  type RescheduleOccurrenceInput,
  type CreateNativeCalendarInput,
  type DeleteNativeCalendarEventInput,
  type GetPlanningCalendarDataInput,
  type NativeCalendarEventInput,
  type UpdateCalendarItemDueDateInput,
  type UpdateCalendarItemScheduleInput,
  type UpdateCalendarSourceSettingsInput,
} from "@/lib/validations/planning-calendar";
import type { PlanningCalendarData } from "@/lib/types/planning-calendar";
import {
  HELPDESK_TICKETS_SOURCE_ID,
  INVENTORY_COUNTS_SOURCE_ID,
  INVITATIONS_SOURCE_ID,
  PURCHASE_DELIVERIES_SOURCE_ID,
  KANBAN_CALENDAR_KEY_PREFIX,
  NATIVE_CALENDAR_KEY_PREFIX,
  PLANNING_TASKS_SOURCE_ID,
} from "@/lib/constants/planning-calendar";
import {
  HELPDESK_TICKETS_READ,
  PLANNING_BOARDS_READ,
  PLANNING_READ,
  PLANNING_TASKS_READ,
  WAREHOUSE_AUDITS_READ,
  WAREHOUSE_PROCUREMENT_READ,
} from "@/lib/constants/permissions";
import { getAuthUser } from "@/server/auth/get-auth-user";
import { getOrganizationTimeZone, getTimeZoneSettings } from "@/server/time-zone";
import { isValidTimeZone } from "@/lib/date-time/time-zone";

type ActionResult<T> = { success: true; data: T } | { success: false; error: string };

async function getAuthedContext() {
  const supabase = await createClient();
  const context = await loadDashboardContextV2();
  if (!context?.app.activeOrgId) return null;
  const {
    data: { user },
  } = await getAuthUser();
  if (!user) return null;
  return { supabase, context, userId: user.id, orgId: context.app.activeOrgId };
}

/** A save refused because its resource is booked; the app asks before saving anyway. */
export type ResourceConflictResult = {
  success: false;
  error: typeof RESOURCE_CONFLICT_ERROR;
  conflicts: ResourceConflict[];
};

/**
 * Other bookings of the resource at that time, unless the caller already
 * agreed to double-book. null when the save may go ahead.
 */
async function resourceConflictsFor(
  ctx: NonNullable<Awaited<ReturnType<typeof getAuthedContext>>>,
  resourceId: string | null | undefined,
  schedule: NativeCalendarEventInput["schedule"],
  excludeEventId: string | undefined,
  allowConflict: boolean | undefined
): Promise<ResourceConflictResult | { success: false; error: string } | null> {
  if (!resourceId || allowConflict) return null;
  const conflicts = await PlanningResourcesService.findConflicts(
    ctx.supabase,
    ctx.orgId,
    resourceId,
    schedule,
    excludeEventId
  );
  if ("error" in conflicts) return { success: false, error: conflicts.error };
  if (conflicts.data.length === 0) return null;
  return { success: false, error: RESOURCE_CONFLICT_ERROR, conflicts: conflicts.data };
}

function firstZodError(error: unknown) {
  const issues = (error as { issues?: Array<{ message?: string }> })?.issues;
  return issues?.[0]?.message ?? "Invalid input";
}

async function canAccessCalendarKey(
  ctx: NonNullable<Awaited<ReturnType<typeof getAuthedContext>>>,
  calendarKey: string
) {
  if (calendarKey === PLANNING_TASKS_SOURCE_ID) {
    return checkPermission(ctx.context.user.permissionSnapshot, PLANNING_TASKS_READ);
  }

  if (calendarKey === HELPDESK_TICKETS_SOURCE_ID) {
    return (
      checkPermission(ctx.context.user.permissionSnapshot, HELPDESK_TICKETS_READ) &&
      (await EntitlementsService.hasModuleAccess(ctx.orgId, MODULE_HELPDESK))
    );
  }

  if (calendarKey === INVITATIONS_SOURCE_ID) {
    return checkPermission(ctx.context.user.permissionSnapshot, PLANNING_READ);
  }

  if (calendarKey === PURCHASE_DELIVERIES_SOURCE_ID || calendarKey === INVENTORY_COUNTS_SOURCE_ID) {
    const permission =
      calendarKey === PURCHASE_DELIVERIES_SOURCE_ID
        ? WAREHOUSE_PROCUREMENT_READ
        : WAREHOUSE_AUDITS_READ;
    return (
      checkPermission(ctx.context.user.permissionSnapshot, permission) &&
      (await EntitlementsService.hasModuleAccess(ctx.orgId, MODULE_WAREHOUSE))
    );
  }

  const boardId = sourceIdToKanbanBoardId(calendarKey);
  if (boardId) {
    if (!checkPermission(ctx.context.user.permissionSnapshot, PLANNING_BOARDS_READ)) return false;
    const boardResult = await KanbanBoardsService.getBoard(
      ctx.supabase,
      ctx.orgId,
      boardId,
      ctx.userId
    );
    return boardResult.success;
  }

  const calendarId = sourceIdToNativeCalendarId(calendarKey);
  if (calendarId) {
    if (!checkPermission(ctx.context.user.permissionSnapshot, PLANNING_READ)) return false;
    const calendarsResult = await AppCalendarService.listNativeCalendars(ctx.supabase, ctx.orgId);
    return (
      calendarsResult.success && calendarsResult.data.some((calendar) => calendar.id === calendarId)
    );
  }

  return false;
}

/** The plan's target is p95 under 300 ms: slower loads are logged with their cost. */
const SLOW_LOAD_MS = 300;

export async function getPlanningCalendarDataAction(
  input: GetPlanningCalendarDataInput
): Promise<ActionResult<PlanningCalendarData>> {
  const startedAt = Date.now();
  try {
    return await withServerSpan("planning.calendar.load", {}, async (span) => {
      const ctx = await getAuthedContext();
      if (!ctx) return { success: false, error: "Unauthorized" };
      if (!checkPermission(ctx.context.user.permissionSnapshot, PLANNING_READ))
        return { success: false, error: "Insufficient permissions" };

      const parsed = getPlanningCalendarDataSchema.safeParse(input);
      if (!parsed.success) return { success: false, error: firstZodError(parsed.error) };
      // Range days are read in the zone the calendar draws them in (sent by the
      // client); without one, in the zone the user sees times in.
      const timeZone = isValidTimeZone(parsed.data.timeZone)
        ? parsed.data.timeZone
        : (await getTimeZoneSettings()).effective;
      const boundedInput = {
        rangeStart: parsed.data.rangeStart,
        rangeEnd: parsed.data.rangeEnd,
        visibleSourceIds: parsed.data.visibleSourceIds,
        includeUnscheduled: parsed.data.includeUnscheduled ?? true,
        includeScheduled: parsed.data.includeScheduled ?? true,
        unscheduledLimit: parsed.data.unscheduledLimit ?? 50,
        unscheduledSearch: parsed.data.unscheduledSearch,
        rangeStartIso: dateOnlyToZonedIso(parsed.data.rangeStart, timeZone, { hour: 0 }),
        rangeEndIso: dateOnlyToZonedIso(parsed.data.rangeEnd, timeZone, {
          hour: 23,
          minute: 59,
          second: 59,
          millisecond: 999,
        }),
      };

      // Counts the database requests of this read for the slow-load log.
      const counted = countingClient(ctx.supabase);
      const result = await PlanningCalendarService.getCalendarData(
        counted.client,
        ctx.orgId,
        ctx.userId,
        ctx.context.user.permissionSnapshot,
        boundedInput,
        timeZone
      );
      serverLogger.timing(
        "planning_calendar.load.slow",
        startedAt,
        {
          orgId: ctx.orgId,
          userId: ctx.userId,
          traceId: span.traceId,
          rangeStart: parsed.data.rangeStart,
          rangeEnd: parsed.data.rangeEnd,
          visibleSourceCount: parsed.data.visibleSourceIds?.length,
          unscheduledLimit: boundedInput.unscheduledLimit,
          hasUnscheduledSearch: Boolean(boundedInput.unscheduledSearch),
          success: result.success,
          eventCount: result.success ? result.data.events.length : undefined,
          unscheduledCount: result.success ? result.data.unscheduled.length : undefined,
          queryCount: counted.count(),
          // Serialized only for a slow read (the log is written only then).
          responseBytes:
            result.success && Date.now() - startedAt >= SLOW_LOAD_MS
              ? jsonByteSize(result.data)
              : undefined,
        },
        SLOW_LOAD_MS
      );
      return result;
    });
  } catch (error) {
    serverLogger.error("planning_calendar.load.failed", error);
    return { success: false, error: "Unexpected error" };
  }
}

export async function updateCalendarItemDueDateAction(
  input: UpdateCalendarItemDueDateInput
): Promise<ActionResult<void>> {
  const startedAt = Date.now();
  try {
    return await withServerSpan("planning.calendar.update_due_date", {}, async (span) => {
      const ctx = await getAuthedContext();
      if (!ctx) return { success: false, error: "Unauthorized" };

      const parsed = updateCalendarItemDueDateSchema.safeParse(input);
      if (!parsed.success) return { success: false, error: firstZodError(parsed.error) };

      const { sourceType, sourceId, boardId, dueDate } = parsed.data;
      // A due date is a business date: noon of that day in the organization's
      // zone. A timed deadline keeps the exact moment it was moved to.
      const timeZone = await getOrganizationTimeZone(ctx.orgId);
      const dueHasTime = Boolean(dueDate && parsed.data.dueAt);
      const dueAt = dueDate
        ? dueHasTime
          ? new Date(parsed.data.dueAt as string).toISOString()
          : dateOnlyToZonedIso(dueDate, timeZone)
        : null;

      switch (sourceType) {
        case "planning_task": {
          if (
            !checkPermission(
              ctx.context.user.permissionSnapshot,
              PLANNING_CALENDAR_SOURCE_REGISTRY.planning_task.updatePermission
            )
          )
            return { success: false, error: "Insufficient permissions" };
          const result = await PlanningTasksService.updateDueAt(
            ctx.supabase,
            ctx.orgId,
            ctx.userId,
            sourceId,
            dueAt,
            dueDate,
            dueHasTime
          );
          serverLogger.timing("planning_calendar.update_due_date.slow", startedAt, {
            orgId: ctx.orgId,
            userId: ctx.userId,
            traceId: span.traceId,
            sourceType,
            dueDate,
            success: result.success,
          });
          return result;
        }
        case "helpdesk_ticket": {
          if (
            !checkPermission(
              ctx.context.user.permissionSnapshot,
              PLANNING_CALENDAR_SOURCE_REGISTRY.helpdesk_ticket.updatePermission
            )
          )
            return { success: false, error: "Insufficient permissions" };
          const hasHelpdeskModule = await EntitlementsService.hasModuleAccess(
            ctx.orgId,
            MODULE_HELPDESK
          );
          if (!hasHelpdeskModule) return { success: false, error: "Insufficient permissions" };
          const result = await HelpdeskTicketsService.updateDueAt(
            ctx.supabase,
            ctx.orgId,
            sourceId,
            dueAt,
            dueDate
          );
          serverLogger.timing("planning_calendar.update_due_date.slow", startedAt, {
            orgId: ctx.orgId,
            userId: ctx.userId,
            traceId: span.traceId,
            sourceType,
            dueDate,
            success: result.success,
          });
          return result;
        }
        case "kanban_card": {
          if (
            !checkPermission(
              ctx.context.user.permissionSnapshot,
              PLANNING_CALENDAR_SOURCE_REGISTRY.kanban_card.updatePermission
            )
          )
            return { success: false, error: "Insufficient permissions" };
          if (!boardId) return { success: false, error: "boardId is required for kanban cards" };
          const result = await KanbanBoardsService.updateCardDueAt(
            ctx.supabase,
            ctx.orgId,
            ctx.userId,
            sourceId,
            boardId,
            dueAt,
            dueDate,
            dueHasTime
          );
          serverLogger.timing("planning_calendar.update_due_date.slow", startedAt, {
            orgId: ctx.orgId,
            userId: ctx.userId,
            traceId: span.traceId,
            sourceType,
            dueDate,
            success: result.success,
          });
          return result;
        }
        case "native_event":
          return { success: false, error: "Native event date updates are not supported yet" };
      }
    });
  } catch (error) {
    serverLogger.error("planning_calendar.update_due_date.failed", error);
    return { success: false, error: "Unexpected error" };
  }
}

/** Moves one later occurrence of a repeating task or card (see rescheduleOccurrence). */
export async function rescheduleOccurrenceAction(
  input: RescheduleOccurrenceInput
): Promise<ActionResult<{ id: string }>> {
  try {
    return await withServerSpan("planning.calendar.reschedule_occurrence", {}, async () => {
      const ctx = await getAuthedContext();
      if (!ctx) return { success: false, error: "Unauthorized" };
      const parsed = rescheduleOccurrenceSchema.safeParse(input);
      if (!parsed.success) return { success: false, error: firstZodError(parsed.error) };
      const { sourceType, sourceId, boardId, occurrenceDay, newDay, scope } = parsed.data;
      if (
        !checkPermission(
          ctx.context.user.permissionSnapshot,
          PLANNING_CALENDAR_SOURCE_REGISTRY[sourceType].updatePermission
        )
      )
        return { success: false, error: "Insufficient permissions" };
      if (sourceType === "kanban_card") {
        if (!boardId) return { success: false, error: "boardId is required for kanban cards" };
        if (!(await canAccessCalendarKey(ctx, `${KANBAN_CALENDAR_KEY_PREFIX}${boardId}`)))
          return { success: false, error: "Board is not available" };
      }
      return PlanningTasksService.rescheduleOccurrence(ctx.supabase, ctx.orgId, {
        taskId: sourceId,
        occurrenceDay,
        newDay,
        scope,
      });
    });
  } catch {
    return { success: false, error: "Unexpected error" };
  }
}

export async function updateCalendarItemScheduleAction(
  input: UpdateCalendarItemScheduleInput
): Promise<ActionResult<void> | ResourceConflictResult> {
  try {
    return await withServerSpan("planning.calendar.update_schedule", {}, async () => {
      const ctx = await getAuthedContext();
      if (!ctx) return { success: false, error: "Unauthorized" };

      const parsed = updateCalendarItemScheduleSchema.safeParse(input);
      if (!parsed.success) return { success: false, error: firstZodError(parsed.error) };

      const { sourceType, sourceId, boardId, calendarId } =
        parsed.data as UpdateCalendarItemScheduleInput;
      const schedule = (parsed.data as UpdateCalendarItemScheduleInput).schedule;

      switch (sourceType) {
        case "planning_task": {
          if (
            !checkPermission(
              ctx.context.user.permissionSnapshot,
              PLANNING_CALENDAR_SOURCE_REGISTRY.planning_task.updatePermission
            )
          )
            return { success: false, error: "Insufficient permissions" };
          return PlanningTasksService.updateCalendarSchedule(
            ctx.supabase,
            ctx.orgId,
            ctx.userId,
            sourceId,
            schedule
          );
        }
        case "kanban_card": {
          if (
            !checkPermission(
              ctx.context.user.permissionSnapshot,
              PLANNING_CALENDAR_SOURCE_REGISTRY.kanban_card.updatePermission
            )
          )
            return { success: false, error: "Insufficient permissions" };
          if (!boardId) return { success: false, error: "boardId is required for kanban cards" };
          return KanbanBoardsService.updateCardCalendarSchedule(
            ctx.supabase,
            ctx.orgId,
            ctx.userId,
            sourceId,
            boardId,
            schedule
          );
        }
        case "native_event": {
          if (!schedule) return { success: false, error: "Native event schedule is required" };
          if (!calendarId) return { success: false, error: "calendarId is required" };
          if (!(await canAccessCalendarKey(ctx, `${NATIVE_CALENDAR_KEY_PREFIX}${calendarId}`))) {
            return { success: false, error: "Calendar is not available" };
          }
          // A moved booking must not land on another one of the same resource.
          const booked = await AppCalendarService.getNativeEventResourceId(
            ctx.supabase,
            ctx.orgId,
            sourceId
          );
          if ("error" in booked) return { success: false, error: booked.error };
          const conflict = await resourceConflictsFor(ctx, booked.data, schedule, sourceId, false);
          if (conflict) return conflict;
          return AppCalendarService.updateNativeEventSchedule(
            ctx.supabase,
            ctx.orgId,
            ctx.userId,
            sourceId,
            calendarId,
            schedule
          );
        }
      }
    });
  } catch (error) {
    serverLogger.error("planning_calendar.update_schedule.failed", error);
    return { success: false, error: "Unexpected error" };
  }
}

export async function updateCalendarSourceSettingsAction(
  input: UpdateCalendarSourceSettingsInput
): Promise<ActionResult<void>> {
  try {
    return await withServerSpan("planning.calendar.update_source_settings", {}, async () => {
      const ctx = await getAuthedContext();
      if (!ctx) return { success: false, error: "Unauthorized" };
      if (!checkPermission(ctx.context.user.permissionSnapshot, PLANNING_READ))
        return { success: false, error: "Insufficient permissions" };

      const parsed = updateCalendarSourceSettingsSchema.safeParse(input);
      if (!parsed.success) return { success: false, error: firstZodError(parsed.error) };

      if (!(await canAccessCalendarKey(ctx, parsed.data.calendarKey))) {
        return { success: false, error: "Calendar is not available" };
      }

      return AppCalendarService.upsertUserSettings(
        ctx.supabase,
        ctx.orgId,
        ctx.userId,
        parsed.data.calendarKey,
        {
          color: parsed.data.color,
          visible: parsed.data.visible,
          position: parsed.data.position,
        }
      );
    });
  } catch (error) {
    serverLogger.error("planning_calendar.update_source_settings.failed", error);
    return { success: false, error: "Unexpected error" };
  }
}

export async function resetCalendarSourceColorAction(input: {
  calendarKey: string;
}): Promise<ActionResult<void>> {
  try {
    return await withServerSpan("planning.calendar.reset_source_color", {}, async () => {
      const ctx = await getAuthedContext();
      if (!ctx) return { success: false, error: "Unauthorized" };
      if (!checkPermission(ctx.context.user.permissionSnapshot, PLANNING_READ))
        return { success: false, error: "Insufficient permissions" };

      const parsed = resetCalendarSourceColorSchema.safeParse(input);
      if (!parsed.success) return { success: false, error: firstZodError(parsed.error) };

      if (!(await canAccessCalendarKey(ctx, parsed.data.calendarKey))) {
        return { success: false, error: "Calendar is not available" };
      }

      return AppCalendarService.resetUserColor(
        ctx.supabase,
        ctx.orgId,
        ctx.userId,
        parsed.data.calendarKey
      );
    });
  } catch (error) {
    serverLogger.error("planning_calendar.reset_source_color.failed", error);
    return { success: false, error: "Unexpected error" };
  }
}

export async function createNativeCalendarAction(
  input: CreateNativeCalendarInput
): Promise<ActionResult<{ id: string }>> {
  try {
    return await withServerSpan("planning.calendar.create_native_calendar", {}, async () => {
      const ctx = await getAuthedContext();
      if (!ctx) return { success: false, error: "Unauthorized" };
      if (!checkPermission(ctx.context.user.permissionSnapshot, PLANNING_READ))
        return { success: false, error: "Insufficient permissions" };

      const parsed = createNativeCalendarSchema.safeParse(input);
      if (!parsed.success) return { success: false, error: firstZodError(parsed.error) };

      const result = await AppCalendarService.createNativeCalendar(
        ctx.supabase,
        ctx.orgId,
        ctx.userId,
        {
          name: parsed.data.name ?? "",
          defaultColor: parsed.data.defaultColor ?? undefined,
          visibility: parsed.data.visibility,
        }
      );
      if (!result.success) return result;
      return { success: true, data: { id: result.data.id } };
    });
  } catch (error) {
    serverLogger.error("planning_calendar.create_native_calendar.failed", error);
    return { success: false, error: "Unexpected error" };
  }
}

export async function deleteNativeCalendarAction(input: {
  calendarId: string;
}): Promise<ActionResult<void>> {
  try {
    return await withServerSpan("planning.calendar.delete_native_calendar", {}, async () => {
      const ctx = await getAuthedContext();
      if (!ctx) return { success: false, error: "Unauthorized" };
      if (!checkPermission(ctx.context.user.permissionSnapshot, PLANNING_READ))
        return { success: false, error: "Insufficient permissions" };

      const parsed = deleteNativeCalendarSchema.safeParse(input);
      if (!parsed.success) return { success: false, error: firstZodError(parsed.error) };

      return AppCalendarService.softDeleteNativeCalendar(
        ctx.supabase,
        ctx.orgId,
        ctx.userId,
        parsed.data.calendarId
      );
    });
  } catch (error) {
    serverLogger.error("planning_calendar.delete_native_calendar.failed", error);
    return { success: false, error: "Unexpected error" };
  }
}

export async function createNativeCalendarEventAction(
  input: NativeCalendarEventInput
): Promise<ActionResult<{ id: string }> | ResourceConflictResult> {
  try {
    return await withServerSpan("planning.calendar.create_native_event", {}, async () => {
      const ctx = await getAuthedContext();
      if (!ctx) return { success: false, error: "Unauthorized" };
      if (!checkPermission(ctx.context.user.permissionSnapshot, PLANNING_READ))
        return { success: false, error: "Insufficient permissions" };

      const parsed = nativeCalendarEventSchema.safeParse(input);
      if (!parsed.success) return { success: false, error: firstZodError(parsed.error) };
      const eventInput = parsed.data as NativeCalendarEventInput;

      if (
        !(await canAccessCalendarKey(ctx, `${NATIVE_CALENDAR_KEY_PREFIX}${eventInput.calendarId}`))
      ) {
        return { success: false, error: "Calendar is not available" };
      }

      const conflict = await resourceConflictsFor(
        ctx,
        eventInput.resourceId,
        eventInput.schedule,
        undefined,
        eventInput.allowConflict
      );
      if (conflict) return conflict;

      const result = await AppCalendarService.createNativeEvent(
        ctx.supabase,
        ctx.orgId,
        ctx.userId,
        eventInput
      );
      if ("error" in result) return { success: false, error: result.error };
      if (eventInput.attendeeIds?.length) {
        const attendees = await AppCalendarService.setAttendees(
          ctx.supabase,
          result.data.id,
          eventInput.attendeeIds
        );
        if ("error" in attendees) return { success: false, error: attendees.error };
      }
      return { success: true, data: { id: result.data.id } };
    });
  } catch (error) {
    serverLogger.error("planning_calendar.create_native_event.failed", error);
    return { success: false, error: "Unexpected error" };
  }
}

export async function updateNativeCalendarEventAction(
  input: NativeCalendarEventInput
): Promise<ActionResult<{ id: string }> | ResourceConflictResult> {
  try {
    return await withServerSpan("planning.calendar.update_native_event", {}, async () => {
      const ctx = await getAuthedContext();
      if (!ctx) return { success: false, error: "Unauthorized" };
      if (!checkPermission(ctx.context.user.permissionSnapshot, PLANNING_READ))
        return { success: false, error: "Insufficient permissions" };

      const parsed = nativeCalendarEventSchema.safeParse(input);
      if (!parsed.success) return { success: false, error: firstZodError(parsed.error) };
      const eventInput = parsed.data as NativeCalendarEventInput;
      if (!eventInput.id) return { success: false, error: "Event id is required" };

      if (
        !(await canAccessCalendarKey(ctx, `${NATIVE_CALENDAR_KEY_PREFIX}${eventInput.calendarId}`))
      ) {
        return { success: false, error: "Calendar is not available" };
      }

      // Left out, the resource stays: check against the one already booked.
      let resourceId = eventInput.resourceId;
      if (resourceId === undefined) {
        const current = await AppCalendarService.getNativeEventResourceId(
          ctx.supabase,
          ctx.orgId,
          eventInput.id
        );
        if ("error" in current) return { success: false, error: current.error };
        resourceId = current.data;
      }
      const conflict = await resourceConflictsFor(
        ctx,
        resourceId,
        eventInput.schedule,
        eventInput.id,
        eventInput.allowConflict
      );
      if (conflict) return conflict;

      const result = await AppCalendarService.updateNativeEvent(
        ctx.supabase,
        ctx.orgId,
        ctx.userId,
        eventInput.id,
        eventInput
      );
      if ("error" in result) return { success: false, error: result.error };
      if (eventInput.attendeeIds !== undefined) {
        const attendees = await AppCalendarService.setAttendees(
          ctx.supabase,
          eventInput.id,
          eventInput.attendeeIds
        );
        if ("error" in attendees) return { success: false, error: attendees.error };
      }
      return { success: true, data: { id: result.data.id } };
    });
  } catch (error) {
    serverLogger.error("planning_calendar.update_native_event.failed", error);
    return { success: false, error: "Unexpected error" };
  }
}

export async function deleteNativeCalendarEventAction(
  input: DeleteNativeCalendarEventInput
): Promise<ActionResult<void>> {
  try {
    return await withServerSpan("planning.calendar.delete_native_event", {}, async () => {
      const ctx = await getAuthedContext();
      if (!ctx) return { success: false, error: "Unauthorized" };
      if (!checkPermission(ctx.context.user.permissionSnapshot, PLANNING_READ))
        return { success: false, error: "Insufficient permissions" };

      const parsed = deleteNativeCalendarEventSchema.safeParse(input);
      if (!parsed.success) return { success: false, error: firstZodError(parsed.error) };

      if (
        !(await canAccessCalendarKey(ctx, `${NATIVE_CALENDAR_KEY_PREFIX}${parsed.data.calendarId}`))
      ) {
        return { success: false, error: "Calendar is not available" };
      }

      return AppCalendarService.softDeleteNativeEvent(
        ctx.supabase,
        ctx.orgId,
        ctx.userId,
        parsed.data.id,
        parsed.data.calendarId
      );
    });
  } catch (error) {
    serverLogger.error("planning_calendar.delete_native_event.failed", error);
    return { success: false, error: "Unexpected error" };
  }
}
