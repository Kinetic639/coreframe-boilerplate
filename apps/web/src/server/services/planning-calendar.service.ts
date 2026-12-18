import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { checkPermission, type PermissionSnapshot } from "@/lib/utils/permissions";
import {
  HELPDESK_TICKETS_READ,
  PLANNING_BOARDS_READ,
  PLANNING_READ,
  PLANNING_TASKS_READ,
  WAREHOUSE_AUDITS_READ,
  WAREHOUSE_PROCUREMENT_READ,
} from "@/lib/constants/permissions";
import { MODULE_HELPDESK, MODULE_WAREHOUSE } from "@/lib/constants/modules";
import { WarehouseCalendarService } from "./warehouse-calendar.service";
import { EntitlementsService } from "./entitlements-service";
import { PlanningTasksService } from "./planning-tasks.service";
import { HelpdeskTicketsService } from "./helpdesk-tickets.service";
import { KanbanBoardsService } from "./kanban-boards.service";
import { AppCalendarService } from "./app-calendar.service";
import { CALENDAR_SOURCE_CATEGORY_CYCLE } from "@/components/primitives/scheduler/scheduler-utils";
import type { KanbanRecurrence } from "@/lib/types/kanban";
import {
  addDaysToDateOnly,
  daysBetween,
  isoDayInTimeZone,
  occurrenceDays,
  shiftIsoByDays,
} from "@/lib/planning/recurrence-occurrences";
import type {
  CalendarEventDTO,
  PlanningCalendarData,
  PlanningCalendarSource,
  UnscheduledItemDTO,
} from "@/lib/types/planning-calendar";
import {
  HELPDESK_TICKETS_DEFAULT_COLOR,
  HELPDESK_TICKETS_SOURCE_ID,
  PLANNING_TASKS_DEFAULT_COLOR,
  PLANNING_TASKS_SOURCE_ID,
  INVENTORY_COUNTS_DEFAULT_COLOR,
  INVENTORY_COUNTS_SOURCE_ID,
  INVITATIONS_DEFAULT_COLOR,
  INVITATIONS_SOURCE_ID,
  PURCHASE_DELIVERIES_DEFAULT_COLOR,
  PURCHASE_DELIVERIES_SOURCE_ID,
  TIMED_DEADLINE_MINUTES,
} from "@/lib/constants/planning-calendar";
import {
  kanbanCalendarSourceId,
  nativeCalendarSourceId,
} from "@/server/planning/calendar-source-registry";

interface CalendarDataServiceInput {
  rangeStart: string;
  rangeEnd: string;
  rangeStartIso: string;
  rangeEndIso: string;
  visibleSourceIds?: string[];
  includeUnscheduled: boolean;
  /** false = only the "Bez terminu" pool; scheduled range queries are skipped. */
  includeScheduled?: boolean;
  unscheduledLimit: number;
  unscheduledSearch?: string;
}

export type ServiceResult<T> = { success: true; data: T } | { success: false; error: string };

function failureOf(result: { success: false; error: string } | { success: true; data: unknown }) {
  return { success: false as const, error: (result as { success: false; error: string }).error };
}

/** A task's own icon and colour for the calendar chips (left out when it has none). */
function lookMetadata(row: { icon?: string | null; color?: string | null }) {
  return row.icon || row.color ? { lookIcon: row.icon ?? null, lookColor: row.color ?? null } : {};
}

function systemSource(input: {
  id: string;
  label: string;
  category: PlanningCalendarSource["category"];
  module: PlanningCalendarSource["module"];
  defaultColor: string;
  sourceType: PlanningCalendarSource["sourceType"];
  sourceId?: string;
  boardId?: string;
}): PlanningCalendarSource {
  return {
    id: input.id,
    key: input.id,
    label: input.label,
    category: input.category,
    module: input.module,
    kind: "source",
    color: input.defaultColor,
    defaultColor: input.defaultColor,
    visible: true,
    position: null,
    sourceType: input.sourceType,
    sourceId: input.sourceId,
    boardId: input.boardId,
  };
}

