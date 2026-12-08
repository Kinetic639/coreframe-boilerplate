"use client";

import { planningRead } from "@/lib/planning/read";
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { toast } from "react-toastify";
import { addDays, format, differenceInCalendarDays, startOfDay } from "date-fns";
import { CalendarOff, CheckCircle2, ExternalLink, Loader2, Rss, Trash2 } from "lucide-react";
import { Link } from "@/i18n/navigation";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type {
  CalendarEvent,
  CalendarSource,
  CalendarView,
  SchedulerSettings,
  UnscheduledTask,
} from "@/components/primitives/scheduler";
import {
  LABELS_MAP,
  LOCALE_MAP,
  withTimeOfDay,
} from "@/components/primitives/scheduler/scheduler-utils";
import {
  createNativeCalendarEventAction,
  createNativeCalendarAction,
  deleteNativeCalendarEventAction,
  resetCalendarSourceColorAction,
  updateCalendarSourceSettingsAction,
  updateCalendarItemDueDateAction,
  updateCalendarItemScheduleAction,
  rescheduleOccurrenceAction,
  updateNativeCalendarEventAction,
} from "@/app/actions/planning/calendar";
import { useDebounce } from "@/hooks/use-debounce";
import { dateOnlyToLocalDate, dateToDateOnly } from "@/lib/planning/calendar-dates";
import { TaskEditorDialog } from "@/components/planning/task-editor";
import { useUiStoreV2 } from "@/lib/stores/v2/ui-store";
import {
  HELPDESK_TICKETS_SOURCE_ID,
  INVENTORY_COUNTS_SOURCE_ID,
  INVITATIONS_SOURCE_ID,
  PURCHASE_DELIVERIES_SOURCE_ID,
  KANBAN_CALENDAR_KEY_PREFIX,
  PLANNING_TASKS_SOURCE_ID,
} from "@/lib/constants/planning-calendar";
import type {
  CalendarEventDTO,
  CalendarItemSourceType,
  PlanningCalendarData,
  UnscheduledItemDTO,
} from "@/lib/types/planning-calendar";
import {
  type CalendarFilters,
  type CalendarRange,
  matchesCalendarFilters,
  matchesCalendarSearch,
  type CalendarUiPrefs,
  CALENDAR_DATE_PARAM,
  CALENDAR_VIEW_PARAM,
  DEFAULT_UNSCHEDULED_LIMIT,
  type PlanningCalendarView,
  eventsQueryInput,
  isPoolQueryKey,
  calendarDataQueries,
  parseCalendarView,
  planningCalendarKeys,
  poolQueryInput,
  rangeForView,
  rangeFromQueryKey,
  stepCalendarDate,
  writeCalendarUiPrefs,
} from "../_lib/calendar-state";
import { CalendarSearch } from "./calendar-search";
import { CalendarAttendeesField, memberDisplayName } from "./calendar-attendees-field";
import {
  DEFAULT_WORKING_HOURS,
  dailyWorkingHours,
  workingHoursToMinutes,
  type PlanningWorkingHours,
} from "@/lib/planning/working-hours";
import { formatConflictTime } from "../_lib/resource-conflicts";
import { RESOURCE_CONFLICT_ERROR, type ResourceConflict } from "@/lib/types/planning-resources";
import { CalendarSkeleton } from "./calendar-skeleton";
import { CalendarFiltersButton } from "./calendar-filters";
import {
  CalendarQuickTaskDialog,
  type QuickTaskDraft,
  type QuickTaskPrefill,
} from "./calendar-quick-task-dialog";
import { PlanningTaskCreateDialog } from "../tasks/_components/planning-task-create-dialog";
import { newTaskCalendarEvent } from "../_lib/new-task-event";
import { changeTaskStatusAction, createTaskAction } from "@/app/actions/planning";
import type { CreateTaskInput } from "@/lib/validations/planning";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { usePlanningCalendarRealtime } from "./use-planning-calendar-realtime";
import { CalendarTeamView } from "./calendar-team-view";
import { CalendarFeedDialog } from "./calendar-feed-dialog";
import { CalendarAbsenceDialog, type AbsenceDraft } from "./calendar-absence-dialog";
import {
  approveAbsenceAction,
  deleteAbsenceAction,
  saveAbsenceAction,
} from "@/app/actions/planning/absences";
import type { SaveAbsenceInput } from "@/lib/validations/planning-absences";
import type { SchedulerTeamViewContext } from "@/components/primitives/scheduler";
import { publicHolidaysBetween } from "@/lib/planning/public-holidays";
import type { BackgroundEvent } from "@/components/primitives/scheduler";

// The scheduler draws days and times in the browser's zone, so it renders in
// the browser only; the server sends the data and a calendar-shaped skeleton.
const CalendarScheduler = dynamic(
  () => import("@/components/primitives/scheduler").then((module) => module.CalendarScheduler),
  { ssr: false, loading: () => <CalendarSkeleton /> }
);
import type { PlanningPriorityBadgeConfig } from "@/components/planning/planning-task-priority-badge";

interface Member {
  user_id: string;
  name: string | null;
  email: string | null;
}

interface PlanningCalendarClientProps {
  orgId: string;
  members: Member[];
  currentUserId: string;
  canAssign: boolean;
  /** Can edit a task from the calendar (planning.tasks.update or planning.boards.update). */
  canUpdateTasks: boolean;
  /** Can archive a task from the calendar. */
  canArchiveTasks: boolean;
  /** Can move a board task between its columns. */
  canMoveTasks: boolean;
  canCreateTasks: boolean;
  /** Branches a new task can belong to (the full task form's scope field). */
  branches: { id: string; name: string }[];
  activeBranchId: string | null;
  priorityConfigs: Record<string, PlanningPriorityBadgeConfig> | null;
  initialVisibleSources: Record<string, boolean>;
  /** The view and date to open on (from the address or the cookie). */
  initialView: PlanningCalendarView;
  initialDate: string;
  /** What this browser remembered about the calendar (cookie). */
  initialPrefs: CalendarUiPrefs;
  /** The zone the server read the first days in (the browser's, when the cookie knows it). */
  initialTimeZone: string;
  /** The view came from the address or was chosen before; otherwise a phone opens the agenda. */
  initialViewChosen: boolean;
  /** planning.team.read: the team view (people × days) is offered. */
  canSeeTeam?: boolean;
  /** planning.absences.manage: adds, changes and approves anyone's absences. */
  canManageAbsences?: boolean;
  /** The organization's working days and hours. */
  workingHours?: PlanningWorkingHours;
}

const CATEGORY_DOT_MAP: Record<string, string> = {
  meeting: "bg-indigo-500",
  workshop: "bg-emerald-500",
  reminder: "bg-amber-500",
  warehouse: "bg-rose-500",
  task: "bg-cyan-500",
  personal: "bg-fuchsia-500",
};

function parseSourceId(id: string): { sourceType: CalendarItemSourceType; sourceId: string } {
  const separatorIndex = id.indexOf(":");
  return {
    sourceType: id.slice(0, separatorIndex) as CalendarItemSourceType,
    sourceId: id.slice(separatorIndex + 1),
  };
}

function boardIdFromCalendarSource(calendarSourceId?: string): string | undefined {
  return calendarSourceId?.startsWith(KANBAN_CALENDAR_KEY_PREFIX)
    ? calendarSourceId.slice(KANBAN_CALENDAR_KEY_PREFIX.length)
    : undefined;
}

/** Item types whose dates can change from the calendar. */
type MovableSourceType = Exclude<CalendarItemSourceType, "purchase_order" | "inventory_count">;

/** Select value for "no resource" (Radix Select needs a non-empty value). */
const NO_RESOURCE = "__none__";

const READ_ONLY_SOURCE_TYPES = new Set(["purchase_order", "inventory_count"]);
const WAREHOUSE_STATUSES = new Set([
  "draft",
  "ordered",
  "partially_received",
  "counting",
  "submitted",
  "approved",
]);

function auditStepPathname(status: string) {
  if (status === "approved") return "/dashboard/warehouse/audits/[id]/report" as const;
  if (status === "submitted") return "/dashboard/warehouse/audits/[id]/review" as const;
  return "/dashboard/warehouse/audits/[id]/count" as const;
}

function dtoToCalendarEvent(dto: CalendarEventDTO): CalendarEvent {
  // Today in the viewer's own zone (toISOString would give the UTC day).
  const todayDateOnly = dateToDateOnly(new Date());
  const start = dto.startAt
    ? new Date(dto.startAt)
    : dateOnlyToLocalDate(dto.startDate ?? dto.dueDate ?? todayDateOnly);
  const end = dto.endAt
    ? new Date(dto.endAt)
    : dateOnlyToLocalDate(dto.endDate ?? dto.startDate ?? dto.dueDate ?? todayDateOnly);
  return {
    id: dto.id,
    // A repeating task (and each of its later occurrences) shows the repeat mark.
    title: dto.metadata?.recurring ? `↻ ${dto.title}` : dto.title,
    start,
    end,
    allDay: dto.allDay ?? true,
    color: dto.color,
    category: dto.category,
    calendarSourceId: dto.calendarSourceId,
    sourceModule: dto.sourceModule,
    sourceType: dto.sourceType,
    sourceId: dto.sourceId,
    dueDate: dto.dueDate,
    displayMode: dto.displayMode ?? (dto.startAt || dto.startDate ? "scheduled" : "deadline"),
    metadata: dto.metadata,
    isCompleted: dto.metadata?.status === "completed",
    // Warehouse dates change in the warehouse module, not by dragging here.
    isDraggable: !READ_ONLY_SOURCE_TYPES.has(dto.sourceType ?? ""),
    isResizable: false,
  };
}

