/** "team" is drawn by the page (renderTeamView): one row per person over a week. */
export type CalendarView = "month" | "week" | "day" | "list" | "timeline" | "year" | "team";

export type EventCategory = "meeting" | "task" | "workshop" | "warehouse" | "reminder" | "personal";

export interface CalendarEvent {
  id: string;
  title: string;
  dueDate?: string;
  displayMode?: "deadline" | "scheduled";
  description?: string;
  start: Date;
  end: Date;
  allDay?: boolean;
  color?: string; // Hex color or styling alias
  category: EventCategory;
  status?: "confirmed" | "tentative" | "cancelled";
  priority?: "low" | "medium" | "high";
  location?: string;
  attendees?: string[];
  sourceModule?: string;
  sourceType?: string;
  sourceId?: string;
  isDraggable?: boolean;
  isResizable?: boolean;
  isProvisional?: boolean;
  resourceId?: string;
  metadata?: Record<string, unknown>;
  calendarSourceId?: string;
  /** A finished task: drawn struck through and faded. */
  isCompleted?: boolean;
}

export interface BackgroundEvent {
  id: string;
  title: string;
  start: Date;
  end: Date;
  color: string; // Tailwind bg class color, or hex
  opacity?: number; // e.g., 0.15
  type: "break" | "closed" | "holiday" | "unavailable" | "focus";
  resourceId?: string;
}

export interface UnscheduledTask {
  id: string;
  title: string;
  description?: string;
  estimatedDurationMinutes: number;
  priority?: "low" | "medium" | "high";
  category: EventCategory;
  color?: string;
  calendarSourceId?: string;
}

export type SchedulerTheme = "light" | "dark" | "system";

export type SchedulerLocale = "en" | "pl" | "de";

export type SchedulerTimezone =
  | "Local"
  | "UTC"
  | "Europe/Warsaw"
  | "Europe/Berlin"
  | "America/New_York";

/** The organization's working time: weekdays (0 = Sunday, as Date.getDay) and hours. */
export interface WorkingHours {
  days: number[];
  /** Minutes from midnight. */
  startMinutes: number;
  endMinutes: number;
}

export interface SchedulerSettings {
  showWeekends: boolean;
  showBackgroundEvents: boolean;
  showTaskPool: boolean;
  showWeekNumbers: boolean;
  showCurrentTimeIndicator: boolean;
  theme: SchedulerTheme;
  locale: SchedulerLocale;
  timezone: SchedulerTimezone;
  timeFormat: "12h" | "24h";
  dayStartHour: number;
  dayEndHour: number;
  autoTimeScale?: boolean;
  visibleCategories: Record<EventCategory, boolean>;
  visibleCalendarSources?: Record<string, boolean>;
}

export interface CalendarSource {
  id: string;
  key?: string;
  label: string;
  category: EventCategory;
  module: "planning" | "helpdesk" | "kanban" | "calendar" | "warehouse";
  kind?: "source" | "native";
  color?: string;
  defaultColor?: string;
  visible?: boolean;
  position?: number | null;
  sourceType?:
    | "planning_tasks"
    | "helpdesk_tickets"
    | "kanban_board"
    | "native_calendar"
    | "purchase_deliveries"
    | "inventory_counts"
    | "invitations";
  sourceId?: string;
  boardId?: string;
}

export interface SchedulerLabels {
  [key: string]: string;
  allTasksScheduled: string;
  moreUnscheduledAvailable: string;
}