/** How long a due time is drawn in the time grid (it is a moment, not a block of work). */

export function taskOrCardScheduleFields(row: {
  due_at?: string | null;
  due_has_time?: boolean | null;
  due_date: string | null;
  calendar_all_day: boolean | null;
  calendar_start_date: string | null;
  calendar_end_date: string | null;
  calendar_start_at: string | null;
  calendar_end_at: string | null;
  calendar_timezone: string | null;
}) {
  if (row.calendar_all_day === true && row.calendar_start_date && row.calendar_end_date) {
    return {
      startDate: row.calendar_start_date,
      endDate: row.calendar_end_date,
      allDay: true,
      displayMode: "scheduled" as const,
      metadata: {
        dueDate: row.due_date,
        timezone: row.calendar_timezone,
      },
    };
  }

  if (row.calendar_all_day === false && row.calendar_start_at && row.calendar_end_at) {
    return {
      startAt: row.calendar_start_at,
      endAt: row.calendar_end_at,
      allDay: false,
      displayMode: "scheduled" as const,
      metadata: {
        dueDate: row.due_date,
        timezone: row.calendar_timezone,
      },
    };
  }

  // A due date with a time: shown at that time, still as a deadline.
  if (row.due_has_time && row.due_at) {
    const end = new Date(new Date(row.due_at).getTime() + TIMED_DEADLINE_MINUTES * 60_000);
    return {
      dueDate: row.due_date ?? undefined,
      startAt: row.due_at,
      endAt: end.toISOString(),
      allDay: false,
      displayMode: "deadline" as const,
      metadata: { dueAt: row.due_at, dueHasTime: true },
    };
  }

  return {
    dueDate: row.due_date ?? undefined,
    allDay: true,
    displayMode: "deadline" as const,
    metadata: {},
  };
}

type ScheduleFields = ReturnType<typeof taskOrCardScheduleFields>;

/**
 * The schedule of each later occurrence of a repeating task that falls in the
 * range: the current schedule moved by whole days (times keep their wall
 * clock in the task's zone). Nothing for a task without a day.
 */
export function recurringOccurrenceSchedules(
  row: Parameters<typeof taskOrCardScheduleFields>[0] & {
    recurrence?: KanbanRecurrence | null;
  },
  range: { rangeStart: string; rangeEnd: string },
  timeZone: string,
  now: Date = new Date()
): Array<{ day: string; schedule: ScheduleFields }> {
  if (!row.recurrence) return [];
  const zone = row.calendar_timezone || timeZone;
  const base = taskOrCardScheduleFields(row);
  const anchor =
    base.displayMode === "deadline"
      ? (base.dueDate ?? (base.startAt ? isoDayInTimeZone(base.startAt, zone) : null))
      : (base.startDate ?? (base.startAt ? isoDayInTimeZone(base.startAt, zone) : null));
  if (!anchor) return [];
  const today = isoDayInTimeZone(now.toISOString(), zone);
  const after = today > anchor ? today : anchor;

  return occurrenceDays(row.recurrence, anchor, after, range.rangeStart, range.rangeEnd).map(
    (day) => {
      const shift = daysBetween(anchor, day);
      const moveDay = (value?: string | null) =>
        value ? addDaysToDateOnly(value, shift) : undefined;
      const moveIso = (value?: string | null) =>
        value ? shiftIsoByDays(value, shift, zone) : undefined;
      const schedule = {
        ...base,
        ...("dueDate" in base ? { dueDate: moveDay(base.dueDate) } : {}),
        ...("startDate" in base ? { startDate: moveDay(base.startDate) } : {}),
        ...("endDate" in base ? { endDate: moveDay(base.endDate) } : {}),
        ...("startAt" in base ? { startAt: moveIso(base.startAt) } : {}),
        ...("endAt" in base ? { endAt: moveIso(base.endAt) } : {}),
        metadata: {
          ...base.metadata,
          ...("dueDate" in base.metadata && base.metadata.dueDate
            ? { dueDate: moveDay(base.metadata.dueDate) }
            : {}),
          ...("dueAt" in base.metadata && base.metadata.dueAt
            ? { dueAt: moveIso(base.metadata.dueAt) }
            : {}),
        },
      } as ScheduleFields;
      return { day, schedule };
    }
  );
}