function dtoToUnscheduledTask(dto: UnscheduledItemDTO): UnscheduledTask {
  return {
    id: dto.id,
    title: dto.title,
    category: dto.category,
    calendarSourceId: dto.calendarSourceId,
    estimatedDurationMinutes: 60,
  };
}

const STATUS_LABEL_KEYS: Record<string, string> = {
  open: "open",
  in_progress: "inProgress",
  completed: "completed",
  cancelled: "cancelled",
};

function capitalize(value: string): string {
  return value.length ? value[0].toUpperCase() + value.slice(1) : value;
}

/** A save refused because the booked resource is taken at that time. */
class ResourceConflictError extends Error {
  constructor(readonly conflicts: ResourceConflict[]) {
    super(RESOURCE_CONFLICT_ERROR);
  }
}

function actionError(
  result: { success: false; error: string } | { success: true; data: unknown }
): Error {
  const failure = result as { success: false; error: string; conflicts?: ResourceConflict[] };
  return failure.error === RESOURCE_CONFLICT_ERROR && failure.conflicts
    ? new ResourceConflictError(failure.conflicts)
    : new Error(failure.error);
}

/** Puts the booked resource's name on an event (shown in its details, found by search). */
function withResourceName(event: CalendarEventDTO, names: Map<string, string>): CalendarEventDTO {
  const resourceId = event.metadata?.resourceId;
  if (typeof resourceId !== "string") return event;
  const resourceName = names.get(resourceId);
  return resourceName ? { ...event, metadata: { ...event.metadata, resourceName } } : event;
}

function actionErrorMessage(
  result: { success: false; error: string } | { success: true; data: unknown }
): string {
  return (result as { success: false; error: string }).error;
}

function toDateInputValue(date: Date) {
  return format(date, "yyyy-MM-dd");
}

function toDateTimeLocalValue(date: Date) {
  return format(date, "yyyy-MM-dd'T'HH:mm");
}

function browserTimeZone() {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
}

interface NativeEventDraft {
  id?: string;
  calendarId: string;
  title: string;
  description: string;
  allDay: boolean;
  start: Date;
  end: Date;
  resourceId: string | null;
  /** The people taking part. */
  attendeeIds: string[];
  /** Set after the person agreed to book a resource that is taken. */
  allowConflict?: boolean;
}

function nativeEventScheduleFromDraft(draft: NativeEventDraft, timezone: string) {
  return draft.allDay
    ? {
        allDay: true as const,
        startDate: toDateInputValue(draft.start),
        endDate: toDateInputValue(draft.end),
        timezone,
      }
    : {
        allDay: false as const,
        startAt: draft.start.toISOString(),
        endAt: draft.end.toISOString(),
        timezone,
      };
}

function nativeDraftToCalendarEventDTO(
  draft: NativeEventDraft,
  eventId: string,
  source: CalendarSource,
  timezone: string,
  optimistic = false
): CalendarEventDTO {
  const schedule = nativeEventScheduleFromDraft(draft, timezone);
  return {
    id: `native_event:${eventId}`,
    title: draft.title.trim(),
    dueDate: schedule.allDay ? schedule.startDate : undefined,
    startDate: schedule.allDay ? schedule.startDate : undefined,
    endDate: schedule.allDay ? schedule.endDate : undefined,
    startAt: schedule.allDay ? undefined : schedule.startAt,
    endAt: schedule.allDay ? undefined : schedule.endAt,
    allDay: schedule.allDay,
    displayMode: "scheduled",
    color: source.color,
    category: source.category,
    calendarSourceId: source.id,
    sourceModule: "calendar",
    sourceType: "native_event",
    sourceId: eventId,
    metadata: {
      calendarId: draft.calendarId,
      resourceId: draft.resourceId,
      attendeeIds: draft.attendeeIds,
      description: draft.description || null,
      timezone,
      optimistic,
    },
  };
}

function calendarEventDTOIntersectsRange(
  event: CalendarEventDTO,
  range: { rangeStart: string; rangeEnd: string }
) {
  const startDate = event.startAt
    ? dateToDateOnly(new Date(event.startAt))
    : (event.startDate ?? event.dueDate);
  const endDate = event.endAt
    ? dateToDateOnly(new Date(event.endAt))
    : (event.endDate ?? event.startDate ?? event.dueDate);

  if (!startDate || !endDate) return false;
  return startDate <= range.rangeEnd && endDate >= range.rangeStart;
}

