import { z } from "zod";

const dateOnlySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Expected yyyy-MM-dd date");
const timezoneSchema = z.string().trim().min(1).max(80);
const calendarScheduleSchema = z.discriminatedUnion("allDay", [
  z.object({
    allDay: z.literal(true),
    startDate: dateOnlySchema,
    endDate: dateOnlySchema,
    timezone: timezoneSchema,
  }),
  z.object({
    allDay: z.literal(false),
    startAt: z.string().datetime(),
    endAt: z.string().datetime(),
    timezone: timezoneSchema,
  }),
]);

export const getPlanningCalendarDataSchema = z
  .object({
    rangeStart: dateOnlySchema,
    rangeEnd: dateOnlySchema,
    visibleSourceIds: z.array(z.string().min(1)).max(100).optional(),
    includeUnscheduled: z.boolean().optional().default(true),
    /** false reads only the pool of items without a date (the range is then ignored). */
    includeScheduled: z.boolean().optional().default(true),
    unscheduledLimit: z.number().int().min(0).max(200).optional().default(50),
    unscheduledSearch: z.string().trim().max(120).optional(),
    /** The zone the calendar draws days in (the viewer's browser); range days are read in it. */
    timeZone: timezoneSchema.optional(),
  })
  .refine((input) => input.rangeStart <= input.rangeEnd, {
    message: "rangeStart must be before or equal to rangeEnd",
    path: ["rangeEnd"],
  });

/** Moving one later occurrence of a repeating task or card. */
export const rescheduleOccurrenceSchema = z.object({
  sourceType: z.enum(["planning_task", "kanban_card"]),
  sourceId: z.string().uuid(),
  boardId: z.string().uuid().optional(),
  occurrenceDay: dateOnlySchema,
  newDay: dateOnlySchema,
  /** this = only this occurrence; following = this one and the ones after it. */
  scope: z.enum(["this", "following"]),
});

export type RescheduleOccurrenceInput = z.infer<typeof rescheduleOccurrenceSchema>;

export const updateCalendarItemDueDateSchema = z.object({
  sourceType: z.enum(["planning_task", "helpdesk_ticket", "kanban_card", "native_event"]),
  sourceId: z.string().uuid(),
  boardId: z.string().uuid().optional(),
  dueDate: dateOnlySchema.nullable(),
  /** A due time kept when a timed deadline is moved; its day must be dueDate. */
  dueAt: z.string().datetime().optional(),
});

export const updateCalendarItemScheduleSchema = z.object({
  sourceType: z.enum(["planning_task", "kanban_card", "native_event"]),
  sourceId: z.string().uuid(),
  boardId: z.string().uuid().optional(),
  calendarId: z.string().uuid().optional(),
  schedule: calendarScheduleSchema.nullable(),
});

const calendarKeySchema = z
  .string()
  .min(1)
  .max(220)
  .regex(
    /^(source:(planning_tasks|helpdesk_tickets|purchase_deliveries|inventory_counts|invitations|kanban-board:[0-9a-fA-F-]{36})|native:[0-9a-fA-F-]{36})$/
  );

const colorSchema = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/, "Expected hex color")
  .nullable();

export const updateCalendarSourceSettingsSchema = z.object({
  calendarKey: calendarKeySchema,
  color: colorSchema.optional(),
  visible: z.boolean().nullable().optional(),
  position: z.number().int().min(0).max(10000).nullable().optional(),
});

export const resetCalendarSourceColorSchema = z.object({
  calendarKey: calendarKeySchema,
});

export const createNativeCalendarSchema = z.object({
  name: z.string().trim().min(1).max(160),
  defaultColor: colorSchema.optional(),
  visibility: z.enum(["private", "organization"]).optional(),
});

export const deleteNativeCalendarSchema = z.object({
  calendarId: z.string().uuid(),
});

export const nativeCalendarEventSchema = z.object({
  id: z.string().uuid().optional(),
  calendarId: z.string().uuid(),
  title: z.string().trim().min(1).max(300),
  description: z.string().trim().max(4000).nullable().optional(),
  schedule: calendarScheduleSchema,
  /** The booked resource; null frees it, left out keeps it as it is. */
  resourceId: z.string().uuid().nullable().optional(),
  /** Save even when the resource is already booked at that time. */
  allowConflict: z.boolean().optional(),
  /** The people taking part; left out keeps them as they are. */
  attendeeIds: z.array(z.string().uuid()).max(100).optional(),
});

export const deleteNativeCalendarEventSchema = z.object({
  id: z.string().uuid(),
  calendarId: z.string().uuid(),
});

export type CalendarScheduleInput =
  | { allDay: true; startDate: string; endDate: string; timezone: string }
  | { allDay: false; startAt: string; endAt: string; timezone: string };
export type GetPlanningCalendarDataInput = z.infer<typeof getPlanningCalendarDataSchema>;
export type UpdateCalendarItemDueDateInput = z.infer<typeof updateCalendarItemDueDateSchema>;
export type UpdateCalendarItemScheduleInput = {
  sourceType: "planning_task" | "kanban_card" | "native_event";
  sourceId: string;
  boardId?: string;
  calendarId?: string;
  schedule: CalendarScheduleInput | null;
};
export type UpdateCalendarSourceSettingsInput = z.infer<typeof updateCalendarSourceSettingsSchema>;
export type CreateNativeCalendarInput = z.infer<typeof createNativeCalendarSchema>;
export type NativeCalendarEventInput = {
  id?: string;
  calendarId: string;
  title: string;
  description?: string | null;
  schedule: CalendarScheduleInput;
  resourceId?: string | null;
  allowConflict?: boolean;
  attendeeIds?: string[];
};
export type DeleteNativeCalendarEventInput = z.infer<typeof deleteNativeCalendarEventSchema>;