export const PlanningCalendarService = {
  async getCalendarData(
    supabase: SupabaseClient,
    orgId: string,
    userId: string,
    permissionSnapshot: PermissionSnapshot,
    input: CalendarDataServiceInput,
    timeZone: string
  ): Promise<ServiceResult<PlanningCalendarData>> {
    const discoveredSources: PlanningCalendarSource[] = [];
    const events: CalendarEventDTO[] = [];
    const unscheduled: UnscheduledItemDTO[] = [];
    let hasMoreUnscheduled = false;
    const requestedSources = input.visibleSourceIds ? new Set(input.visibleSourceIds) : null;

    if (checkPermission(permissionSnapshot, PLANNING_TASKS_READ)) {
      discoveredSources.push(
        systemSource({
          id: PLANNING_TASKS_SOURCE_ID,
          label: "Tasks",
          category: CALENDAR_SOURCE_CATEGORY_CYCLE[0],
          module: "planning",
          defaultColor: PLANNING_TASKS_DEFAULT_COLOR,
          sourceType: "planning_tasks",
        })
      );
    }

    const canReadTickets = checkPermission(permissionSnapshot, HELPDESK_TICKETS_READ);
    const canReadBoards = checkPermission(permissionSnapshot, PLANNING_BOARDS_READ);
    const canReadNative = checkPermission(permissionSnapshot, PLANNING_READ);
    const canReadDeliveries = checkPermission(permissionSnapshot, WAREHOUSE_PROCUREMENT_READ);
    const canReadCounts = checkPermission(permissionSnapshot, WAREHOUSE_AUDITS_READ);

    // Source discovery runs in parallel: these lookups are independent of each other.
    const [hasHelpdeskModule, hasWarehouseModule, boardsResult, nativeCalendarsResult] =
      await Promise.all([
        canReadTickets ? EntitlementsService.hasModuleAccess(orgId, MODULE_HELPDESK) : false,
        canReadDeliveries || canReadCounts
          ? EntitlementsService.hasModuleAccess(orgId, MODULE_WAREHOUSE)
          : false,
        canReadBoards
          ? KanbanBoardsService.listBoards(supabase, orgId, userId)
          : Promise.resolve({
              success: true as const,
              data: [] as Array<{ id: string; title: string; color: string | null }>,
            }),
        canReadNative
          ? AppCalendarService.listNativeCalendars(supabase, orgId)
          : Promise.resolve({ success: true as const, data: [] }),
      ]);
    if (!boardsResult.success) return failureOf(boardsResult);
    if (!nativeCalendarsResult.success) return failureOf(nativeCalendarsResult);

    if (canReadTickets && hasHelpdeskModule) {
      discoveredSources.push(
        systemSource({
          id: HELPDESK_TICKETS_SOURCE_ID,
          label: "Tickets",
          category: CALENDAR_SOURCE_CATEGORY_CYCLE[1],
          module: "helpdesk",
          defaultColor: HELPDESK_TICKETS_DEFAULT_COLOR,
          sourceType: "helpdesk_tickets",
        })
      );
    }

    if (hasWarehouseModule && canReadDeliveries) {
      discoveredSources.push(
        systemSource({
          id: PURCHASE_DELIVERIES_SOURCE_ID,
          label: "Deliveries",
          category: CALENDAR_SOURCE_CATEGORY_CYCLE[2 % CALENDAR_SOURCE_CATEGORY_CYCLE.length],
          module: "warehouse",
          defaultColor: PURCHASE_DELIVERIES_DEFAULT_COLOR,
          sourceType: "purchase_deliveries",
        })
      );
    }
    if (hasWarehouseModule && canReadCounts) {
      discoveredSources.push(
        systemSource({
          id: INVENTORY_COUNTS_SOURCE_ID,
          label: "Stocktaking",
          category: CALENDAR_SOURCE_CATEGORY_CYCLE[3 % CALENDAR_SOURCE_CATEGORY_CYCLE.length],
          module: "warehouse",
          defaultColor: INVENTORY_COUNTS_DEFAULT_COLOR,
          sourceType: "inventory_counts",
        })
      );
    }

    const visibleBoards: Array<{ id: string; title: string; color: string | null }> =
      boardsResult.data;
    visibleBoards.forEach((board, index) => {
      const sourceId = kanbanCalendarSourceId(board.id);
      discoveredSources.push(
        systemSource({
          id: sourceId,
          label: board.title,
          category:
            CALENDAR_SOURCE_CATEGORY_CYCLE[(index + 2) % CALENDAR_SOURCE_CATEGORY_CYCLE.length],
          module: "kanban",
          defaultColor: board.color ?? "#6366f1",
          sourceType: "kanban_board",
          sourceId: board.id,
          boardId: board.id,
        })
      );
    });
    nativeCalendarsResult.data.forEach((calendar, index) => {
      discoveredSources.push(
        AppCalendarService.nativeCalendarToSource(
          calendar,
          CALENDAR_SOURCE_CATEGORY_CYCLE[
            (index + visibleBoards.length + 2) % CALENDAR_SOURCE_CATEGORY_CYCLE.length
          ]
        )
      );
    });

    if (canReadNative) {
      discoveredSources.push(
        systemSource({
          id: INVITATIONS_SOURCE_ID,
          label: "Invitations",
          category: CALENDAR_SOURCE_CATEGORY_CYCLE[4 % CALENDAR_SOURCE_CATEGORY_CYCLE.length],
          module: "calendar",
          defaultColor: INVITATIONS_DEFAULT_COLOR,
          sourceType: "invitations",
        })
      );
    }

    const settingsResult = await AppCalendarService.listUserSettings(
      supabase,
      orgId,
      userId,
      discoveredSources.map((source) => source.key)
    );
    if (!settingsResult.success) return failureOf(settingsResult);

    const sources = AppCalendarService.mergeUserSettings(discoveredSources, settingsResult.data);
    const sourceById = new Map(sources.map((source) => [source.id, source]));
    const shouldLoadSource = (sourceId: string) => {
      if (!sourceById.has(sourceId)) return false;
      return !requestedSources || requestedSources.has(sourceId);
    };

    const tasksSource = sourceById.get(PLANNING_TASKS_SOURCE_ID);
    const ticketsSource = sourceById.get(HELPDESK_TICKETS_SOURCE_ID);
    const requestedBoardIds = canReadBoards
      ? visibleBoards
          .filter((board) => shouldLoadSource(kanbanCalendarSourceId(board.id)))
          .map((board) => board.id)
      : [];
    const requestedNativeCalendarIds = nativeCalendarsResult.data
      .filter((calendar) => shouldLoadSource(nativeCalendarSourceId(calendar.id)))
      .map((calendar) => calendar.id);

    const loadScheduled = input.includeScheduled !== false;
    const [
      tasksResult,
      ticketsResult,
      cardsResult,
      nativeEventsResult,
      deliveriesResult,
      countsResult,
      invitedResult,
    ] = await Promise.all([
      tasksSource && shouldLoadSource(PLANNING_TASKS_SOURCE_ID)
        ? PlanningTasksService.listForCalendar(supabase, orgId, input)
        : Promise.resolve(null),
      ticketsSource && shouldLoadSource(HELPDESK_TICKETS_SOURCE_ID)
        ? HelpdeskTicketsService.listForCalendar(supabase, orgId, input)
        : Promise.resolve(null),
      canReadBoards
        ? KanbanBoardsService.listCardsForCalendar(supabase, orgId, {
            ...input,
            boardIds: requestedBoardIds,
          })
        : Promise.resolve(null),
      input.includeScheduled === false
        ? Promise.resolve({ success: true as const, data: [] })
        : AppCalendarService.listEventsForCalendar(
            supabase,
            orgId,
            requestedNativeCalendarIds,
            input
          ),
      // Warehouse dates have no "Bez terminu" pool: only the scheduled range.
      loadScheduled && shouldLoadSource(PURCHASE_DELIVERIES_SOURCE_ID)
        ? WarehouseCalendarService.listDeliveries(supabase, orgId, input)
        : Promise.resolve(null),
      loadScheduled && shouldLoadSource(INVENTORY_COUNTS_SOURCE_ID)
        ? WarehouseCalendarService.listCounts(supabase, orgId, input, timeZone)
        : Promise.resolve(null),
      // Events the viewer attends on calendars not read above (others' private ones).
      loadScheduled && shouldLoadSource(INVITATIONS_SOURCE_ID)
        ? AppCalendarService.listInvitedEvents(
            supabase,
            orgId,
            userId,
            requestedNativeCalendarIds,
            input
          )
        : Promise.resolve(null),
    ]);

    if (tasksResult && !tasksResult.success) return failureOf(tasksResult);
    if (ticketsResult && !ticketsResult.success) return failureOf(ticketsResult);
    if (cardsResult && !cardsResult.success) return failureOf(cardsResult);
    if (!nativeEventsResult.success) return failureOf(nativeEventsResult);
    if (deliveriesResult && !deliveriesResult.success) return failureOf(deliveriesResult);
    if (countsResult && !countsResult.success) return failureOf(countsResult);
    if (invitedResult && !invitedResult.success) return failureOf(invitedResult);

    if (tasksResult && tasksSource) {
      hasMoreUnscheduled = hasMoreUnscheduled || tasksResult.data.hasMoreUnscheduled;
      const recurringTasks = tasksResult.data.recurring ?? [];
      const recurringTaskIds = new Set(recurringTasks.map((row) => row.id));
      const taskEvent = (
        row: (typeof tasksResult.data.scheduled)[number],
        schedule: ScheduleFields,
        occurrenceDay?: string
      ): CalendarEventDTO => ({
        id: occurrenceDay ? `planning_task:${row.id}@${occurrenceDay}` : `planning_task:${row.id}`,
        title: row.title,
        dueDate: schedule.dueDate,
        startDate: schedule.startDate,
        endDate: schedule.endDate,
        startAt: schedule.startAt,
        endAt: schedule.endAt,
        allDay: schedule.allDay,
        displayMode: schedule.displayMode,
        color: tasksSource.color,
        category: tasksSource.category,
        calendarSourceId: PLANNING_TASKS_SOURCE_ID,
        sourceModule: "planning",
        sourceType: "planning_task",
        sourceId: row.id,
        metadata: {
          ...schedule.metadata,
          status: occurrenceDay ? "open" : row.status,
          priority: row.priority,
          assignedTo: row.assigned_to,
          taskNumber: row.task_number,
          ...lookMetadata(row),
          ...(recurringTaskIds.has(row.id) ? { recurring: true } : {}),
          ...(occurrenceDay ? { occurrence: true, occurrenceDay } : {}),
        },
      });
      for (const row of recurringTasks) {
        for (const occurrence of recurringOccurrenceSchedules(row, input, timeZone)) {
          events.push(taskEvent(row, occurrence.schedule, occurrence.day));
        }
      }
      for (const row of tasksResult.data.scheduled) {
        events.push(taskEvent(row, taskOrCardScheduleFields(row)));
      }
      for (const row of tasksResult.data.unscheduled) {
        unscheduled.push({
          id: `planning_task:${row.id}`,
          title: row.title,
          category: tasksSource.category,
          calendarSourceId: PLANNING_TASKS_SOURCE_ID,
          sourceModule: "planning",
          sourceType: "planning_task",
          sourceId: row.id,
          metadata: {
            status: row.status,
            priority: row.priority,
            assignedTo: row.assigned_to,
            taskNumber: row.task_number,
            ...lookMetadata(row),
          },
        });
      }
    }

    if (ticketsResult && ticketsSource) {
      hasMoreUnscheduled = hasMoreUnscheduled || ticketsResult.data.hasMoreUnscheduled;
      for (const row of ticketsResult.data.scheduled) {
        events.push({
          id: `helpdesk_ticket:${row.id}`,
          title: `#${row.ticket_number} ${row.title}`,
          dueDate: row.due_date as string,
          allDay: true,
          displayMode: "deadline",
          color: ticketsSource.color,
          category: ticketsSource.category,
          calendarSourceId: HELPDESK_TICKETS_SOURCE_ID,
          sourceModule: "helpdesk",
          sourceType: "helpdesk_ticket",
          sourceId: row.id,
          metadata: {
            status: row.status,
            priority: row.priority,
            ticketNumber: row.ticket_number,
            assignedTo: row.assigned_to ?? null,
          },
        });
      }
      for (const row of ticketsResult.data.unscheduled) {
        unscheduled.push({
          id: `helpdesk_ticket:${row.id}`,
          title: `#${row.ticket_number} ${row.title}`,
          category: ticketsSource.category,
          calendarSourceId: HELPDESK_TICKETS_SOURCE_ID,
          sourceModule: "helpdesk",
          sourceType: "helpdesk_ticket",
          sourceId: row.id,
          metadata: {
            status: row.status,
            priority: row.priority,
            ticketNumber: row.ticket_number,
            assignedTo: row.assigned_to ?? null,
          },
        });
      }
    }

    if (cardsResult) {
      hasMoreUnscheduled = hasMoreUnscheduled || cardsResult.data.hasMoreUnscheduled;

      const cardsByBoard = new Map<string, typeof cardsResult.data.scheduled>();
      for (const card of [...cardsResult.data.scheduled, ...cardsResult.data.unscheduled]) {
        const list = cardsByBoard.get(card.board_id);
        if (list) {
          list.push(card);
        } else {
          cardsByBoard.set(card.board_id, [card]);
        }
      }

      const recurringCards = cardsResult.data.recurring ?? [];
      const recurringCardIds = new Set(recurringCards.map((card) => card.id));
      const recurringByBoard = new Map<string, typeof recurringCards>();
      for (const card of recurringCards) {
        recurringByBoard.set(card.board_id, [...(recurringByBoard.get(card.board_id) ?? []), card]);
      }

      for (const board of visibleBoards) {
        const sourceId = kanbanCalendarSourceId(board.id);
        const source = sourceById.get(sourceId);
        if (!source || !shouldLoadSource(sourceId)) continue;

        const cardEvent = (
          card: (typeof cardsResult.data.scheduled)[number],
          schedule: ScheduleFields,
          occurrenceDay?: string
        ): CalendarEventDTO => ({
          id: occurrenceDay ? `kanban_card:${card.id}@${occurrenceDay}` : `kanban_card:${card.id}`,
          title: card.title,
          dueDate: schedule.dueDate,
          startDate: schedule.startDate,
          endDate: schedule.endDate,
          startAt: schedule.startAt,
          endAt: schedule.endAt,
          allDay: schedule.allDay,
          displayMode: schedule.displayMode,
          color: source.color,
          category: source.category,
          calendarSourceId: sourceId,
          sourceModule: "kanban",
          sourceType: "kanban_card",
          sourceId: card.id,
          metadata: {
            ...schedule.metadata,
            boardId: board.id,
            status: occurrenceDay ? "open" : card.status,
            priority: card.priority,
            assignedTo: card.assigned_to,
            label: card.label,
            labelColor: card.label_color,
            ...lookMetadata(card),
            ...(recurringCardIds.has(card.id) ? { recurring: true } : {}),
            ...(occurrenceDay ? { occurrence: true, occurrenceDay } : {}),
          },
        });

        for (const card of recurringByBoard.get(board.id) ?? []) {
          for (const occurrence of recurringOccurrenceSchedules(card, input, timeZone)) {
            events.push(cardEvent(card, occurrence.schedule, occurrence.day));
          }
        }

        for (const card of cardsByBoard.get(board.id) ?? []) {
          if (card.calendar_all_day !== null || card.due_date) {
            events.push(cardEvent(card, taskOrCardScheduleFields(card)));
          } else {
            unscheduled.push({
              id: `kanban_card:${card.id}`,
              title: card.title,
              category: source.category,
              calendarSourceId: sourceId,
              sourceModule: "kanban",
              sourceType: "kanban_card",
              sourceId: card.id,
              metadata: {
                boardId: board.id,
                status: card.status,
                priority: card.priority,
                assignedTo: card.assigned_to,
                label: card.label,
                labelColor: card.label_color,
                ...lookMetadata(card),
              },
            });
          }
        }
      }
    }

    const nativeEvent = (
      row: (typeof nativeEventsResult.data)[number],
      source: PlanningCalendarSource
    ): CalendarEventDTO => ({
      id: `native_event:${row.id}`,
      title: row.title,
      dueDate: row.all_day ? (row.start_date ?? undefined) : undefined,
      startDate: row.start_date ?? undefined,
      endDate: row.end_date ?? undefined,
      startAt: row.start_at ?? undefined,
      endAt: row.end_at ?? undefined,
      allDay: row.all_day,
      displayMode: "scheduled",
      color: source.color,
      category: source.category,
      calendarSourceId: source.id,
      sourceModule: "calendar",
      sourceType: "native_event",
      sourceId: row.id,
      metadata: {
        calendarId: row.calendar_id,
        resourceId: row.resource_id ?? null,
        attendeeIds: (row.attendees ?? []).map((attendee) => attendee.user_id),
        description: row.description,
        timezone: row.timezone,
      },
    });

    const nativeEventIds = new Set<string>();
    for (const row of nativeEventsResult.data) {
      const source = sourceById.get(nativeCalendarSourceId(row.calendar_id));
      if (!source) continue;
      nativeEventIds.add(row.id);
      events.push(nativeEvent(row, source));
    }

    const invitationsSource = sourceById.get(INVITATIONS_SOURCE_ID);
    if (invitedResult?.success && invitationsSource) {
      for (const row of invitedResult.data) {
        if (nativeEventIds.has(row.id)) continue;
        events.push(nativeEvent(row, invitationsSource));
      }
    }

    const deliveriesSource = sourceById.get(PURCHASE_DELIVERIES_SOURCE_ID);
    if (deliveriesResult?.success && deliveriesSource) {
      for (const row of deliveriesResult.data) {
        events.push({
          id: `purchase_order:${row.id}`,
          title: row.supplier_name ? `${row.po_number} · ${row.supplier_name}` : row.po_number,
          dueDate: row.expected_delivery_date,
          startDate: row.expected_delivery_date,
          endDate: row.expected_delivery_date,
          allDay: true,
          displayMode: "scheduled",
          color: deliveriesSource.color,
          category: deliveriesSource.category,
          calendarSourceId: PURCHASE_DELIVERIES_SOURCE_ID,
          sourceModule: "warehouse",
          sourceType: "purchase_order",
          sourceId: row.id,
          metadata: {
            status: row.status,
            poNumber: row.po_number,
            supplierName: row.supplier_name,
            branchId: row.branch_id,
            readOnly: true,
          },
        });
      }
    }

    const countsSource = sourceById.get(INVENTORY_COUNTS_SOURCE_ID);
    if (countsResult?.success && countsSource) {
      for (const row of countsResult.data) {
        events.push({
          id: `inventory_count:${row.id}`,
          title: row.count_number,
          startDate: row.start_date,
          endDate: row.end_date,
          allDay: true,
          displayMode: "scheduled",
          color: countsSource.color,
          category: countsSource.category,
          calendarSourceId: INVENTORY_COUNTS_SOURCE_ID,
          sourceModule: "warehouse",
          sourceType: "inventory_count",
          sourceId: row.id,
          metadata: {
            status: row.status,
            countNumber: row.count_number,
            branchId: row.branch_id,
            readOnly: true,
          },
        });
      }
    }

    return {
      success: true,
      data: {
        sources,
        events,
        unscheduled,
        hasMoreUnscheduled,
        unscheduledLimit: input.unscheduledLimit,
      },
    };
  },
};
