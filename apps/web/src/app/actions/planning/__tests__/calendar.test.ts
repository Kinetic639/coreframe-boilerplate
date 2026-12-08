/**
 * @vitest-environment node
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  HELPDESK_TICKETS_MANAGE,
  PLANNING_BOARDS_READ,
  PLANNING_BOARDS_UPDATE,
  PLANNING_READ,
  PLANNING_TASKS_READ,
  PLANNING_TASKS_UPDATE,
  WAREHOUSE_PROCUREMENT_READ,
} from "@/lib/constants/permissions";
import { MODULE_HELPDESK, MODULE_WAREHOUSE } from "@/lib/constants/modules";
import {
  HELPDESK_TICKETS_SOURCE_ID,
  INVENTORY_COUNTS_SOURCE_ID,
  PLANNING_TASKS_SOURCE_ID,
  PURCHASE_DELIVERIES_SOURCE_ID,
} from "@/lib/constants/planning-calendar";

const {
  mockCreateClient,
  mockGetUser,
  mockLoadDashboardContextV2,
  mockGetCalendarData,
  mockUpdateTaskDueAt,
  mockRescheduleOccurrence,
  mockUpdateTicketDueAt,
  mockUpdateCardDueAt,
  mockGetBoard,
  mockHasModuleAccess,
  mockGetOrCreatePreferences,
  mockListNativeCalendars,
  mockCreateNativeCalendar,
  mockSoftDeleteNativeCalendar,
  mockUpsertUserSettings,
  mockResetUserColor,
  mockRevalidatePath,
  mockCreateNativeEvent,
  mockUpdateNativeEvent,
  mockUpdateNativeEventSchedule,
  mockGetNativeEventResourceId,
  mockFindConflicts,
  mockSetAttendees,
} = vi.hoisted(() => ({
  mockSetAttendees: vi.fn(),
  mockCreateNativeEvent: vi.fn(),
  mockUpdateNativeEvent: vi.fn(),
  mockUpdateNativeEventSchedule: vi.fn(),
  mockGetNativeEventResourceId: vi.fn(),
  mockFindConflicts: vi.fn(),
  mockCreateClient: vi.fn(),
  mockGetUser: vi.fn(),
  mockLoadDashboardContextV2: vi.fn(),
  mockGetCalendarData: vi.fn(),
  mockUpdateTaskDueAt: vi.fn(),
  mockRescheduleOccurrence: vi.fn(),
  mockUpdateTicketDueAt: vi.fn(),
  mockUpdateCardDueAt: vi.fn(),
  mockGetBoard: vi.fn(),
  mockHasModuleAccess: vi.fn(),
  mockGetOrCreatePreferences: vi.fn(),
  mockListNativeCalendars: vi.fn(),
  mockCreateNativeCalendar: vi.fn(),
  mockSoftDeleteNativeCalendar: vi.fn(),
  mockUpsertUserSettings: vi.fn(),
  mockResetUserColor: vi.fn(),
  mockRevalidatePath: vi.fn(),
}));

vi.mock("@/utils/supabase/server", () => ({
  createClient: mockCreateClient,
}));

vi.mock("@/server/loaders/v2/load-dashboard-context.v2", () => ({
  loadDashboardContextV2: mockLoadDashboardContextV2,
}));

vi.mock("@/server/services/planning-calendar.service", () => ({
  PlanningCalendarService: {
    getCalendarData: mockGetCalendarData,
  },
}));

vi.mock("@/server/services/planning-tasks.service", () => ({
  PlanningTasksService: {
    updateDueAt: mockUpdateTaskDueAt,
    rescheduleOccurrence: mockRescheduleOccurrence,
  },
}));

vi.mock("@/server/services/helpdesk-tickets.service", () => ({
  HelpdeskTicketsService: {
    updateDueAt: mockUpdateTicketDueAt,
  },
}));

vi.mock("@/server/services/kanban-boards.service", () => ({
  KanbanBoardsService: {
    updateCardDueAt: mockUpdateCardDueAt,
    getBoard: mockGetBoard,
  },
}));

vi.mock("@/server/services/app-calendar.service", () => ({
  AppCalendarService: {
    listNativeCalendars: mockListNativeCalendars,
    createNativeCalendar: mockCreateNativeCalendar,
    softDeleteNativeCalendar: mockSoftDeleteNativeCalendar,
    upsertUserSettings: mockUpsertUserSettings,
    resetUserColor: mockResetUserColor,
    createNativeEvent: mockCreateNativeEvent,
    updateNativeEvent: mockUpdateNativeEvent,
    updateNativeEventSchedule: mockUpdateNativeEventSchedule,
    getNativeEventResourceId: mockGetNativeEventResourceId,
    setAttendees: mockSetAttendees,
  },
}));

vi.mock("@/server/services/planning-resources.service", () => ({
  PlanningResourcesService: { findConflicts: mockFindConflicts },
}));

vi.mock("@/server/services/entitlements-service", () => ({
  EntitlementsService: {
    hasModuleAccess: mockHasModuleAccess,
  },
}));

vi.mock("@/server/time-zone", () => ({
  getTimeZoneSettings: async () => {
    const prefs = await mockGetOrCreatePreferences();
    return { organization: "Europe/Warsaw", user: prefs.timezone, effective: prefs.timezone };
  },
  getOrganizationTimeZone: async () => (await mockGetOrCreatePreferences()).timezone,
}));

vi.mock("next/cache", () => ({
  revalidatePath: mockRevalidatePath,
}));

import {
  createNativeCalendarAction,
  createNativeCalendarEventAction,
  updateCalendarItemScheduleAction,
  updateNativeCalendarEventAction,
  deleteNativeCalendarAction,
  getPlanningCalendarDataAction,
  resetCalendarSourceColorAction,
  updateCalendarItemDueDateAction,
  rescheduleOccurrenceAction,
  updateCalendarSourceSettingsAction,
} from "../calendar";

const ORG_ID = "11111111-1111-4111-8111-111111111111";
const USER_ID = "22222222-2222-4222-8222-222222222222";
const TASK_ID = "33333333-3333-4333-8333-333333333333";
const TICKET_ID = "44444444-4444-4444-8444-444444444444";
const BOARD_ID = "55555555-5555-4555-8555-555555555555";
const CARD_ID = "66666666-6666-4666-8666-666666666666";
const CALENDAR_ID = "77777777-7777-4777-8777-777777777777";
const EVENT_ID = "88888888-8888-4888-8888-888888888888";
const RESOURCE_ID = "99999999-9999-4999-8999-999999999999";
const TIMED = {
  allDay: false as const,
  startAt: "2026-12-10T08:00:00.000Z",
  endAt: "2026-12-10T10:00:00.000Z",
  timezone: "Europe/Warsaw",
};
const CONFLICT = {
  eventId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  title: "Dostawa Acme",
  startsAt: "2026-12-10T09:00:00.000Z",
  endsAt: "2026-12-10T11:00:00.000Z",
  allDay: false,
};

function makeContext(allow: string[] = []) {
  return {
    app: { activeOrgId: ORG_ID },
    user: {
      user: { id: USER_ID },
      permissionSnapshot: { allow, deny: [] },
    },
  };
}

function resetAuthorizedContext(allow: string[] = [PLANNING_READ]) {
  mockCreateClient.mockResolvedValue({
    auth: {
      getUser: mockGetUser,
      getClaims: () => claimsFromGetUser(),
    },
  });
  mockGetUser.mockResolvedValue({ data: { user: { id: USER_ID } }, error: null });
  mockLoadDashboardContextV2.mockResolvedValue(makeContext(allow));
  mockGetOrCreatePreferences.mockResolvedValue({ timezone: "Europe/Warsaw" });
  mockGetCalendarData.mockResolvedValue({
    success: true,
    data: { sources: [], events: [], unscheduled: [], hasMoreUnscheduled: false },
  });
  mockUpdateTaskDueAt.mockResolvedValue({ success: true, data: undefined });
  mockUpdateTicketDueAt.mockResolvedValue({ success: true, data: undefined });
  mockUpdateCardDueAt.mockResolvedValue({ success: true, data: undefined });
  mockGetBoard.mockResolvedValue({ success: true, data: { id: BOARD_ID } });
  mockHasModuleAccess.mockResolvedValue(true);
  mockListNativeCalendars.mockResolvedValue({ success: true, data: [] });
  mockCreateNativeCalendar.mockResolvedValue({ success: true, data: { id: BOARD_ID } });
  mockSoftDeleteNativeCalendar.mockResolvedValue({ success: true, data: undefined });
  mockUpsertUserSettings.mockResolvedValue({ success: true, data: undefined });
  mockResetUserColor.mockResolvedValue({ success: true, data: undefined });
  mockCreateNativeEvent.mockResolvedValue({ success: true, data: { id: EVENT_ID } });
  mockUpdateNativeEvent.mockResolvedValue({ success: true, data: { id: EVENT_ID } });
  mockUpdateNativeEventSchedule.mockResolvedValue({ success: true, data: undefined });
  mockGetNativeEventResourceId.mockResolvedValue({ success: true, data: null });
  mockFindConflicts.mockResolvedValue({ success: true, data: [] });
  mockSetAttendees.mockResolvedValue({ success: true, data: [] });
  mockListNativeCalendars.mockResolvedValue({ success: true, data: [{ id: CALENDAR_ID }] });
}

beforeEach(() => {
  vi.clearAllMocks();
  resetAuthorizedContext();
});

describe("getPlanningCalendarDataAction", () => {
  it("rejects unauthenticated requests before reading calendar data", async () => {
    mockGetUser.mockResolvedValue({ data: { user: null }, error: null });

    const result = await getPlanningCalendarDataAction({
      rangeStart: "2026-06-01",
      rangeEnd: "2026-06-30",
    });

    expect(result.success).toBe(false);
    expect(mockGetCalendarData).not.toHaveBeenCalled();
  });

  it("requires planning read permission", async () => {
    mockLoadDashboardContextV2.mockResolvedValue(makeContext([]));

    const result = await getPlanningCalendarDataAction({
      rangeStart: "2026-06-01",
      rangeEnd: "2026-06-30",
    });

    expect(result.success).toBe(false);
    expect(mockGetCalendarData).not.toHaveBeenCalled();
  });

  it("passes bounded range, visible sources, caps, and user timezone to the service", async () => {
    await getPlanningCalendarDataAction({
      rangeStart: "2026-06-01",
      rangeEnd: "2026-06-30",
      visibleSourceIds: ["planning_task"],
      includeUnscheduled: false,
      unscheduledLimit: 20,
    });

    expect(mockGetCalendarData).toHaveBeenCalledWith(
      expect.anything(),
      ORG_ID,
      USER_ID,
      expect.objectContaining({ allow: [PLANNING_READ] }),
      expect.objectContaining({
        rangeStart: "2026-06-01",
        rangeEnd: "2026-06-30",
        visibleSourceIds: ["planning_task"],
        includeUnscheduled: false,
        unscheduledLimit: 20,
        rangeStartIso: "2026-05-31T22:00:00.000Z",
        rangeEndIso: "2026-06-30T21:59:59.999Z",
      }),
      "Europe/Warsaw"
    );
  });

  it("rejects inverted date ranges before calling the service", async () => {
    const result = await getPlanningCalendarDataAction({
      rangeStart: "2026-07-01",
      rangeEnd: "2026-06-01",
    });

    expect(result.success).toBe(false);
    expect(mockGetCalendarData).not.toHaveBeenCalled();
  });
});

describe("updateCalendarItemDueDateAction", () => {
  it("requires task update permission for planning task mutations", async () => {
    mockLoadDashboardContextV2.mockResolvedValue(makeContext([PLANNING_READ]));

    const result = await updateCalendarItemDueDateAction({
      sourceType: "planning_task",
      sourceId: TASK_ID,
      dueDate: "2026-06-12",
    });

    expect(result.success).toBe(false);
    expect(mockUpdateTaskDueAt).not.toHaveBeenCalled();
  });

  it("updates planning tasks with a timezone-normalized noon timestamp", async () => {
    resetAuthorizedContext([PLANNING_READ, PLANNING_TASKS_UPDATE]);

    const result = await updateCalendarItemDueDateAction({
      sourceType: "planning_task",
      sourceId: TASK_ID,
      dueDate: "2026-06-12",
    });

    expect(result.success).toBe(true);
    expect(mockUpdateTaskDueAt).toHaveBeenCalledWith(
      expect.anything(),
      ORG_ID,
      USER_ID,
      TASK_ID,
      "2026-06-12T10:00:00.000Z",
      "2026-06-12",
      false
    );
  });

  it("keeps the exact moment of a timed deadline", async () => {
    resetAuthorizedContext([PLANNING_READ, PLANNING_TASKS_UPDATE]);

    const result = await updateCalendarItemDueDateAction({
      sourceType: "planning_task",
      sourceId: TASK_ID,
      dueDate: "2026-06-12",
      dueAt: "2026-06-12T12:30:00.000Z",
    });

    expect(result.success).toBe(true);
    expect(mockUpdateTaskDueAt).toHaveBeenCalledWith(
      expect.anything(),
      ORG_ID,
      USER_ID,
      TASK_ID,
      "2026-06-12T12:30:00.000Z",
      "2026-06-12",
      true
    );
  });

  it("allows clearing planning task due dates with null", async () => {
    resetAuthorizedContext([PLANNING_READ, PLANNING_TASKS_UPDATE]);

    await updateCalendarItemDueDateAction({
      sourceType: "planning_task",
      sourceId: TASK_ID,
      dueDate: null,
    });

    expect(mockUpdateTaskDueAt).toHaveBeenCalledWith(
      expect.anything(),
      ORG_ID,
      USER_ID,
      TASK_ID,
      null,
      null,
      false
    );
  });

  it("requires helpdesk manage permission and module entitlement for ticket mutations", async () => {
    resetAuthorizedContext([PLANNING_READ, HELPDESK_TICKETS_MANAGE]);
    mockHasModuleAccess.mockResolvedValue(false);

    const result = await updateCalendarItemDueDateAction({
      sourceType: "helpdesk_ticket",
      sourceId: TICKET_ID,
      dueDate: "2026-06-12",
    });

    expect(result.success).toBe(false);
    expect(mockHasModuleAccess).toHaveBeenCalledWith(ORG_ID, MODULE_HELPDESK);
    expect(mockUpdateTicketDueAt).not.toHaveBeenCalled();
  });

  it("updates helpdesk ticket due dates after permission and entitlement checks", async () => {
    resetAuthorizedContext([PLANNING_READ, HELPDESK_TICKETS_MANAGE]);

    const result = await updateCalendarItemDueDateAction({
      sourceType: "helpdesk_ticket",
      sourceId: TICKET_ID,
      dueDate: "2026-06-12",
    });

    expect(result.success).toBe(true);
    expect(mockUpdateTicketDueAt).toHaveBeenCalledWith(
      expect.anything(),
      ORG_ID,
      TICKET_ID,
      "2026-06-12T10:00:00.000Z",
      "2026-06-12"
    );
  });

  it("requires board update permission and board id for kanban card mutations", async () => {
    resetAuthorizedContext([PLANNING_READ, PLANNING_BOARDS_UPDATE]);

    const result = await updateCalendarItemDueDateAction({
      sourceType: "kanban_card",
      sourceId: CARD_ID,
      dueDate: "2026-06-12",
    });

    expect(result.success).toBe(false);
    expect(mockUpdateCardDueAt).not.toHaveBeenCalled();
  });

  it("updates kanban cards through a board-scoped service call and revalidates board routes", async () => {
    resetAuthorizedContext([PLANNING_READ, PLANNING_BOARDS_UPDATE]);

    const result = await updateCalendarItemDueDateAction({
      sourceType: "kanban_card",
      sourceId: CARD_ID,
      boardId: BOARD_ID,
      dueDate: "2026-06-12",
    });

    expect(result.success).toBe(true);
    expect(mockUpdateCardDueAt).toHaveBeenCalledWith(
      expect.anything(),
      ORG_ID,
      USER_ID,
      CARD_ID,
      BOARD_ID,
      "2026-06-12T10:00:00.000Z",
      "2026-06-12",
      false
    );
    // The board caches are updated on the client; no server re-render of the page.
    expect(mockRevalidatePath).not.toHaveBeenCalled();
  });
});

describe("calendar source settings actions", () => {
  it("updates settings only for accessible task calendars", async () => {
    resetAuthorizedContext([PLANNING_READ, PLANNING_TASKS_READ]);

    const result = await updateCalendarSourceSettingsAction({
      calendarKey: PLANNING_TASKS_SOURCE_ID,
      color: "#a855f7",
      visible: true,
    });

    expect(result.success).toBe(true);
    expect(mockUpsertUserSettings).toHaveBeenCalledWith(
      expect.anything(),
      ORG_ID,
      USER_ID,
      PLANNING_TASKS_SOURCE_ID,
      expect.objectContaining({ color: "#a855f7", visible: true })
    );
  });

  it("updates settings of the warehouse sources for warehouse readers", async () => {
    resetAuthorizedContext([PLANNING_READ, WAREHOUSE_PROCUREMENT_READ]);

    const result = await updateCalendarSourceSettingsAction({
      calendarKey: PURCHASE_DELIVERIES_SOURCE_ID,
      visible: false,
    });

    expect(result.success).toBe(true);
    expect(mockHasModuleAccess).toHaveBeenCalledWith(ORG_ID, MODULE_WAREHOUSE);

    resetAuthorizedContext([PLANNING_READ]);
    const denied = await updateCalendarSourceSettingsAction({
      calendarKey: INVENTORY_COUNTS_SOURCE_ID,
      visible: false,
    });
    expect(denied.success).toBe(false);
  });

  it("rejects settings for inaccessible ticket calendars", async () => {
    resetAuthorizedContext([PLANNING_READ]);

    const result = await updateCalendarSourceSettingsAction({
      calendarKey: HELPDESK_TICKETS_SOURCE_ID,
      color: "#f97316",
    });

    expect(result.success).toBe(false);
    expect(mockUpsertUserSettings).not.toHaveBeenCalled();
  });

  it("validates private kanban board access before saving settings", async () => {
    resetAuthorizedContext([PLANNING_READ, PLANNING_BOARDS_READ]);

    const result = await updateCalendarSourceSettingsAction({
      calendarKey: `source:kanban-board:${BOARD_ID}`,
      color: "#22c55e",
    });

    expect(result.success).toBe(true);
    expect(mockGetBoard).toHaveBeenCalledWith(expect.anything(), ORG_ID, BOARD_ID, USER_ID);
    expect(mockUpsertUserSettings).toHaveBeenCalledWith(
      expect.anything(),
      ORG_ID,
      USER_ID,
      `source:kanban-board:${BOARD_ID}`,
      expect.objectContaining({ color: "#22c55e" })
    );
  });

  it("resets user source color without changing source defaults", async () => {
    resetAuthorizedContext([PLANNING_READ, PLANNING_TASKS_READ]);

    const result = await resetCalendarSourceColorAction({
      calendarKey: PLANNING_TASKS_SOURCE_ID,
    });

    expect(result.success).toBe(true);
    expect(mockResetUserColor).toHaveBeenCalledWith(
      expect.anything(),
      ORG_ID,
      USER_ID,
      PLANNING_TASKS_SOURCE_ID
    );
  });
});

describe("native calendar actions", () => {
  it("creates native calendars for planning users", async () => {
    resetAuthorizedContext([PLANNING_READ]);

    const result = await createNativeCalendarAction({
      name: "Team schedule",
      defaultColor: "#14b8a6",
    });

    expect(result.success).toBe(true);
    expect(mockCreateNativeCalendar).toHaveBeenCalledWith(
      expect.anything(),
      ORG_ID,
      USER_ID,
      expect.objectContaining({ name: "Team schedule", defaultColor: "#14b8a6" })
    );
  });

  it("soft-deletes native calendars through the calendar service", async () => {
    resetAuthorizedContext([PLANNING_READ]);

    const result = await deleteNativeCalendarAction({ calendarId: BOARD_ID });

    expect(result.success).toBe(true);
    expect(mockSoftDeleteNativeCalendar).toHaveBeenCalledWith(
      expect.anything(),
      ORG_ID,
      USER_ID,
      BOARD_ID
    );
  });
});

// getAuthUser() reads the verified token claims; derive them from the getUser mock.
async function claimsFromGetUser() {
  const result = await mockGetUser();
  const user = result?.data?.user;
  if (!user) return { data: null, error: result?.error ?? null };
  return {
    data: {
      claims: { sub: user.id, email: user.email, user_metadata: user.user_metadata ?? {} },
    },
    error: null,
  };
}

describe("rescheduleOccurrenceAction", () => {
  it("requires task update permission", async () => {
    mockLoadDashboardContextV2.mockResolvedValue(makeContext([PLANNING_READ]));
    const result = await rescheduleOccurrenceAction({
      sourceType: "planning_task",
      sourceId: TASK_ID,
      occurrenceDay: "2026-12-14",
      newDay: "2026-12-15",
      scope: "this",
    });
    expect(result.success).toBe(false);
    expect(mockRescheduleOccurrence).not.toHaveBeenCalled();
  });

  it("moves one occurrence of a repeating task", async () => {
    resetAuthorizedContext([PLANNING_READ, PLANNING_TASKS_UPDATE]);
    mockRescheduleOccurrence.mockResolvedValue({ success: true, data: { id: TASK_ID } });
    const result = await rescheduleOccurrenceAction({
      sourceType: "planning_task",
      sourceId: TASK_ID,
      occurrenceDay: "2026-12-14",
      newDay: "2026-12-15",
      scope: "following",
    });
    expect(result.success).toBe(true);
    expect(mockRescheduleOccurrence).toHaveBeenCalledWith(expect.anything(), expect.any(String), {
      taskId: TASK_ID,
      occurrenceDay: "2026-12-14",
      newDay: "2026-12-15",
      scope: "following",
    });
  });

  it("needs the board for a card", async () => {
    resetAuthorizedContext([PLANNING_READ, PLANNING_BOARDS_UPDATE]);
    const result = await rescheduleOccurrenceAction({
      sourceType: "kanban_card",
      sourceId: TASK_ID,
      occurrenceDay: "2026-12-14",
      newDay: "2026-12-15",
      scope: "this",
    });
    expect(result.success).toBe(false);
  });
});

describe("resource bookings", () => {
  it("refuses a booking of a taken resource and lists what holds it", async () => {
    mockFindConflicts.mockResolvedValue({ success: true, data: [CONFLICT] });

    const result = await createNativeCalendarEventAction({
      calendarId: CALENDAR_ID,
      title: "Rozładunek",
      schedule: TIMED,
      resourceId: RESOURCE_ID,
    });

    expect(result).toEqual({ success: false, error: "RESOURCE_CONFLICT", conflicts: [CONFLICT] });
    expect(mockFindConflicts).toHaveBeenCalledWith(
      expect.anything(),
      ORG_ID,
      RESOURCE_ID,
      TIMED,
      undefined
    );
    expect(mockCreateNativeEvent).not.toHaveBeenCalled();
  });

  it("books anyway once the person agreed", async () => {
    mockFindConflicts.mockResolvedValue({ success: true, data: [CONFLICT] });

    const result = await createNativeCalendarEventAction({
      calendarId: CALENDAR_ID,
      title: "Rozładunek",
      schedule: TIMED,
      resourceId: RESOURCE_ID,
      allowConflict: true,
    });

    expect(result).toEqual({ success: true, data: { id: EVENT_ID } });
    expect(mockFindConflicts).not.toHaveBeenCalled();
  });

  it("checks an edit against the resource it already books, leaving itself out", async () => {
    mockGetNativeEventResourceId.mockResolvedValue({ success: true, data: RESOURCE_ID });

    const result = await updateNativeCalendarEventAction({
      id: EVENT_ID,
      calendarId: CALENDAR_ID,
      title: "Rozładunek",
      schedule: TIMED,
    });

    expect(result.success).toBe(true);
    expect(mockFindConflicts).toHaveBeenCalledWith(
      expect.anything(),
      ORG_ID,
      RESOURCE_ID,
      TIMED,
      EVENT_ID
    );
  });

  it("does not drop a moved booking onto another one", async () => {
    mockGetNativeEventResourceId.mockResolvedValue({ success: true, data: RESOURCE_ID });
    mockFindConflicts.mockResolvedValue({ success: true, data: [CONFLICT] });

    const result = await updateCalendarItemScheduleAction({
      sourceType: "native_event",
      sourceId: EVENT_ID,
      calendarId: CALENDAR_ID,
      schedule: TIMED,
    });

    expect(result).toMatchObject({ success: false, error: "RESOURCE_CONFLICT" });
    expect(mockUpdateNativeEventSchedule).not.toHaveBeenCalled();
  });

  it("saves events without a resource without checking", async () => {
    const result = await createNativeCalendarEventAction({
      calendarId: CALENDAR_ID,
      title: "Spotkanie",
      schedule: TIMED,
    });

    expect(result.success).toBe(true);
    expect(mockFindConflicts).not.toHaveBeenCalled();
  });
});

describe("event attendees", () => {
  const ANNA = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

  it("saves the attendees of a new event", async () => {
    const result = await createNativeCalendarEventAction({
      calendarId: CALENDAR_ID,
      title: "Odprawa",
      schedule: TIMED,
      attendeeIds: [ANNA],
    });

    expect(result.success).toBe(true);
    expect(mockSetAttendees).toHaveBeenCalledWith(expect.anything(), EVENT_ID, [ANNA]);
  });

  it("keeps the attendees when an edit leaves them out, and clears them on an empty list", async () => {
    await updateNativeCalendarEventAction({
      id: EVENT_ID,
      calendarId: CALENDAR_ID,
      title: "Odprawa",
      schedule: TIMED,
    });
    expect(mockSetAttendees).not.toHaveBeenCalled();

    await updateNativeCalendarEventAction({
      id: EVENT_ID,
      calendarId: CALENDAR_ID,
      title: "Odprawa",
      schedule: TIMED,
      attendeeIds: [],
    });
    expect(mockSetAttendees).toHaveBeenCalledWith(expect.anything(), EVENT_ID, []);
  });

  it("reports when the attendees could not be saved", async () => {
    mockSetAttendees.mockResolvedValue({ success: false, error: "Attendee is not a member" });

    const result = await createNativeCalendarEventAction({
      calendarId: CALENDAR_ID,
      title: "Odprawa",
      schedule: TIMED,
      attendeeIds: [ANNA],
    });

    expect(result).toEqual({ success: false, error: "Attendee is not a member" });
  });
});
