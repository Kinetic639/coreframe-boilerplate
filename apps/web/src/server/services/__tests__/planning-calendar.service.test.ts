/**
 * @vitest-environment node
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  HELPDESK_TICKETS_READ,
  PLANNING_BOARDS_READ,
  PLANNING_READ,
  PLANNING_TASKS_READ,
  WAREHOUSE_AUDITS_READ,
  WAREHOUSE_PROCUREMENT_READ,
} from "@/lib/constants/permissions";
import {
  HELPDESK_TICKETS_SOURCE_ID,
  INVENTORY_COUNTS_SOURCE_ID,
  INVITATIONS_SOURCE_ID,
  PLANNING_TASKS_SOURCE_ID,
  PURCHASE_DELIVERIES_SOURCE_ID,
} from "@/lib/constants/planning-calendar";
import {
  PlanningCalendarService,
  recurringOccurrenceSchedules,
  taskOrCardScheduleFields,
} from "../planning-calendar.service";
import { PlanningTasksService } from "../planning-tasks.service";
import { HelpdeskTicketsService } from "../helpdesk-tickets.service";
import { KanbanBoardsService } from "../kanban-boards.service";
import { AppCalendarService } from "../app-calendar.service";
import { EntitlementsService } from "../entitlements-service";
import { WarehouseCalendarService } from "../warehouse-calendar.service";

vi.mock("../warehouse-calendar.service", () => ({
  WarehouseCalendarService: {
    listDeliveries: vi.fn(),
    listCounts: vi.fn(),
  },
}));

vi.mock("../planning-tasks.service", () => ({
  PlanningTasksService: {
    listForCalendar: vi.fn(),
  },
}));

vi.mock("../helpdesk-tickets.service", () => ({
  HelpdeskTicketsService: {
    listForCalendar: vi.fn(),
  },
}));

vi.mock("../kanban-boards.service", () => ({
  KanbanBoardsService: {
    listBoards: vi.fn(),
    listCardsForCalendar: vi.fn(),
  },
}));

vi.mock("../app-calendar.service", () => ({
  AppCalendarService: {
    listNativeCalendars: vi.fn(),
    listUserSettings: vi.fn(),
    mergeUserSettings: vi.fn((sources, settings) =>
      sources.map((source: any) => {
        const setting = settings.get(source.key);
        return {
          ...source,
          color: setting?.color ?? source.defaultColor,
          visible: setting?.visible ?? true,
          position: setting?.position ?? source.position ?? null,
        };
      })
    ),
    nativeCalendarToSource: vi.fn((calendar, category) => ({
      id: `native:${calendar.id}`,
      key: `native:${calendar.id}`,
      label: calendar.name,
      category,
      module: "calendar",
      kind: "native",
      color: calendar.default_color,
      defaultColor: calendar.default_color,
      visible: true,
      position: null,
      sourceType: "native_calendar",
      sourceId: calendar.id,
    })),
    listEventsForCalendar: vi.fn(),
    listInvitedEvents: vi.fn(),
  },
}));

vi.mock("../entitlements-service", () => ({
  EntitlementsService: {
    hasModuleAccess: vi.fn(),
  },
}));

const ORG_ID = "org-1";
const USER_ID = "user-1";
const INPUT = {
  rangeStart: "2026-06-01",
  rangeEnd: "2026-06-30",
  rangeStartIso: "2026-06-01T00:00:00.000Z",
  rangeEndIso: "2026-06-30T23:59:59.999Z",
  includeUnscheduled: true,
  unscheduledLimit: 50,
};

function snapshot(allow: string[]) {
  return { allow, deny: [] };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(EntitlementsService.hasModuleAccess).mockResolvedValue(true);
  vi.mocked(PlanningTasksService.listForCalendar).mockResolvedValue({
    success: true,
    data: {
      scheduled: [],
      unscheduled: [],
      hasMoreUnscheduled: false,
    },
  });
  vi.mocked(HelpdeskTicketsService.listForCalendar).mockResolvedValue({
    success: true,
    data: {
      scheduled: [],
      unscheduled: [],
      hasMoreUnscheduled: false,
    },
  });
  vi.mocked(KanbanBoardsService.listBoards).mockResolvedValue({
    success: true,
    data: [],
  });
  vi.mocked(KanbanBoardsService.listCardsForCalendar).mockResolvedValue({
    success: true,
    data: {
      scheduled: [],
      unscheduled: [],
      hasMoreUnscheduled: false,
    },
  });
  vi.mocked(AppCalendarService.listNativeCalendars).mockResolvedValue({
    success: true,
    data: [],
  });
  vi.mocked(AppCalendarService.listUserSettings).mockResolvedValue({
    success: true,
    data: new Map(),
  });
  vi.mocked(AppCalendarService.listEventsForCalendar).mockResolvedValue({
    success: true,
    data: [],
  });
  vi.mocked(AppCalendarService.listInvitedEvents).mockResolvedValue({
    success: true,
    data: [],
  });
  vi.mocked(WarehouseCalendarService.listDeliveries).mockResolvedValue({
    success: true,
    data: [],
  });
  vi.mocked(WarehouseCalendarService.listCounts).mockResolvedValue({
    success: true,
    data: [],
  });
});

describe("PlanningCalendarService", () => {
  it("does not load task data without planning task read permission", async () => {
    const result = await PlanningCalendarService.getCalendarData(
      {} as never,
      ORG_ID,
      USER_ID,
      snapshot([]),
      INPUT,
      "UTC"
    );

    expect(result.success).toBe(true);
    expect(PlanningTasksService.listForCalendar).not.toHaveBeenCalled();
  });

  it("does not load ticket data without helpdesk entitlement", async () => {
    vi.mocked(EntitlementsService.hasModuleAccess).mockResolvedValue(false);

    await PlanningCalendarService.getCalendarData(
      {} as never,
      ORG_ID,
      USER_ID,
      snapshot([HELPDESK_TICKETS_READ]),
      INPUT,
      "UTC"
    );

    expect(HelpdeskTicketsService.listForCalendar).not.toHaveBeenCalled();
  });

  it("passes bounded range params to enabled source queries", async () => {
    await PlanningCalendarService.getCalendarData(
      {} as never,
      ORG_ID,
      USER_ID,
      snapshot([PLANNING_TASKS_READ, HELPDESK_TICKETS_READ, PLANNING_BOARDS_READ]),
      INPUT,
      "UTC"
    );

    expect(PlanningTasksService.listForCalendar).toHaveBeenCalledWith(
      expect.anything(),
      ORG_ID,
      INPUT
    );
    expect(HelpdeskTicketsService.listForCalendar).toHaveBeenCalledWith(
      expect.anything(),
      ORG_ID,
      INPUT
    );
    expect(KanbanBoardsService.listBoards).toHaveBeenCalledWith(expect.anything(), ORG_ID, USER_ID);
  });

  it("keeps sources discoverable while skipping hidden source data queries", async () => {
    const result = await PlanningCalendarService.getCalendarData(
      {} as never,
      ORG_ID,
      USER_ID,
      snapshot([PLANNING_TASKS_READ, HELPDESK_TICKETS_READ]),
      {
        ...INPUT,
        visibleSourceIds: [PLANNING_TASKS_SOURCE_ID],
      },
      "UTC"
    );

    expect(result.success).toBe(true);
    expect(result.success ? result.data.sources.map((source) => source.id) : []).toEqual([
      PLANNING_TASKS_SOURCE_ID,
      HELPDESK_TICKETS_SOURCE_ID,
    ]);
    expect(PlanningTasksService.listForCalendar).toHaveBeenCalled();
    expect(HelpdeskTicketsService.listForCalendar).not.toHaveBeenCalled();
  });

  it("skips calendar events when only the pool of undated items is asked for", async () => {
    await PlanningCalendarService.getCalendarData(
      {} as never,
      ORG_ID,
      USER_ID,
      snapshot([PLANNING_TASKS_READ]),
      { ...INPUT, includeScheduled: false, includeUnscheduled: true },
      "UTC"
    );

    expect(AppCalendarService.listEventsForCalendar).not.toHaveBeenCalled();
    expect(PlanningTasksService.listForCalendar).toHaveBeenCalledWith(
      expect.anything(),
      ORG_ID,
      expect.objectContaining({ includeScheduled: false })
    );
  });

  it("looks up boards, calendars and the helpdesk entitlement at the same time", async () => {
    const order: string[] = [];
    const later = <T>(name: string, value: T) =>
      new Promise<T>((resolve) => {
        order.push(`start:${name}`);
        setTimeout(() => {
          order.push(`end:${name}`);
          resolve(value);
        }, 5);
      });
    vi.mocked(EntitlementsService.hasModuleAccess).mockImplementation(() =>
      later("entitlement", true)
    );
    vi.mocked(KanbanBoardsService.listBoards).mockImplementation(() =>
      later("boards", { success: true as const, data: [] })
    );
    vi.mocked(AppCalendarService.listNativeCalendars).mockImplementation(() =>
      later("calendars", { success: true as const, data: [] })
    );

    await PlanningCalendarService.getCalendarData(
      {} as never,
      ORG_ID,
      USER_ID,
      snapshot([PLANNING_TASKS_READ, HELPDESK_TICKETS_READ, PLANNING_BOARDS_READ]),
      INPUT,
      "UTC"
    );

    const starts = order.filter((step) => step.startsWith("start:"));
    expect(starts).toEqual(expect.arrayContaining(["start:entitlement", "start:boards"]));
    // Every lookup starts before the first one finishes.
    expect(order.slice(0, starts.length).every((step) => step.startsWith("start:"))).toBe(true);
  });

  it("uses kanban board color as the source default color", async () => {
    vi.mocked(KanbanBoardsService.listBoards).mockResolvedValue({
      success: true,
      data: [
        {
          id: "board-1",
          organization_id: ORG_ID,
          title: "Roadmap",
          description: null,
          color: "#22c55e",
          visibility: "organization",
          branch_id: null,
          created_by: USER_ID,
          creator_name: null,
          creator_email: null,
          created_at: "2026-06-01T00:00:00.000Z",
          updated_at: "2026-06-01T00:00:00.000Z",
          my_access: "owner",
          archived_at: null,
          starred: false,
          is_template: false,
          shared_with: 0,
        },
      ],
    });

    const result = await PlanningCalendarService.getCalendarData(
      {} as never,
      ORG_ID,
      USER_ID,
      snapshot([PLANNING_BOARDS_READ]),
      INPUT,
      "UTC"
    );

    expect(result.success).toBe(true);
    expect(
      result.success
        ? result.data.sources.find((source) => source.id.includes("board-1"))?.defaultColor
        : null
    ).toBe("#22c55e");
  });

  it("lets user color overrides win over source defaults", async () => {
    vi.mocked(AppCalendarService.listUserSettings).mockResolvedValue({
      success: true,
      data: new Map([
        [
          PLANNING_TASKS_SOURCE_ID,
          {
            calendar_key: PLANNING_TASKS_SOURCE_ID,
            color: "#a855f7",
            visible: true,
            position: null,
          },
        ],
      ]),
    });

    const result = await PlanningCalendarService.getCalendarData(
      {} as never,
      ORG_ID,
      USER_ID,
      snapshot([PLANNING_TASKS_READ]),
      INPUT,
      "UTC"
    );

    expect(result.success).toBe(true);
    expect(result.success ? result.data.sources[0]?.color : null).toBe("#a855f7");
  });

  it("maps scheduled date columns to date-only DTO fields", async () => {
    vi.mocked(PlanningTasksService.listForCalendar).mockResolvedValue({
      success: true,
      data: {
        scheduled: [
          {
            id: "task-1",
            task_number: "PT-000001",
            title: "Scheduled task",
            due_at: null,
            due_has_time: false,
            due_date: "2026-06-12",
            calendar_all_day: null,
            calendar_start_date: null,
            calendar_end_date: null,
            calendar_start_at: null,
            calendar_end_at: null,
            calendar_timezone: null,
            status: "open",
            priority: "normal",
            assigned_to: null,
          },
        ],
        unscheduled: [],
        hasMoreUnscheduled: false,
      },
    });

    const result = await PlanningCalendarService.getCalendarData(
      {} as never,
      ORG_ID,
      USER_ID,
      snapshot([PLANNING_TASKS_READ]),
      INPUT,
      "Europe/Warsaw"
    );

    expect(result.success).toBe(true);
    expect(result.success ? result.data.events[0]?.dueDate : null).toBe("2026-06-12");
  });
});

describe("PlanningCalendarService warehouse sources", () => {
  it("shows deliveries and stocktaking as read-only all-day items", async () => {
    vi.mocked(WarehouseCalendarService.listDeliveries).mockResolvedValue({
      success: true,
      data: [
        {
          id: "po-1",
          po_number: "PO-001",
          status: "ordered",
          expected_delivery_date: "2026-06-10",
          supplier_name: "Acme",
          branch_id: "b-1",
        },
      ],
    });
    vi.mocked(WarehouseCalendarService.listCounts).mockResolvedValue({
      success: true,
      data: [
        {
          id: "c-1",
          count_number: "INW-7",
          status: "counting",
          start_date: "2026-06-03",
          end_date: "2026-06-05",
          branch_id: "b-1",
        },
      ],
    });

    const result = await PlanningCalendarService.getCalendarData(
      {} as never,
      ORG_ID,
      USER_ID,
      snapshot([WAREHOUSE_PROCUREMENT_READ, WAREHOUSE_AUDITS_READ]),
      INPUT,
      "Europe/Warsaw"
    );

    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data.sources.map((source) => source.id)).toEqual([
      PURCHASE_DELIVERIES_SOURCE_ID,
      INVENTORY_COUNTS_SOURCE_ID,
    ]);
    expect(WarehouseCalendarService.listCounts).toHaveBeenCalledWith(
      {},
      ORG_ID,
      INPUT,
      "Europe/Warsaw"
    );
    const delivery = result.data.events.find((event) => event.id === "purchase_order:po-1");
    expect(delivery).toMatchObject({
      title: "PO-001 · Acme",
      startDate: "2026-06-10",
      endDate: "2026-06-10",
      allDay: true,
      sourceModule: "warehouse",
      sourceType: "purchase_order",
      calendarSourceId: PURCHASE_DELIVERIES_SOURCE_ID,
    });
    const count = result.data.events.find((event) => event.id === "inventory_count:c-1");
    expect(count).toMatchObject({
      title: "INW-7",
      startDate: "2026-06-03",
      endDate: "2026-06-05",
      sourceType: "inventory_count",
    });
  });

  it("skips warehouse sources without the warehouse module", async () => {
    vi.mocked(EntitlementsService.hasModuleAccess).mockResolvedValue(false);

    const result = await PlanningCalendarService.getCalendarData(
      {} as never,
      ORG_ID,
      USER_ID,
      snapshot([WAREHOUSE_PROCUREMENT_READ, WAREHOUSE_AUDITS_READ]),
      INPUT,
      "UTC"
    );

    expect(result.success && result.data.sources).toEqual([]);
    expect(WarehouseCalendarService.listDeliveries).not.toHaveBeenCalled();
    expect(WarehouseCalendarService.listCounts).not.toHaveBeenCalled();
  });

  it("does not query warehouse dates for the undated pool only", async () => {
    await PlanningCalendarService.getCalendarData(
      {} as never,
      ORG_ID,
      USER_ID,
      snapshot([WAREHOUSE_PROCUREMENT_READ, WAREHOUSE_AUDITS_READ]),
      { ...INPUT, includeScheduled: false },
      "UTC"
    );

    expect(WarehouseCalendarService.listDeliveries).not.toHaveBeenCalled();
    expect(WarehouseCalendarService.listCounts).not.toHaveBeenCalled();
  });
});

describe("PlanningCalendarService invitations", () => {
  const row = (id: string, calendarId: string) => ({
    id,
    calendar_id: calendarId,
    title: id,
    description: null,
    all_day: true,
    start_date: "2026-06-10",
    end_date: "2026-06-10",
    start_at: null,
    end_at: null,
    timezone: "Europe/Warsaw",
    resource_id: null,
    attendees: [{ user_id: USER_ID }, { user_id: "user-2" }],
  });

  it("shows events the viewer attends on others' calendars once, with their attendees", async () => {
    vi.mocked(AppCalendarService.listNativeCalendars).mockResolvedValue({
      success: true,
      data: [{ id: "cal-1", name: "Mine", default_color: "#14b8a6" }] as never,
    });
    vi.mocked(AppCalendarService.listEventsForCalendar).mockResolvedValue({
      success: true,
      data: [row("e-own", "cal-1")] as never,
    });
    vi.mocked(AppCalendarService.listInvitedEvents).mockResolvedValue({
      success: true,
      data: [row("e-own", "cal-1"), row("e-invited", "cal-other")] as never,
    });

    const result = await PlanningCalendarService.getCalendarData(
      {} as never,
      ORG_ID,
      USER_ID,
      snapshot([PLANNING_READ]),
      INPUT,
      "UTC"
    );

    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(AppCalendarService.listInvitedEvents).toHaveBeenCalledWith(
      {},
      ORG_ID,
      USER_ID,
      ["cal-1"],
      INPUT
    );
    expect(result.data.events.map((event) => [event.id, event.calendarSourceId])).toEqual([
      ["native_event:e-own", "native:cal-1"],
      ["native_event:e-invited", INVITATIONS_SOURCE_ID],
    ]);
    expect(result.data.events[1].metadata?.attendeeIds).toEqual([USER_ID, "user-2"]);
  });
});

describe("taskOrCardScheduleFields", () => {
  const base = {
    due_date: "2026-12-09",
    calendar_all_day: null,
    calendar_start_date: null,
    calendar_end_date: null,
    calendar_start_at: null,
    calendar_end_at: null,
    calendar_timezone: null,
  };

  it("shows a plain due date as an all-day deadline", () => {
    const fields = taskOrCardScheduleFields({ ...base, due_at: "2026-12-09T11:00:00.000Z" });
    expect(fields).toMatchObject({ dueDate: "2026-12-09", allDay: true, displayMode: "deadline" });
  });

  it("shows a due date with a time at that time, still as a deadline", () => {
    const fields = taskOrCardScheduleFields({
      ...base,
      due_at: "2026-12-09T13:00:00.000Z",
      due_has_time: true,
    });
    expect(fields).toMatchObject({
      allDay: false,
      displayMode: "deadline",
      startAt: "2026-12-09T13:00:00.000Z",
      endAt: "2026-12-09T13:30:00.000Z",
    });
  });
});

describe("recurringOccurrenceSchedules", () => {
  const base = {
    due_at: null,
    due_has_time: false,
    due_date: "2026-12-07",
    calendar_all_day: null,
    calendar_start_date: null,
    calendar_end_date: null,
    calendar_start_at: null,
    calendar_end_at: null,
    calendar_timezone: "Europe/Warsaw",
  };
  const range = { rangeStart: "2026-11-30", rangeEnd: "2027-01-10" };
  const now = new Date("2026-12-07T10:00:00Z");

  it("draws the later weekly deadlines of a repeating task in the range", () => {
    const days = recurringOccurrenceSchedules(
      { ...base, recurrence: { freq: "weekly" } },
      range,
      "UTC",
      now
    ).map((occurrence) => occurrence.schedule.dueDate);
    expect(days).toEqual(["2026-12-14", "2026-12-21", "2026-12-28", "2027-01-04"]);
  });

  it("keeps the time of a timed deadline and of scheduled work", () => {
    const [first] = recurringOccurrenceSchedules(
      {
        ...base,
        due_at: "2026-12-07T08:00:00.000Z",
        due_has_time: true,
        recurrence: { freq: "daily" },
      },
      range,
      "UTC",
      now
    );
    expect(first.schedule.startAt).toBe("2026-12-08T08:00:00.000Z");

    const [block] = recurringOccurrenceSchedules(
      {
        ...base,
        calendar_all_day: false,
        calendar_start_at: "2026-12-07T09:00:00.000Z",
        calendar_end_at: "2026-12-07T10:30:00.000Z",
        recurrence: { freq: "weekly" },
      },
      range,
      "UTC",
      now
    );
    expect([block.schedule.startAt, block.schedule.endAt]).toEqual([
      "2026-12-14T09:00:00.000Z",
      "2026-12-14T10:30:00.000Z",
    ]);
  });

  it("draws nothing for a task without a rule or a day", () => {
    expect(recurringOccurrenceSchedules({ ...base, recurrence: null }, range, "UTC", now)).toEqual(
      []
    );
    expect(
      recurringOccurrenceSchedules(
        { ...base, due_date: null, recurrence: { freq: "daily" } },
        range,
        "UTC",
        now
      )
    ).toEqual([]);
  });

  it("starts after today for an overdue series", () => {
    const days = recurringOccurrenceSchedules(
      { ...base, due_date: "2026-12-01", recurrence: { freq: "daily", until: "2026-12-10" } },
      range,
      "UTC",
      now
    ).map((occurrence) => occurrence.day);
    expect(days).toEqual(["2026-12-08", "2026-12-09", "2026-12-10"]);
  });
});