export function PlanningCalendarClient({
  orgId,
  members,
  currentUserId,
  canAssign,
  canUpdateTasks,
  canArchiveTasks,
  canMoveTasks,
  canCreateTasks,
  branches,
  activeBranchId,
  priorityConfigs,
  initialVisibleSources,
  initialView,
  initialDate,
  initialPrefs,
  initialTimeZone,
  initialViewChosen,
  canSeeTeam = false,
  canManageAbsences = false,
  workingHours = DEFAULT_WORKING_HOURS,
}: PlanningCalendarClientProps) {
  const locale = useLocale() as "en" | "pl";
  const t = useTranslations("modules.planning");
  const tTasks = useTranslations("modules.planning.tasks");
  const labels = LABELS_MAP[locale];
  const queryClient = useQueryClient();

  const setFlushContent = useUiStoreV2((state) => state.setFlushContent);
  useEffect(() => {
    setFlushContent(true);
    return () => setFlushContent(false);
  }, [setFlushContent]);

  const [refreshKey] = useState(0);
  const [visibleSources, setVisibleSources] =
    useState<Record<string, boolean>>(initialVisibleSources);
  const startView: PlanningCalendarView =
    initialView === "team" && !canSeeTeam ? "week" : initialView;
  const [navigation, setNavigation] = useState<{ view: PlanningCalendarView; date: string }>({
    view: startView,
    date: initialDate,
  });
  const visibleRange = useMemo<CalendarRange>(
    () => rangeForView(navigation.view, navigation.date),
    [navigation]
  );
  const tHolidays = useTranslations("modules.planning.calendar.holidays");
  // Public holidays in the shown days: computed here, no request.
  const holidayEvents = useMemo<BackgroundEvent[]>(
    () =>
      publicHolidaysBetween(visibleRange.rangeStart, visibleRange.rangeEnd).map((holiday) => {
        const start = dateOnlyToLocalDate(holiday.date);
        return {
          id: `holiday-${holiday.date}`,
          title: tHolidays(holiday.key),
          start,
          end: addDays(start, 1),
          color: "#f43f5e",
          type: "holiday",
        };
      }),
    [visibleRange, tHolidays]
  );
  const [knownSources, setKnownSources] = useState<CalendarSource[]>([]);
  const [unscheduledLimit, setUnscheduledLimit] = useState(DEFAULT_UNSCHEDULED_LIMIT);
  const [unscheduledSearch, setUnscheduledSearch] = useState("");
  const [selectedEvent, setSelectedEvent] = useState<CalendarEvent | null>(null);
  /** A task (from the task list or a board) open in the task editor. */
  const [editorTaskId, setEditorTaskId] = useState<string | null>(null);
  /** Whether the open task editor saved anything (the calendar refreshes on close only then). */
  const editorChangedRef = useRef(false);
  const [nativeEventDraft, setNativeEventDraft] = useState<NativeEventDraft | null>(null);
  const [quickTaskDraft, setQuickTaskDraft] = useState<QuickTaskDraft | null>(null);
  /** The full task form, opened from the quick window with what was typed there. */
  const [fullTaskPrefill, setFullTaskPrefill] = useState<QuickTaskPrefill | null>(null);
  /** A later occurrence dropped on another day, waiting for "only this" or "this and following". */
  const [occurrenceMove, setOccurrenceMove] = useState<{
    event: CalendarEvent;
    newDay: string;
  } | null>(null);
  const [occurrenceScope, setOccurrenceScope] = useState<"this" | "following">("this");
  // Starts with the server's zone so the first render matches the server's
  // (and uses its data); switches to the browser's zone right after, if different.
  const [schedulerTimezone, setSchedulerTimezone] = useState(initialTimeZone);
  useEffect(() => {
    setSchedulerTimezone(browserTimeZone());
  }, []);
  const prefsRef = useRef<CalendarUiPrefs>(initialPrefs);
  // A phone opens on the agenda (list) unless a view was asked for or chosen before.
  // The scheduler renders in the browser only, so this does not affect hydration.
  const [schedulerInitialView] = useState<PlanningCalendarView>(() =>
    !initialViewChosen &&
    typeof window !== "undefined" &&
    window.matchMedia("(max-width: 639px)").matches
      ? "list"
      : startView
  );
  const [filters, setFilters] = useState<CalendarFilters>({
    mineOnly: initialPrefs.mineOnly,
    assignee: null,
    priorities: [],
    hideCompleted: initialPrefs.hideCompleted,
  });

  const debouncedUnscheduledSearch = useDebounce(unscheduledSearch.trim(), 350);
  const [calendarSearch, setCalendarSearch] = useState("");
  const deferredCalendarSearch = useDeferredValue(calendarSearch);

  useEffect(() => {
    setUnscheduledLimit(DEFAULT_UNSCHEDULED_LIMIT);
  }, [debouncedUnscheduledSearch]);

  const savePrefs = useCallback((patch: Partial<CalendarUiPrefs>) => {
    const next = { ...prefsRef.current, ...patch };
    const current = prefsRef.current;
    if (
      next.view === current.view &&
      next.timeZone === current.timeZone &&
      next.showWeekends === current.showWeekends &&
      next.showWeekNumbers === current.showWeekNumbers &&
      next.showTaskPool === current.showTaskPool &&
      next.mineOnly === current.mineOnly &&
      next.hideCompleted === current.hideCompleted
    ) {
      return;
    }
    prefsRef.current = next;
    writeCalendarUiPrefs(next);
  }, []);

  // The server asks for the days in the zone this browser draws them in.
  useEffect(() => {
    savePrefs({ timeZone: schedulerTimezone });
  }, [savePrefs, schedulerTimezone]);

  // The view and date stay in the address (a reload or a shared link opens the
  // same days) and the view in the cookie (the next visit opens on it).
  useEffect(() => {
    savePrefs({ view: navigation.view });
    const url = new URL(window.location.href);
    if (
      url.searchParams.get(CALENDAR_VIEW_PARAM) === navigation.view &&
      url.searchParams.get(CALENDAR_DATE_PARAM) === navigation.date
    ) {
      return;
    }
    url.searchParams.set(CALENDAR_VIEW_PARAM, navigation.view);
    url.searchParams.set(CALENDAR_DATE_PARAM, navigation.date);
    window.history.replaceState(window.history.state, "", url);
  }, [navigation, savePrefs]);

  const fetchCalendar = useCallback(async (input: ReturnType<typeof eventsQueryInput>) => {
    const result = await planningRead("calendar", input);
    if (!result.success) throw new Error(actionErrorMessage(result));
    return result.data;
  }, []);

  const eventsQuery = useQuery({
    queryKey: planningCalendarKeys.range(visibleRange, schedulerTimezone),
    queryFn: () => fetchCalendar(eventsQueryInput(visibleRange, schedulerTimezone)),
    placeholderData: keepPreviousData,
    staleTime: 30_000,
    refetchOnWindowFocus: true,
  });

  // Absences: read only while the team view is open.
  const absencesQuery = useQuery({
    queryKey: planningCalendarKeys.absences(visibleRange),
    queryFn: async () => {
      const result = await planningRead("absences", visibleRange);
      if (!result.success) throw new Error("error" in result ? result.error : "Unexpected error");
      return result.data;
    },
    enabled: canSeeTeam && navigation.view === "team",
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  });
  const [absenceDraft, setAbsenceDraft] = useState<AbsenceDraft | null>(null);
  const [draftConflicts, setDraftConflicts] = useState<ResourceConflict[] | null>(null);
  /** A change to the event drops the conflict list: saving checks again. */
  const updateNativeEventDraft = useCallback(
    (update: (draft: NativeEventDraft | null) => NativeEventDraft | null) => {
      setDraftConflicts(null);
      setNativeEventDraft(update);
    },
    []
  );

  // Resources to book on events (ramps, forklifts, rooms); they rarely change.
  const resourcesQuery = useQuery({
    queryKey: planningCalendarKeys.resources(),
    queryFn: async () => {
      const result = await planningRead("resources");
      if (!result.success) throw new Error("error" in result ? result.error : "Unexpected error");
      return result.data;
    },
    staleTime: 5 * 60_000,
  });
  const resources = useMemo(() => resourcesQuery.data ?? [], [resourcesQuery.data]);
  const resourceNames = useMemo(
    () => new Map(resources.map((resource) => [resource.id, resource.name])),
    [resources]
  );

  /** Readable text of a failed save; a taken resource lists what holds it. */
  const errorText = useCallback(
    (error: Error) => {
      if (!(error instanceof ResourceConflictError)) return error.message;
      const items = error.conflicts
        .slice(0, 3)
        .map((conflict) =>
          [
            conflict.title ?? t("calendar.resources.busy"),
            formatConflictTime(conflict, LOCALE_MAP[locale]),
          ].join(" ")
        )
        .join(", ");
      return t("calendar.resources.conflictToast", { items });
    },
    [locale, t]
  );
  const [feedOpen, setFeedOpen] = useState(false);
  const refreshAbsences = useCallback(
    () =>
      queryClient.invalidateQueries({
        queryKey: [...planningCalendarKeys.all, "absences"],
      }),
    [queryClient]
  );
  const absenceMutation = useMutation({
    mutationFn: async (
      change:
        | { type: "save"; input: SaveAbsenceInput }
        | { type: "approve"; id: string }
        | { type: "delete"; id: string }
    ) => {
      const result =
        change.type === "save"
          ? await saveAbsenceAction(change.input)
          : change.type === "approve"
            ? await approveAbsenceAction({ id: change.id })
            : await deleteAbsenceAction({ id: change.id });
      if (!result.success) throw new Error("error" in result ? result.error : "Unexpected error");
      return change.type;
    },
    onSuccess: (type) => {
      setAbsenceDraft(null);
      toast.success(t(`calendar.absences.${type}Done`));
    },
    onError: () => {
      toast.error(t("calendar.absences.saveFailed"));
    },
    onSettled: () => {
      void refreshAbsences();
    },
  });

  // Items without a date do not depend on the visible days: moving between
  // weeks or months does not read them again.
  const poolQuery = useQuery({
    queryKey: planningCalendarKeys.poolPage(unscheduledLimit, debouncedUnscheduledSearch),
    queryFn: () => fetchCalendar(poolQueryInput(unscheduledLimit, debouncedUnscheduledSearch)),
    placeholderData: keepPreviousData,
    staleTime: 30_000,
    refetchOnWindowFocus: true,
  });

  // The days one step back and forward are read ahead, so the arrows show them at once.
  useEffect(() => {
    if (!eventsQuery.isSuccess || navigation.view === "list") return;
    for (const step of [-1, 1] as const) {
      const range = rangeForView(
        navigation.view,
        stepCalendarDate(navigation.view, navigation.date, step)
      );
      void queryClient.prefetchQuery({
        queryKey: planningCalendarKeys.range(range, schedulerTimezone),
        queryFn: () => fetchCalendar(eventsQueryInput(range, schedulerTimezone)),
        staleTime: 30_000,
      });
    }
  }, [eventsQuery.isSuccess, fetchCalendar, navigation, queryClient, schedulerTimezone]);

  usePlanningCalendarRealtime(orgId, currentUserId);

  const calendarData = eventsQuery.data ?? null;

  const calendarError = eventsQuery.error ?? poolQuery.error;
  useEffect(() => {
    if (calendarError) {
      toast.error(calendarError.message);
    }
  }, [calendarError]);

  useEffect(() => {
    if (calendarData?.sources) {
      setKnownSources((current) => {
        if (
          current.length === calendarData.sources.length &&
          current.every((source, index) => {
            const next = calendarData.sources[index];
            return (
              next &&
              source.id === next.id &&
              source.visible === next.visible &&
              source.color === next.color &&
              source.defaultColor === next.defaultColor
            );
          })
        ) {
          return current;
        }
        return calendarData.sources;
      });
      setVisibleSources((current) => {
        let next: Record<string, boolean> | null = null;
        for (const source of calendarData.sources) {
          if (current[source.id] === undefined) {
            next ??= { ...current };
            next[source.id] = source.visible;
          }
        }
        return next ?? current;
      });
    }
  }, [calendarData?.sources]);

  const updateDueDateMutation = useMutation({
    mutationFn: async (input: {
      eventId: string;
      sourceType: MovableSourceType;
      sourceId: string;
      boardId?: string;
      dueDate: string | null;
      dueAt?: string;
    }) => {
      const result = await updateCalendarItemDueDateAction({
        sourceType: input.sourceType,
        sourceId: input.sourceId,
        boardId: input.boardId,
        dueDate: input.dueDate,
        dueAt: input.dueAt,
      });
      if (!result.success) throw new Error(actionErrorMessage(result));
    },
    onMutate: async (input) => {
      await queryClient.cancelQueries(calendarDataQueries);
      const snapshots = queryClient.getQueriesData<PlanningCalendarData>(calendarDataQueries);
      const sourceEvent = snapshots
        .flatMap(([, data]) => data?.events ?? [])
        .find((event) => event.id === input.eventId);
      const sourceUnscheduled = snapshots
        .flatMap(([, data]) => data?.unscheduled ?? [])
        .find((item) => item.id === input.eventId);
      const sourceCalendar = snapshots
        .flatMap(([, data]) => data?.sources ?? [])
        .find((source) => source.id === sourceUnscheduled?.calendarSourceId);
      const updatedEvent =
        sourceEvent && input.dueDate
          ? {
              ...sourceEvent,
              dueDate: input.dueDate,
              startDate:
                sourceEvent.displayMode === "scheduled" ? sourceEvent.startDate : undefined,
              endDate: sourceEvent.displayMode === "scheduled" ? sourceEvent.endDate : undefined,
              ...(input.dueAt && sourceEvent.startAt && sourceEvent.endAt
                ? {
                    startAt: input.dueAt,
                    endAt: new Date(
                      new Date(input.dueAt).getTime() +
                        (new Date(sourceEvent.endAt).getTime() -
                          new Date(sourceEvent.startAt).getTime())
                    ).toISOString(),
                  }
                : {}),
            }
          : sourceUnscheduled && input.dueDate
            ? {
                id: input.eventId,
                title: sourceUnscheduled.title,
                dueDate: input.dueDate,
                allDay: true,
                displayMode: "deadline" as const,
                color: sourceCalendar?.color,
                category: sourceUnscheduled.category,
                calendarSourceId: sourceUnscheduled.calendarSourceId,
                sourceModule: sourceUnscheduled.sourceModule,
                sourceType: sourceUnscheduled.sourceType,
                sourceId: sourceUnscheduled.sourceId,
                metadata: sourceUnscheduled.metadata,
              }
            : null;

      for (const [queryKey, data] of snapshots) {
        if (!data) continue;
        if (isPoolQueryKey(queryKey)) {
          if (input.dueDate !== null) {
            queryClient.setQueryData<PlanningCalendarData>(queryKey, {
              ...data,
              unscheduled: data.unscheduled.filter((item) => item.id !== input.eventId),
            });
          }
          continue;
        }
        const range = rangeFromQueryKey(queryKey);
        const shouldKeepEvent =
          updatedEvent && range
            ? calendarEventDTOIntersectsRange(updatedEvent, range)
            : Boolean(updatedEvent);

        queryClient.setQueryData<PlanningCalendarData>(queryKey, {
          ...data,
          events:
            shouldKeepEvent && updatedEvent
              ? [...data.events.filter((event) => event.id !== input.eventId), updatedEvent]
              : data.events.filter((event) => event.id !== input.eventId),
        });
      }

      return { snapshots };
    },
    onError: (error, _input, context) => {
      for (const [queryKey, data] of context?.snapshots ?? []) {
        queryClient.setQueryData(queryKey, data);
      }
      toast.error(error.message);
      void queryClient.invalidateQueries({ queryKey: planningCalendarKeys.all });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: planningCalendarKeys.all });
    },
  });

  const updateScheduleMutation = useMutation({
    mutationFn: async (input: {
      eventId: string;
      sourceType: "planning_task" | "kanban_card" | "native_event";
      sourceId: string;
      boardId?: string;
      calendarId?: string;
      schedule:
        | { allDay: true; startDate: string; endDate: string; timezone: string }
        | { allDay: false; startAt: string; endAt: string; timezone: string };
    }) => {
      const result = await updateCalendarItemScheduleAction({
        sourceType: input.sourceType,
        sourceId: input.sourceId,
        boardId: input.boardId,
        calendarId: input.calendarId,
        schedule: input.schedule,
      });
      if (!result.success) throw actionError(result);
    },
    onMutate: async (input) => {
      await queryClient.cancelQueries(calendarDataQueries);
      const snapshots = queryClient.getQueriesData<PlanningCalendarData>(calendarDataQueries);
      const sourceEvent = snapshots
        .flatMap(([, data]) => data?.events ?? [])
        .find((event) => event.id === input.eventId);
      const updatedEvent =
        sourceEvent &&
        (input.schedule.allDay === true
          ? {
              ...sourceEvent,
              dueDate:
                sourceEvent.displayMode === "deadline"
                  ? input.schedule.startDate
                  : sourceEvent.dueDate,
              startDate: input.schedule.startDate,
              endDate: input.schedule.endDate,
              startAt: undefined,
              endAt: undefined,
              allDay: true,
              displayMode: "scheduled" as const,
            }
          : {
              ...sourceEvent,
              startDate: undefined,
              endDate: undefined,
              startAt: input.schedule.startAt,
              endAt: input.schedule.endAt,
              allDay: false,
              displayMode: "scheduled" as const,
            });

      for (const [queryKey, data] of snapshots) {
        if (!data || isPoolQueryKey(queryKey)) continue;
        const range = rangeFromQueryKey(queryKey);
        const shouldKeepEvent =
          updatedEvent && range
            ? calendarEventDTOIntersectsRange(updatedEvent, range)
            : Boolean(updatedEvent);

        queryClient.setQueryData<PlanningCalendarData>(queryKey, {
          ...data,
          events:
            shouldKeepEvent && updatedEvent
              ? [...data.events.filter((event) => event.id !== input.eventId), updatedEvent]
              : data.events.filter((event) => event.id !== input.eventId),
        });
      }

      return { snapshots };
    },
    onError: (error, _input, context) => {
      for (const [queryKey, data] of context?.snapshots ?? []) {
        queryClient.setQueryData(queryKey, data);
      }
      toast.error(errorText(error));
      void queryClient.invalidateQueries({ queryKey: planningCalendarKeys.events() });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: planningCalendarKeys.events() });
    },
  });

  const nativeEventMutation = useMutation({
    mutationFn: async (draft: NativeEventDraft) => {
      const schedule = nativeEventScheduleFromDraft(draft, schedulerTimezone);

      const result = draft.id
        ? await updateNativeCalendarEventAction({
            id: draft.id,
            calendarId: draft.calendarId,
            title: draft.title,
            description: draft.description || null,
            schedule,
            resourceId: draft.resourceId,
            allowConflict: draft.allowConflict,
            attendeeIds: draft.attendeeIds,
          })
        : await createNativeCalendarEventAction({
            calendarId: draft.calendarId,
            title: draft.title,
            description: draft.description || null,
            schedule,
            resourceId: draft.resourceId,
            allowConflict: draft.allowConflict,
            attendeeIds: draft.attendeeIds,
          });

      if (!result.success) throw actionError(result);
      return result.data;
    },
    onMutate: async (draft) => {
      await queryClient.cancelQueries(calendarDataQueries);
      const snapshots = queryClient.getQueriesData<PlanningCalendarData>(calendarDataQueries);
      const source = calendarSources.find(
        (calendarSource) =>
          calendarSource.sourceType === "native_calendar" &&
          calendarSource.sourceId === draft.calendarId
      );

      if (!source) return { snapshots, draft, optimisticEventId: draft.id, optimisticEvent: null };

      const optimisticEventId = draft.id ?? `optimistic-${crypto.randomUUID()}`;
      const optimisticEvent = nativeDraftToCalendarEventDTO(
        draft,
        optimisticEventId,
        source,
        schedulerTimezone,
        true
      );
      const previousEventId = draft.id ? `native_event:${draft.id}` : optimisticEvent.id;

      for (const [queryKey, data] of snapshots) {
        if (!data || isPoolQueryKey(queryKey)) continue;
        const range = rangeFromQueryKey(queryKey);
        const shouldKeepEvent = range
          ? calendarEventDTOIntersectsRange(optimisticEvent, range)
          : true;

        queryClient.setQueryData<PlanningCalendarData>(queryKey, {
          ...data,
          events: shouldKeepEvent
            ? [
                ...data.events.filter(
                  (event) => event.id !== previousEventId && event.id !== optimisticEvent.id
                ),
                optimisticEvent,
              ]
            : data.events.filter(
                (event) => event.id !== previousEventId && event.id !== optimisticEvent.id
              ),
        });
      }

      setNativeEventDraft(null);
      setSelectedEvent(null);

      return { snapshots, draft, optimisticEventId, optimisticEvent };
    },
    onSuccess: (data, _draft, context) => {
      if (context?.optimisticEvent && context.optimisticEventId) {
        const realEvent = {
          ...context.optimisticEvent,
          id: `native_event:${data.id}`,
          sourceId: data.id,
          metadata: {
            ...context.optimisticEvent.metadata,
            optimistic: false,
          },
        };

        queryClient.setQueriesData<PlanningCalendarData>(calendarDataQueries, (current) => {
          if (!current) return current;
          return {
            ...current,
            events: current.events.map((event) =>
              event.id === context.optimisticEvent?.id ? realEvent : event
            ),
          };
        });
      }
      void queryClient.invalidateQueries({ queryKey: planningCalendarKeys.events() });
    },
    onError: (error, _draft, context) => {
      for (const [queryKey, data] of context?.snapshots ?? []) {
        queryClient.setQueryData(queryKey, data);
      }
      if (context?.draft) setNativeEventDraft(context.draft);
      if (error instanceof ResourceConflictError) {
        // The dialog stays open and lists the bookings; saving again books anyway.
        setDraftConflicts(error.conflicts);
        return;
      }
      toast.error(error.message);
    },
  });

  const deleteNativeEventMutation = useMutation({
    mutationFn: async (input: { id: string; calendarId: string }) => {
      const result = await deleteNativeCalendarEventAction(input);
      if (!result.success) throw new Error(actionErrorMessage(result));
    },
    onMutate: async (input) => {
      await queryClient.cancelQueries(calendarDataQueries);
      const snapshots = queryClient.getQueriesData<PlanningCalendarData>(calendarDataQueries);
      const eventId = `native_event:${input.id}`;

      queryClient.setQueriesData<PlanningCalendarData>(calendarDataQueries, (current) => {
        if (!current) return current;
        return {
          ...current,
          events: current.events.filter((event) => event.id !== eventId),
        };
      });

      setNativeEventDraft(null);
      setSelectedEvent(null);

      return { snapshots };
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: planningCalendarKeys.events() });
    },
    onError: (error, _input, context) => {
      for (const [queryKey, data] of context?.snapshots ?? []) {
        queryClient.setQueryData(queryKey, data);
      }
      toast.error(error.message);
    },
  });

  const calendarSources = useMemo<CalendarSource[]>(() => {
    if (!calendarData) return [];
    return calendarData.sources.map((source) => {
      if (source.id === PLANNING_TASKS_SOURCE_ID) return { ...source, label: labels.catTask };
      if (source.id === HELPDESK_TICKETS_SOURCE_ID)
        return { ...source, label: labels.ticketsSource };
      if (source.id === PURCHASE_DELIVERIES_SOURCE_ID)
        return { ...source, label: labels.deliveriesSource };
      if (source.id === INVENTORY_COUNTS_SOURCE_ID)
        return { ...source, label: labels.countsSource };
      if (source.id === INVITATIONS_SOURCE_ID)
        return { ...source, label: labels.invitationsSource };
      return source;
    });
  }, [calendarData, labels]);

  const nativeCalendarSources = useMemo(
    () =>
      calendarSources.filter(
        (source) => source.sourceType === "native_calendar" && source.sourceId
      ),
    [calendarSources]
  );

  const initialEvents = useMemo<CalendarEvent[]>(
    () =>
      calendarData?.events
        .map((event) => withResourceName(event, resourceNames))
        .filter(
          (event) =>
            matchesCalendarFilters(event, filters, currentUserId) &&
            matchesCalendarSearch(event, deferredCalendarSearch)
        )
        .map(dtoToCalendarEvent) ?? [],
    [calendarData, filters, currentUserId, deferredCalendarSearch, resourceNames]
  );

  const poolData = poolQuery.data ?? null;
  const initialUnscheduledTasks = useMemo<UnscheduledTask[]>(
    () =>
      poolData?.unscheduled
        .filter((item) => matchesCalendarFilters(item, filters, currentUserId))
        .map(dtoToUnscheduledTask) ?? [],
    [poolData, filters, currentUserId]
  );

  const initialSettings = useMemo<Partial<SchedulerSettings>>(
    // Days, hours and labels all in the browser's zone: the grid is drawn with
    // local dates, so labels must not use another zone.
    () => ({
      visibleCalendarSources: visibleSources,
      locale,
      timezone: "Local" as const,
      showWeekends: initialPrefs.showWeekends,
      showWeekNumbers: initialPrefs.showWeekNumbers,
      showTaskPool: initialPrefs.showTaskPool,
    }),
    // Only used as the initializer for the (re)mounted scheduler instance.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [refreshKey, locale]
  );

  const handleSettingsChange = useCallback(
    (settings: SchedulerSettings) => {
      setVisibleSources(settings.visibleCalendarSources ?? {});
      savePrefs({
        showWeekends: settings.showWeekends,
        showWeekNumbers: settings.showWeekNumbers,
        showTaskPool: settings.showTaskPool,
      });
    },
    [savePrefs]
  );

  const handleCalendarSourceSettingsChange = useCallback(
    (sourceId: string, settings: { color?: string | null; visible?: boolean | null }) => {
      if (settings.visible !== undefined && settings.visible !== null) {
        setVisibleSources((current) => ({ ...current, [sourceId]: settings.visible as boolean }));
      }

      if (settings.color !== undefined) {
        const defaultColor =
          knownSources.find((source) => source.id === sourceId)?.defaultColor ?? "#6366f1";
        const nextColor = settings.color ?? defaultColor;
        queryClient.setQueriesData<PlanningCalendarData>(calendarDataQueries, (current) => {
          if (!current) return current;
          return {
            ...current,
            sources: current.sources.map((source) =>
              source.id === sourceId
                ? { ...source, color: settings.color ?? source.defaultColor }
                : source
            ),
            events: current.events.map((event) =>
              event.calendarSourceId === sourceId ? { ...event, color: nextColor } : event
            ),
          };
        });
      }

      const action =
        settings.color === null
          ? resetCalendarSourceColorAction({ calendarKey: sourceId })
          : updateCalendarSourceSettingsAction({ calendarKey: sourceId, ...settings });

      void action.then((result) => {
        if (!result.success) {
          toast.error("error" in result ? result.error : "Unexpected error");
          void queryClient.invalidateQueries({ queryKey: planningCalendarKeys.all });
        }
      });
    },
    [knownSources, queryClient]
  );

  const handleCreateCalendar = useCallback(
    (name: string) => {
      void createNativeCalendarAction({ name }).then((result) => {
        if (!result.success) {
          toast.error("error" in result ? result.error : "Unexpected error");
          return;
        }
        void queryClient.invalidateQueries({ queryKey: planningCalendarKeys.all });
      });
    },
    [queryClient]
  );

  const refreshCalendar = useCallback(
    () => void queryClient.invalidateQueries({ queryKey: planningCalendarKeys.all }),
    [queryClient]
  );

  const handleSelectRealEvent = useCallback((event: CalendarEvent) => {
    if (
      event.sourceType === "native_event" &&
      event.sourceId &&
      typeof event.metadata?.calendarId === "string"
    ) {
      setNativeEventDraft({
        id: event.sourceId,
        calendarId: event.metadata.calendarId,
        title: event.title,
        description:
          typeof event.metadata.description === "string" ? event.metadata.description : "",
        allDay: event.allDay ?? true,
        start: event.start,
        end: event.end,
        resourceId:
          typeof event.metadata.resourceId === "string" ? event.metadata.resourceId : null,
        attendeeIds: Array.isArray(event.metadata.attendeeIds)
          ? event.metadata.attendeeIds.filter((id): id is string => typeof id === "string")
          : [],
      });
      setDraftConflicts(null);
      return;
    }

    // Tasks open a short preview first (quick actions); "Open" goes to the
    // same editor as on the boards and the task list.
    setSelectedEvent(event);
  }, []);

  const openNativeEventDraft = useCallback(
    (date: Date, endDate?: Date, allDay = true) => {
      const calendar = nativeCalendarSources[0];
      if (!calendar?.sourceId) {
        toast.info(t("calendar.createCalendarFirst"));
        return;
      }

      setNativeEventDraft({
        calendarId: calendar.sourceId,
        title: "",
        description: "",
        allDay,
        start: date,
        end: endDate ?? (allDay ? date : new Date(date.getTime() + 60 * 60 * 1000)),
        resourceId: null,
        attendeeIds: [],
      });
      setDraftConflicts(null);
    },
    [nativeCalendarSources, t]
  );

  // A click on a day or a time slot creates a task (where allowed); the dialog
  // can switch to a calendar event.
  const handleCreateAt = useCallback(
    (date: Date, endDate?: Date, allDay = true) => {
      if (canCreateTasks) {
        setQuickTaskDraft({ start: date, allDay });
        return;
      }
      openNativeEventDraft(date, endDate, allDay);
    },
    [canCreateTasks, openNativeEventDraft]
  );

  /**
   * Puts a task event into every cached range it falls in (replacing `replaceId`
   * if given), so a new task shows at once instead of after the next load.
   */
  const putTaskEvent = useCallback(
    (event: CalendarEventDTO, replaceId?: string) => {
      for (const [queryKey, data] of queryClient.getQueriesData<PlanningCalendarData>(
        calendarDataQueries
      )) {
        if (!data || isPoolQueryKey(queryKey)) continue;
        const range = rangeFromQueryKey(queryKey);
        const others = data.events.filter(
          (current) => current.id !== event.id && current.id !== replaceId
        );
        const keep = range ? calendarEventDTOIntersectsRange(event, range) : true;
        queryClient.setQueryData<PlanningCalendarData>(queryKey, {
          ...data,
          events: keep ? [...others, event] : others,
        });
      }
    },
    [queryClient]
  );

  const tasksSource = useMemo(
    () => calendarSources.find((source) => source.id === PLANNING_TASKS_SOURCE_ID) ?? null,
    [calendarSources]
  );

  const createTaskMutation = useMutation({
    mutationFn: async (task: CreateTaskInput) => {
      const result = await createTaskAction(task);
      if (!result.success) throw new Error(actionErrorMessage(result));
      return result.data;
    },
    onMutate: async (input) => {
      await queryClient.cancelQueries(calendarDataQueries);
      const snapshots = queryClient.getQueriesData<PlanningCalendarData>(calendarDataQueries);
      const optimisticId = `optimistic-${crypto.randomUUID()}`;
      const event = tasksSource
        ? newTaskCalendarEvent(
            { ...input, title: input.title ?? "", id: optimisticId },
            tasksSource,
            true
          )
        : null;
      if (event) putTaskEvent(event);
      // The window closes at once: the task is already on the calendar.
      setQuickTaskDraft(null);
      return { snapshots, optimisticEventId: event?.id };
    },
    onSuccess: (task, input, context) => {
      toast.success(tTasks("taskCreated"));
      const event = tasksSource
        ? newTaskCalendarEvent(
            { ...input, title: task.title, id: task.id, task_number: task.task_number },
            tasksSource,
            false
          )
        : null;
      if (event) putTaskEvent(event, context?.optimisticEventId);
      void queryClient.invalidateQueries({ queryKey: planningCalendarKeys.events() });
    },
    onError: (error, _input, context) => {
      for (const [queryKey, data] of context?.snapshots ?? []) {
        queryClient.setQueryData(queryKey, data);
      }
      toast.error(error.message);
    },
  });

  const rescheduleOccurrenceMutation = useMutation({
    mutationFn: async (input: {
      event: CalendarEvent;
      newDay: string;
      scope: "this" | "following";
    }) => {
      const { event } = input;
      const result = await rescheduleOccurrenceAction({
        sourceType: event.sourceType as "planning_task" | "kanban_card",
        sourceId: event.sourceId as string,
        boardId:
          event.sourceType === "kanban_card"
            ? boardIdFromCalendarSource(event.calendarSourceId)
            : undefined,
        occurrenceDay: event.metadata?.occurrenceDay as string,
        newDay: input.newDay,
        scope: input.scope,
      });
      if (!result.success) throw new Error(actionErrorMessage(result));
    },
    onSuccess: () => {
      setOccurrenceMove(null);
      void queryClient.invalidateQueries({ queryKey: planningCalendarKeys.events() });
    },
    onError: (error) => toast.error(error.message),
  });

  const completeTaskMutation = useMutation({
    mutationFn: async (taskId: string) => {
      const result = await changeTaskStatusAction(taskId, "completed");
      if (!result.success) throw new Error(actionErrorMessage(result));
    },
    onSuccess: () => {
      setSelectedEvent(null);
      void queryClient.invalidateQueries({ queryKey: planningCalendarKeys.all });
    },
    onError: (error) => toast.error(error.message),
  });

  const handleMoveRealEvent = useCallback(
    async (event: CalendarEvent, newDate: Date) => {
      if (!event.sourceType || !event.sourceId) return;
      if (READ_ONLY_SOURCE_TYPES.has(event.sourceType)) return;
      // A later occurrence does not exist yet: ask whether to move only it or
      // the series from it on.
      if (event.metadata?.occurrence && typeof event.metadata.occurrenceDay === "string") {
        setOccurrenceMove({ event, newDay: dateToDateOnly(newDate) });
        return;
      }
      const boardId =
        event.sourceType === "kanban_card"
          ? boardIdFromCalendarSource(event.calendarSourceId)
          : undefined;

      // A deadline moves its due date (keeping its time when it has one);
      // events and scheduled work move their whole schedule.
      if (event.sourceType === "native_event" || event.displayMode === "scheduled") {
        const durationMs = Math.max(event.end.getTime() - event.start.getTime(), 0);
        const calendarId =
          event.sourceType === "native_event" && typeof event.metadata?.calendarId === "string"
            ? event.metadata.calendarId
            : undefined;

        updateScheduleMutation.mutate({
          eventId: event.id,
          sourceType: event.sourceType as "planning_task" | "kanban_card" | "native_event",
          sourceId: event.sourceId,
          boardId,
          calendarId,
          schedule:
            (event.allDay ?? true)
              ? {
                  allDay: true,
                  startDate: dateToDateOnly(newDate),
                  endDate: dateToDateOnly(
                    addDays(newDate, Math.max(differenceInCalendarDays(event.end, event.start), 0))
                  ),
                  timezone: schedulerTimezone,
                }
              : {
                  allDay: false,
                  startAt: newDate.toISOString(),
                  endAt: new Date(newDate.getTime() + durationMs).toISOString(),
                  timezone: schedulerTimezone,
                },
        });
        return;
      }

      const keepsTime = event.allDay === false && event.metadata?.dueHasTime === true;
      updateDueDateMutation.mutate({
        eventId: event.id,
        sourceType: event.sourceType as MovableSourceType,
        sourceId: event.sourceId,
        boardId,
        dueDate: dateToDateOnly(newDate),
        dueAt: keepsTime ? newDate.toISOString() : undefined,
      });
    },
    [schedulerTimezone, updateDueDateMutation, updateScheduleMutation]
  );

  const handleScheduleRealTask = useCallback(
    async (task: UnscheduledTask, date: Date) => {
      const { sourceType, sourceId } = parseSourceId(task.id);
      const boardId =
        sourceType === "kanban_card" ? boardIdFromCalendarSource(task.calendarSourceId) : undefined;

      updateDueDateMutation.mutate({
        eventId: task.id,
        // The pool holds only tasks, tickets and cards.
        sourceType: sourceType as MovableSourceType,
        sourceId,
        boardId,
        dueDate: dateToDateOnly(date),
      });
    },
    [updateDueDateMutation]
  );

  const handleLoadMoreUnscheduled = useCallback(() => {
    setUnscheduledLimit((current) => Math.min(current + DEFAULT_UNSCHEDULED_LIMIT, 200));
  }, []);

  const openHref = useMemo(() => {
    if (!selectedEvent) return null;
    switch (selectedEvent.sourceType) {
      case "planning_task":
        return {
          pathname: "/dashboard/planning/tasks/[taskId]" as const,
          params: {
            taskId: String(selectedEvent.metadata?.taskNumber ?? selectedEvent.sourceId ?? ""),
          },
        };
      case "helpdesk_ticket":
        return {
          pathname: "/dashboard/help-desk/tickets/[ticketId]" as const,
          params: {
            ticketId: String(selectedEvent.metadata?.ticketNumber ?? selectedEvent.sourceId ?? ""),
          },
        };
      case "kanban_card": {
        const boardId = boardIdFromCalendarSource(selectedEvent.calendarSourceId);
        return boardId
          ? { pathname: "/dashboard/planning/boards" as const, query: { board: boardId } }
          : { pathname: "/dashboard/planning/boards" as const };
      }
      case "purchase_order":
        return { pathname: "/dashboard/warehouse/purchase-orders" as const };
      case "inventory_count":
        return selectedEvent.sourceId
          ? {
              pathname: auditStepPathname(String(selectedEvent.metadata?.status ?? "")),
              params: { id: selectedEvent.sourceId },
            }
          : null;
      default:
        return null;
    }
  }, [selectedEvent]);

  const selectedSource = useMemo(
    () => calendarSources.find((source) => source.id === selectedEvent?.calendarSourceId),
    [calendarSources, selectedEvent]
  );

  const status = selectedEvent?.metadata?.status as string | undefined;
  const priority = selectedEvent?.metadata?.priority as string | undefined;
  const priorityLabel =
    selectedEvent?.sourceType === "planning_task" && priority
      ? (priorityConfigs?.[priority]?.label ?? capitalize(priority))
      : priority
        ? capitalize(priority)
        : undefined;

  const selectedIsOccurrence = Boolean(selectedEvent?.metadata?.occurrence);
  const selectedIsWarehouse = READ_ONLY_SOURCE_TYPES.has(selectedEvent?.sourceType ?? "");
  const selectedAttendeeNames = Array.isArray(selectedEvent?.metadata?.attendeeIds)
    ? (selectedEvent.metadata.attendeeIds as unknown[])
        .map((id) => members.find((member) => member.user_id === id))
        .filter((member): member is Member => Boolean(member))
        .map(memberDisplayName)
    : [];
  const selectedIsTask =
    (selectedEvent?.sourceType === "planning_task" ||
      selectedEvent?.sourceType === "kanban_card") &&
    Boolean(selectedEvent?.sourceId);
  const dateFnsLocale = LOCALE_MAP[locale];
  const formatMoment = (date: Date, allDay: boolean) =>
    format(date, allDay ? "EEE, d MMMM" : "EEE, d MMMM · HH:mm", { locale: dateFnsLocale });
  const selectedWhen = selectedEvent
    ? selectedEvent.allDay
      ? differenceInCalendarDays(selectedEvent.end, selectedEvent.start) > 0
        ? `${formatMoment(selectedEvent.start, true)} – ${formatMoment(selectedEvent.end, true)}`
        : formatMoment(selectedEvent.start, true)
      : `${formatMoment(selectedEvent.start, false)}–${format(selectedEvent.end, "HH:mm")}`
    : null;
  const selectedDueDate =
    selectedEvent?.displayMode === "deadline"
      ? selectedEvent.start
      : typeof selectedEvent?.metadata?.dueDate === "string"
        ? dateOnlyToLocalDate(selectedEvent.metadata.dueDate)
        : null;
  const selectedDue = selectedDueDate
    ? formatMoment(
        selectedDueDate,
        !(selectedEvent?.displayMode === "deadline" && selectedEvent.allDay === false)
      )
    : null;

  const moveSelectedDeadline = (day: Date) => {
    if (!selectedEvent) return;
    void handleMoveRealEvent(selectedEvent, withTimeOfDay(startOfDay(day), selectedEvent));
    setSelectedEvent(null);
  };

  const handleFiltersChange = useCallback(
    (next: CalendarFilters) => {
      setFilters(next);
      savePrefs({ mineOnly: next.mineOnly, hideCompleted: next.hideCompleted });
    },
    [savePrefs]
  );

  const absences = absencesQuery.data;
  const renderTeamView = useCallback(
    (context: SchedulerTeamViewContext) => (
      <CalendarTeamView
        context={context}
        members={members}
        absences={absences ?? []}
        currentUserId={currentUserId}
        canManageAbsences={canManageAbsences}
        onAddAbsence={(userId, day) => setAbsenceDraft({ mode: "new", userId, startDate: day })}
        onOpenAbsence={(absence) => setAbsenceDraft({ mode: "edit", absence })}
        dailyCapacity={dailyWorkingHours(workingHours)}
        workingDays={workingHours.days}
      />
    ),
    [absences, canManageAbsences, currentUserId, members, workingHours]
  );

  const isTeamView = navigation.view === "team";
  const schedulerWorkingHours = useMemo(() => workingHoursToMinutes(workingHours), [workingHours]);
  const toolbarActions = useMemo(
    () => (
      <>
        {isTeamView && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-8 gap-1.5"
            onClick={() =>
              setAbsenceDraft({
                mode: "new",
                userId: currentUserId,
                startDate: dateToDateOnly(new Date()),
              })
            }
          >
            <CalendarOff className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">{t("calendar.absences.add")}</span>
          </Button>
        )}
        <CalendarSearch
          value={calendarSearch}
          onChange={setCalendarSearch}
          label={t("calendar.search")}
          clearLabel={t("calendar.searchClear")}
        />
        <CalendarFiltersButton filters={filters} members={members} onChange={handleFiltersChange} />
        <Button
          type="button"
          variant="outline"
          size="icon"
          className="h-8 w-8"
          title={t("calendar.feed.button")}
          aria-label={t("calendar.feed.button")}
          onClick={() => setFeedOpen(true)}
        >
          <Rss className="h-4 w-4" />
        </Button>
      </>
    ),
    [filters, members, handleFiltersChange, isTeamView, currentUserId, t, calendarSearch]
  );

  const handleVisibleRangeChange = useCallback(
    (range: { start: Date; end: Date; view: CalendarView; date: Date }) => {
      const view = parseCalendarView(range.view);
      if (!view) return;
      const date = dateToDateOnly(range.date);
      setNavigation((current) =>
        current.view === view && current.date === date ? current : { view, date }
      );
    },
    []
  );

  if (!calendarData) {
    return <CalendarSkeleton />;
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="relative min-h-0 flex-1">
        {(eventsQuery.isFetching || poolQuery.isFetching) && (
          <div className="bg-background/95 text-muted-foreground pointer-events-none absolute bottom-4 right-4 z-30 flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-medium shadow-sm">
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            {t("calendar.syncing")}
          </div>
        )}
        <CalendarScheduler
          key={refreshKey}
          title={t("pages.overview.title")}
          initialView={schedulerInitialView}
          toolbarActions={toolbarActions}
          renderTeamView={canSeeTeam ? renderTeamView : undefined}
          workingHours={schedulerWorkingHours}
          initialDate={dateOnlyToLocalDate(initialDate)}
          calendarSources={calendarSources}
          events={initialEvents}
          unscheduledTasks={initialUnscheduledTasks}
          backgroundEvents={holidayEvents}
          hasMoreUnscheduled={poolData?.hasMoreUnscheduled ?? false}
          initialSettings={initialSettings}
          onSelectRealEvent={handleSelectRealEvent}
          onCreateAt={handleCreateAt}
          onMoveRealEvent={handleMoveRealEvent}
          onScheduleRealTask={handleScheduleRealTask}
          onSettingsChange={handleSettingsChange}
          onCalendarSourceSettingsChange={handleCalendarSourceSettingsChange}
          onCreateCalendar={handleCreateCalendar}
          onVisibleRangeChange={handleVisibleRangeChange}
          unscheduledSearch={unscheduledSearch}
          onUnscheduledSearchChange={setUnscheduledSearch}
          onLoadMoreUnscheduled={handleLoadMoreUnscheduled}
          isLoadingMoreUnscheduled={poolQuery.isFetching && Boolean(poolData)}
        />
      </div>

      <CalendarFeedDialog open={feedOpen} onOpenChange={setFeedOpen} />

      <CalendarAbsenceDialog
        draft={absenceDraft}
        members={members}
        currentUserId={currentUserId}
        canManage={canManageAbsences}
        pending={absenceMutation.isPending}
        onOpenChange={(open) => !open && setAbsenceDraft(null)}
        onSave={(input) => absenceMutation.mutate({ type: "save", input })}
        onApprove={(id) => absenceMutation.mutate({ type: "approve", id })}
        onDelete={(id) => absenceMutation.mutate({ type: "delete", id })}
      />

      <Dialog
        open={Boolean(nativeEventDraft)}
        onOpenChange={(open) => !open && setNativeEventDraft(null)}
      >
        <DialogContent className="sm:max-w-[520px]">
          <DialogHeader>
            <DialogTitle
              className={nativeEventDraft?.id || !canCreateTasks ? undefined : "sr-only"}
            >
              {nativeEventDraft?.id ? t("calendar.editEvent") : t("calendar.createEvent")}
            </DialogTitle>
            {!nativeEventDraft?.id && canCreateTasks && (
              <Tabs
                value="event"
                onValueChange={(value) => {
                  if (value !== "task" || !nativeEventDraft) return;
                  setQuickTaskDraft({
                    start: nativeEventDraft.start,
                    allDay: nativeEventDraft.allDay,
                  });
                  setNativeEventDraft(null);
                }}
              >
                <TabsList>
                  <TabsTrigger value="task">{t("calendar.kindTask")}</TabsTrigger>
                  <TabsTrigger value="event">{t("calendar.kindEvent")}</TabsTrigger>
                </TabsList>
              </Tabs>
            )}
          </DialogHeader>

          {nativeEventDraft && (
            <div className="grid gap-4 py-1">
              <div className="grid gap-2">
                <Label htmlFor="native-event-calendar">{t("calendar.calendar")}</Label>
                <Select
                  value={nativeEventDraft.calendarId}
                  onValueChange={(value) =>
                    updateNativeEventDraft((draft) =>
                      draft ? { ...draft, calendarId: value } : draft
                    )
                  }
                >
                  <SelectTrigger id="native-event-calendar">
                    <SelectValue placeholder={t("calendar.selectCalendar")} />
                  </SelectTrigger>
                  <SelectContent>
                    {nativeCalendarSources.map((source) => (
                      <SelectItem key={source.id} value={source.sourceId ?? source.id}>
                        {source.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="grid gap-2">
                <Label htmlFor="native-event-title">{t("calendar.title")}</Label>
                <Input
                  id="native-event-title"
                  value={nativeEventDraft.title}
                  placeholder={t("calendar.titlePlaceholder")}
                  onChange={(event) =>
                    updateNativeEventDraft((draft) =>
                      draft ? { ...draft, title: event.target.value } : draft
                    )
                  }
                />
              </div>

              <div className="grid gap-2">
                <Label htmlFor="native-event-description">{t("calendar.description")}</Label>
                <Textarea
                  id="native-event-description"
                  value={nativeEventDraft.description}
                  placeholder={t("calendar.descriptionPlaceholder")}
                  rows={4}
                  onChange={(event) =>
                    updateNativeEventDraft((draft) =>
                      draft ? { ...draft, description: event.target.value } : draft
                    )
                  }
                />
              </div>

              {members.length > 0 && (
                <CalendarAttendeesField
                  id="native-event-attendees"
                  members={members}
                  value={nativeEventDraft.attendeeIds}
                  onChange={(attendeeIds) =>
                    updateNativeEventDraft((draft) => (draft ? { ...draft, attendeeIds } : draft))
                  }
                  labels={{
                    label: t("calendar.attendees.label"),
                    none: t("calendar.attendees.none"),
                    search: t("calendar.attendees.search"),
                    empty: t("calendar.attendees.empty"),
                    clear: (count) => t("calendar.attendees.clear", { count }),
                    more: (count) => t("calendar.attendees.more", { count }),
                  }}
                />
              )}

              {(resources.length > 0 || nativeEventDraft.resourceId) && (
                <div className="grid gap-2">
                  <Label htmlFor="native-event-resource">{t("calendar.resources.label")}</Label>
                  <Select
                    value={nativeEventDraft.resourceId ?? NO_RESOURCE}
                    onValueChange={(value) => {
                      updateNativeEventDraft((draft) =>
                        draft
                          ? {
                              ...draft,
                              resourceId: value === NO_RESOURCE ? null : value,
                              allowConflict: false,
                            }
                          : draft
                      );
                    }}
                  >
                    <SelectTrigger id="native-event-resource">
                      <SelectValue placeholder={t("calendar.resources.none")} />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NO_RESOURCE}>{t("calendar.resources.none")}</SelectItem>
                      {resources.map((resource) => (
                        <SelectItem key={resource.id} value={resource.id}>
                          {resource.name} · {t(`calendar.resources.kinds.${resource.kind}`)}
                        </SelectItem>
                      ))}
                      {nativeEventDraft.resourceId &&
                        !resourceNames.has(nativeEventDraft.resourceId) && (
                          <SelectItem value={nativeEventDraft.resourceId}>
                            {t("calendar.resources.unavailable")}
                          </SelectItem>
                        )}
                    </SelectContent>
                  </Select>
                </div>
              )}

              {draftConflicts && draftConflicts.length > 0 && (
                <div
                  role="alert"
                  className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-100"
                >
                  <p className="font-medium">
                    {t("calendar.resources.conflictTitle", {
                      resource: resourceNames.get(nativeEventDraft.resourceId ?? "") ?? "",
                    })}
                  </p>
                  <ul className="mt-1 list-disc space-y-0.5 pl-5">
                    {draftConflicts.map((conflict) => (
                      <li key={conflict.eventId}>
                        {conflict.title ?? t("calendar.resources.busy")} ·{" "}
                        {formatConflictTime(conflict, LOCALE_MAP[locale])}
                      </li>
                    ))}
                  </ul>
                  <p className="mt-1 text-xs">{t("calendar.resources.conflictHint")}</p>
                </div>
              )}

              <div className="flex items-center justify-between rounded-md border px-3 py-2">
                <Label htmlFor="native-event-all-day" className="text-sm font-medium">
                  {t("calendar.allDay")}
                </Label>
                <Switch
                  id="native-event-all-day"
                  checked={nativeEventDraft.allDay}
                  onCheckedChange={(checked) =>
                    updateNativeEventDraft((draft) =>
                      draft ? { ...draft, allDay: checked } : draft
                    )
                  }
                />
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="grid gap-2">
                  <Label htmlFor="native-event-start">{t("calendar.start")}</Label>
                  <Input
                    id="native-event-start"
                    type={nativeEventDraft.allDay ? "date" : "datetime-local"}
                    value={
                      nativeEventDraft.allDay
                        ? toDateInputValue(nativeEventDraft.start)
                        : toDateTimeLocalValue(nativeEventDraft.start)
                    }
                    onChange={(event) =>
                      updateNativeEventDraft((draft) =>
                        draft
                          ? {
                              ...draft,
                              start: draft.allDay
                                ? new Date(`${event.target.value}T00:00:00`)
                                : new Date(event.target.value),
                            }
                          : draft
                      )
                    }
                  />
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="native-event-end">{t("calendar.end")}</Label>
                  <Input
                    id="native-event-end"
                    type={nativeEventDraft.allDay ? "date" : "datetime-local"}
                    value={
                      nativeEventDraft.allDay
                        ? toDateInputValue(nativeEventDraft.end)
                        : toDateTimeLocalValue(nativeEventDraft.end)
                    }
                    onChange={(event) =>
                      updateNativeEventDraft((draft) =>
                        draft
                          ? {
                              ...draft,
                              end: draft.allDay
                                ? new Date(`${event.target.value}T00:00:00`)
                                : new Date(event.target.value),
                            }
                          : draft
                      )
                    }
                  />
                </div>
              </div>
            </div>
          )}

          <DialogFooter className="gap-2 sm:justify-between">
            <div>
              {nativeEventDraft?.id && (
                <Button
                  type="button"
                  variant="destructive"
                  onClick={() =>
                    nativeEventDraft &&
                    deleteNativeEventMutation.mutate({
                      id: nativeEventDraft.id as string,
                      calendarId: nativeEventDraft.calendarId,
                    })
                  }
                  disabled={deleteNativeEventMutation.isPending}
                >
                  <Trash2 className="mr-1.5 h-4 w-4" />
                  {t("calendar.deleteEvent")}
                </Button>
              )}
            </div>
            <div className="flex gap-2">
              <Button type="button" variant="outline" onClick={() => setNativeEventDraft(null)}>
                {t("calendar.cancel")}
              </Button>
              <Button
                type="button"
                variant={draftConflicts?.length ? "destructive" : "default"}
                onClick={() =>
                  nativeEventDraft &&
                  nativeEventMutation.mutate({
                    ...nativeEventDraft,
                    allowConflict: Boolean(draftConflicts?.length),
                  })
                }
                disabled={
                  nativeEventMutation.isPending ||
                  !nativeEventDraft?.title.trim() ||
                  nativeCalendarSources.length === 0
                }
              >
                {nativeEventMutation.isPending
                  ? t("calendar.saving")
                  : draftConflicts?.length
                    ? t("calendar.resources.saveAnyway")
                    : t("calendar.save")}
              </Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(occurrenceMove)}
        onOpenChange={(open) => {
          if (!open) setOccurrenceMove(null);
        }}
      >
        <DialogContent className="sm:max-w-[460px]">
          <DialogHeader>
            <DialogTitle>{t("calendar.moveOccurrenceTitle")}</DialogTitle>
          </DialogHeader>
          {occurrenceMove && (
            <p className="text-muted-foreground text-sm">
              {t("calendar.moveOccurrenceBody", {
                from: format(
                  dateOnlyToLocalDate(occurrenceMove.event.metadata?.occurrenceDay as string),
                  "EEEE, d MMMM",
                  { locale: LOCALE_MAP[locale] }
                ),
                to: format(dateOnlyToLocalDate(occurrenceMove.newDay), "EEEE, d MMMM", {
                  locale: LOCALE_MAP[locale],
                }),
              })}
            </p>
          )}
          <RadioGroup
            value={occurrenceScope}
            onValueChange={(value) => setOccurrenceScope(value as "this" | "following")}
            className="grid gap-3"
          >
            <Label
              htmlFor="occurrence-scope-this"
              className="border-border has-[:checked]:border-primary flex cursor-pointer items-start gap-3 rounded-md border p-3 font-normal"
            >
              <RadioGroupItem id="occurrence-scope-this" value="this" className="mt-0.5" />
              <span className="grid gap-0.5">
                <span className="font-medium">{t("calendar.scopeThis")}</span>
                <span className="text-muted-foreground text-xs">{t("calendar.scopeThisHint")}</span>
              </span>
            </Label>
            <Label
              htmlFor="occurrence-scope-following"
              className="border-border has-[:checked]:border-primary flex cursor-pointer items-start gap-3 rounded-md border p-3 font-normal"
            >
              <RadioGroupItem
                id="occurrence-scope-following"
                value="following"
                className="mt-0.5"
              />
              <span className="grid gap-0.5">
                <span className="font-medium">{t("calendar.scopeFollowing")}</span>
                <span className="text-muted-foreground text-xs">
                  {t("calendar.scopeFollowingHint")}
                </span>
              </span>
            </Label>
          </RadioGroup>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setOccurrenceMove(null)}>
              {t("calendar.cancel")}
            </Button>
            <Button
              type="button"
              disabled={rescheduleOccurrenceMutation.isPending}
              onClick={() =>
                occurrenceMove &&
                rescheduleOccurrenceMutation.mutate({
                  event: occurrenceMove.event,
                  newDay: occurrenceMove.newDay,
                  scope: occurrenceScope,
                })
              }
            >
              {t("calendar.moveOccurrence")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <CalendarQuickTaskDialog
        draft={quickTaskDraft}
        members={members}
        currentUserId={currentUserId}
        canAssign={canAssign}
        branches={branches}
        activeBranchId={activeBranchId}
        canCreateEvent={nativeCalendarSources.length > 0}
        isSaving={createTaskMutation.isPending}
        onClose={() => setQuickTaskDraft(null)}
        onSwitchToEvent={(draft) => {
          setQuickTaskDraft(null);
          openNativeEventDraft(draft.start, undefined, draft.allDay);
        }}
        onCreate={(task) => createTaskMutation.mutate(task)}
        onMoreOptions={(prefill) => {
          setQuickTaskDraft(null);
          setFullTaskPrefill(prefill);
        }}
      />

      {canCreateTasks && (
        <PlanningTaskCreateDialog
          open={fullTaskPrefill !== null}
          onOpenChange={(open) => !open && setFullTaskPrefill(null)}
          members={members}
          branches={branches}
          activeBranchId={activeBranchId}
          currentUserId={currentUserId}
          canAssign={canAssign}
          priorityConfigs={priorityConfigs}
          initialDueAt={fullTaskPrefill?.date}
          initialDueTime={fullTaskPrefill?.time}
          initialTitle={fullTaskPrefill?.title}
          initialAssignee={fullTaskPrefill?.assignee}
          initialPriority={fullTaskPrefill?.priority}
          initialDestination={fullTaskPrefill?.destination}
          onCreated={(task, due) => {
            const event = tasksSource
              ? newTaskCalendarEvent(
                  {
                    id: task.id,
                    title: task.title,
                    priority: task.priority,
                    assigned_to: task.assigned_to,
                    task_number: task.task_number,
                    due_at: task.due_at,
                    ...due,
                  },
                  tasksSource,
                  false
                )
              : null;
            if (event) putTaskEvent(event);
            void queryClient.invalidateQueries({ queryKey: planningCalendarKeys.events() });
          }}
        />
      )}

      <TaskEditorDialog
        orgId={orgId}
        taskRef={editorTaskId}
        people={members}
        currentUserId={currentUserId}
        canUpdate={canUpdateTasks}
        canAssign={canAssign}
        canArchive={canArchiveTasks}
        canMove={canMoveTasks}
        onChanged={() => {
          editorChangedRef.current = true;
        }}
        onClose={() => {
          setEditorTaskId(null);
          if (editorChangedRef.current) refreshCalendar();
          editorChangedRef.current = false;
        }}
      />

      <Dialog
        open={Boolean(selectedEvent)}
        onOpenChange={(open) => !open && setSelectedEvent(null)}
      >
        <DialogContent className="sm:max-w-[440px]">
          <DialogHeader>
            <DialogTitle>{selectedEvent?.title}</DialogTitle>
          </DialogHeader>

          <div className="flex flex-col gap-3 py-1">
            {selectedSource && (
              <div className="flex items-center gap-2 text-sm">
                <span
                  className={`h-2.5 w-2.5 rounded-full ${CATEGORY_DOT_MAP[selectedSource.category]}`}
                />
                <span className="text-muted-foreground">{selectedSource.label}</span>
              </div>
            )}

            {selectedEvent?.metadata?.recurring ? (
              <div className="text-muted-foreground text-sm">
                {selectedIsOccurrence ? t("calendar.occurrenceNote") : t("calendar.recurringNote")}
              </div>
            ) : null}

            {selectedAttendeeNames.length > 0 && (
              <div className="text-sm">
                <span className="text-muted-foreground">{t("calendar.attendees.label")}: </span>
                {selectedAttendeeNames.join(", ")}
              </div>
            )}

            {typeof selectedEvent?.metadata?.resourceName === "string" && (
              <div className="text-sm">
                <span className="text-muted-foreground">{t("calendar.resources.label")}: </span>
                {selectedEvent.metadata.resourceName}
              </div>
            )}

            {selectedIsWarehouse ? (
              <div className="text-muted-foreground text-sm">{t("calendar.warehouseNote")}</div>
            ) : null}

            {selectedEvent && selectedEvent.displayMode === "scheduled" && (
              <div className="text-sm">
                <span className="text-muted-foreground">{t("calendar.when")}: </span>
                {selectedWhen}
              </div>
            )}

            {selectedEvent && selectedDue && (
              <div className="text-sm">
                <span className="text-muted-foreground">{tTasks("dueDate")}: </span>
                {selectedDue}
              </div>
            )}

            {(status || priorityLabel) && (
              <div className="flex flex-wrap items-center gap-2">
                {status && (
                  <Badge variant="secondary">
                    {tTasks("status")}:{" "}
                    {selectedIsWarehouse && WAREHOUSE_STATUSES.has(status)
                      ? t(`calendar.warehouseStatus.${status}`)
                      : STATUS_LABEL_KEYS[status]
                        ? tTasks(STATUS_LABEL_KEYS[status])
                        : capitalize(status)}
                  </Badge>
                )}
                {priorityLabel && (
                  <Badge variant="outline">
                    {tTasks("priority")}: {priorityLabel}
                  </Badge>
                )}
              </div>
            )}
          </div>

          <DialogFooter className="gap-2 sm:justify-start">
            {selectedIsTask && selectedEvent ? (
              <>
                {selectedEvent.sourceType === "planning_task" &&
                  canUpdateTasks &&
                  !selectedIsOccurrence &&
                  status !== "completed" && (
                    <Button
                      type="button"
                      variant="outline"
                      disabled={completeTaskMutation.isPending}
                      onClick={() =>
                        selectedEvent.sourceId &&
                        completeTaskMutation.mutate(selectedEvent.sourceId)
                      }
                    >
                      <CheckCircle2 className="mr-1.5 h-4 w-4" />
                      {tTasks("complete")}
                    </Button>
                  )}
                {selectedEvent.displayMode === "deadline" &&
                  canUpdateTasks &&
                  !selectedIsOccurrence && (
                    <>
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => moveSelectedDeadline(addDays(new Date(), 1))}
                      >
                        {tTasks("dueTomorrow")}
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => moveSelectedDeadline(addDays(new Date(), 7))}
                      >
                        {tTasks("dueNextWeek")}
                      </Button>
                    </>
                  )}
                <Button
                  type="button"
                  className="sm:ml-auto"
                  onClick={() => {
                    setEditorTaskId(selectedEvent.sourceId ?? null);
                    setSelectedEvent(null);
                  }}
                >
                  {labels.openItem}
                </Button>
              </>
            ) : openHref ? (
              <Button asChild>
                <Link href={openHref}>
                  <ExternalLink className="mr-1.5 h-4 w-4" />
                  {labels.openItem}
                </Link>
              </Button>
            ) : null}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
