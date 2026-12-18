"use client";

import { useEffect, useMemo, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { toast } from "react-toastify";
import {
  ArrowUpRight,
  Bookmark,
  CalendarDays,
  Check,
  Columns3,
  ListTodo,
  Pin,
  PinOff,
  Search,
  Users,
  X,
} from "lucide-react";
import { Link } from "@/i18n/navigation";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { NoteLookIcon } from "@/components/planning/notes/note-look";
import {
  LOOK_EDGE,
  LOOK_HOVER_TEXT,
  lookAccent,
  lookHoverStyle,
  taskLook,
} from "@/lib/planning/note-look";
import { isoToDateOnlyInTimeZone } from "@/lib/planning/calendar-dates";
import { planningRead } from "@/lib/planning/read";
import { setTaskStartPinAction } from "@/app/actions/planning/task-pins";
import type { ListSavedView } from "@/server/services/list-saved-views.service";
import type { PlanningTaskListRow } from "@/server/services/planning-tasks.service";
import type { TaskListFilters } from "@/lib/validations/planning";
import { loadTaskState, taskFilters } from "../../planning/tasks/_components/tasks-state";
import type { HomeCopy } from "../_lib/copy";
import {
  START_PANEL_LIMIT,
  startBoardSummary,
  startCalendarItems,
  type HomePlanningSummary,
  type StartBoardSummary,
  type StartCalendarItem,
} from "../_lib/model";
import { cn } from "@/utils";

type AppHref = ComponentProps<typeof Link>["href"];

/** The task list's route: its saved views are stored under it. */
const TASK_LIST_KEY = "/dashboard/planning/tasks";
const BOARD_STORAGE_KEY = "start.kanban.board";
const STALE_TIME = 30 * 1000;
const OPEN_STATUSES: TaskListFilters["status"] = ["open", "in_progress"];

// ---------------------------------------------------------------------------
// Shared pieces
// ---------------------------------------------------------------------------

function HeaderIconLink({ href, label }: { href: AppHref; label: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Link
          href={href}
          aria-label={label}
          className="grid size-6 shrink-0 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <ArrowUpRight className="size-3.5" />
        </Link>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

/** A Start planning panel: a title row, a row of switches and a list that scrolls. */
function Panel({
  icon: Icon,
  title,
  actions,
  toolbar,
  children,
  expanded = false,
}: {
  icon: typeof CalendarDays;
  title: string;
  /** The header actions take the title's room (an open search). */
  expanded?: boolean;
  actions: ReactNode;
  toolbar: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex h-[19rem] min-w-0 flex-col bg-card text-card-foreground">
      <div className="flex h-10 shrink-0 items-center gap-2 border-b px-3">
        <Icon aria-hidden="true" className="size-3.5 text-muted-foreground" />
        <h2
          className={cn(
            "min-w-0 truncate text-xs font-semibold uppercase tracking-wide transition-[max-width,opacity] duration-200 ease-out motion-reduce:transition-none",
            expanded ? "-mr-2 max-w-0 opacity-0" : "max-w-[12rem] opacity-100"
          )}
          aria-hidden={expanded || undefined}
        >
          {title}
        </h2>
        <div
          className={cn(
            "ml-auto flex min-w-0 items-center justify-end gap-0.5",
            expanded && "flex-1"
          )}
        >
          {actions}
        </div>
      </div>
      <div className="flex h-6 shrink-0 items-stretch border-b">{toolbar}</div>
      {/* A classic (non-overlay) scrollbar takes its width from the list only, so rows make room
          for it while the panel keeps its size. */}
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-muted-foreground/25 [&::-webkit-scrollbar-thumb:hover]:bg-muted-foreground/50 [&::-webkit-scrollbar-track]:bg-transparent supports-[not_selector(::-webkit-scrollbar)]:[scrollbar-color:var(--color-border)_transparent] supports-[not_selector(::-webkit-scrollbar)]:[scrollbar-width:thin]">
        {children}
      </div>
    </div>
  );
}

function Switches<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: Array<{ value: T; label: string; count?: number }>;
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className="flex min-w-0 flex-1 items-stretch text-[11px]"
    >
      {options.map((option) => {
        const active = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => onChange(option.value)}
            className={cn(
              "-mb-px flex min-w-0 flex-1 items-center justify-center gap-1 border-y-2 border-t-transparent px-2 pt-px font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
              active
                ? "border-b-foreground text-foreground"
                : "border-b-transparent text-muted-foreground hover:text-foreground"
            )}
          >
            <span className="truncate">{option.label}</span>
            {option.count !== undefined ? (
              <span className="text-[10px] tabular-nums text-muted-foreground">{option.count}</span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

function Message({ children }: { children: ReactNode }) {
  return <p className="px-3 py-3 text-xs text-muted-foreground">{children}</p>;
}

function useStoredState(key: string) {
  const [value, setValue] = useState<string | null>(null);
  useEffect(() => {
    try {
      setValue(window.localStorage.getItem(key));
    } catch {
      // Storage may be off; the panel keeps its default.
    }
  }, [key]);
  const store = (next: string) => {
    setValue(next);
    try {
      window.localStorage.setItem(key, next);
    } catch {
      // Not remembered, still shown.
    }
  };
  return [value, store] as const;
}

/** `2026-12-18` plus `days`, as a date. */
function addDays(day: string, days: number) {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

// ---------------------------------------------------------------------------
// Calendar
// ---------------------------------------------------------------------------

type CalendarRange = "today" | "tomorrow" | "week";

function eventHref(item: StartCalendarItem): AppHref {
  if (item.sourceType === "planning_task")
    return { pathname: "/dashboard/planning/tasks/[taskId]", params: { taskId: item.sourceId } };
  if (item.sourceType === "helpdesk_ticket")
    return {
      pathname: "/dashboard/help-desk/tickets/[ticketId]",
      params: { ticketId: item.sourceId },
    };
  if (item.sourceType === "kanban_card" && typeof item.metadata.boardId === "string")
    return { pathname: "/dashboard/planning/boards", query: { board: item.metadata.boardId } };
  return "/dashboard/planning";
}

function eventDay(item: StartCalendarItem, timeZone: string) {
  if (item.startAt) return isoToDateOnlyInTimeZone(item.startAt, timeZone);
  return item.startDate ?? item.dueDate ?? null;
}

function CalendarPanel({
  data,
  copy,
  locale,
}: {
  data: HomePlanningSummary;
  copy: HomeCopy;
  locale: string;
}) {
  const [range, setRange] = useState<CalendarRange>("today");
  const bounds = useMemo(() => {
    if (range === "tomorrow") {
      const day = addDays(data.today, 1);
      return { start: day, end: day };
    }
    if (range === "week") return { start: data.today, end: addDays(data.today, 6) };
    return { start: data.today, end: data.today };
  }, [range, data.today]);
  const query = useQuery({
    queryKey: ["start-calendar", data.orgId, bounds.start, bounds.end],
    queryFn: async () => {
      const result = await planningRead("calendar", {
        rangeStart: bounds.start,
        rangeEnd: bounds.end,
        includeUnscheduled: false,
        unscheduledLimit: 0,
      });
      if (!result.success) throw new Error("error" in result ? result.error : "Error");
      return startCalendarItems(result.data, START_PANEL_LIMIT);
    },
    initialData: range === "today" ? data.todayItems : undefined,
    staleTime: STALE_TIME,
  });

  const time = (item: StartCalendarItem) =>
    item.startAt
      ? new Intl.DateTimeFormat(locale, {
          hour: "2-digit",
          minute: "2-digit",
          timeZone: data.timeZone,
        }).format(new Date(item.startAt))
      : copy.allDay;
  const weekday = (day: string | null) =>
    day
      ? new Intl.DateTimeFormat(locale, {
          weekday: "short",
          day: "numeric",
          timeZone: "UTC",
        }).format(new Date(`${day}T12:00:00Z`))
      : "";
  const empty =
    range === "today"
      ? copy.todayEmpty
      : range === "tomorrow"
        ? copy.tomorrowEmpty
        : copy.weekEmpty;

  return (
    <Panel
      icon={CalendarDays}
      title={copy.calendar}
      actions={<HeaderIconLink href="/dashboard/planning" label={copy.openCalendar} />}
      toolbar={
        <Switches<CalendarRange>
          label={copy.calendar}
          value={range}
          onChange={setRange}
          options={[
            { value: "today", label: copy.rangeToday },
            { value: "tomorrow", label: copy.rangeTomorrow },
            { value: "week", label: copy.rangeWeek },
          ]}
        />
      }
    >
      {query.isError ? (
        <Message>{copy.loadFailed}</Message>
      ) : !query.data ? (
        <RowsSkeleton />
      ) : query.data.length === 0 ? (
        <Message>{empty}</Message>
      ) : (
        <div className="divide-y">
          {query.data.map((item) => {
            const look = taskLook({
              icon: typeof item.metadata?.lookIcon === "string" ? item.metadata.lookIcon : null,
              color: typeof item.metadata?.lookColor === "string" ? item.metadata.lookColor : null,
            });
            return (
              <Link
                key={item.id}
                href={eventHref(item)}
                className={cn(
                  "group relative grid grid-cols-[4rem_minmax(0,1fr)] gap-2 px-3 py-2 text-xs transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                  look ? LOOK_HOVER_TEXT : "hover:text-primary"
                )}
                style={lookHoverStyle(look)}
              >
                <span
                  aria-hidden="true"
                  className={LOOK_EDGE}
                  style={
                    /^#[0-9a-f]{6}$/i.test(item.calendarColor)
                      ? { background: item.calendarColor }
                      : undefined
                  }
                />
                <span className="min-w-0 tabular-nums text-muted-foreground">
                  {range === "week" ? (
                    <>
                      <span className="block truncate">
                        {weekday(eventDay(item, data.timeZone))}
                      </span>
                      <span className="block truncate text-[10px]">{time(item)}</span>
                    </>
                  ) : (
                    <span className="block whitespace-nowrap">{time(item)}</span>
                  )}
                </span>
                <span className="min-w-0">
                  <span className="flex min-w-0 items-center gap-1.5 font-medium">
                    {look ? <NoteLookIcon look={look} className="size-3.5" /> : null}
                    <span className="truncate">{item.title}</span>
                  </span>
                  <span className="mt-0.5 flex items-center gap-1 text-[10px] text-muted-foreground">
                    <span
                      aria-hidden="true"
                      className="size-1.5 shrink-0 rounded-full"
                      style={{ backgroundColor: item.calendarColor }}
                    />
                    <span className="truncate">{item.calendarLabel}</span>
                  </span>
                </span>
              </Link>
            );
          })}
        </div>
      )}
    </Panel>
  );
}

function RowsSkeleton() {
  return (
    <div className="divide-y" aria-hidden="true">
      {[0, 1, 2].map((row) => (
        <div key={row} className="px-3 py-2.5">
          <div className="h-3 w-2/3 animate-pulse rounded bg-muted motion-reduce:animate-none" />
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Tasks
// ---------------------------------------------------------------------------

/** A magnifier that slides open into a search field in the panel header. */
function HeaderSearch({
  open,
  value,
  onOpenChange,
  onChange,
  placeholder,
  closeLabel,
}: {
  open: boolean;
  value: string;
  onOpenChange: (open: boolean) => void;
  onChange: (value: string) => void;
  placeholder: string;
  closeLabel: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (open) input.current?.focus();
  }, [open]);
  const close = () => {
    onChange("");
    onOpenChange(false);
  };
  return (
    <div
      className={cn(
        "relative h-6 min-w-0 overflow-hidden rounded-md transition-[width,background-color] duration-200 ease-out motion-reduce:transition-none",
        open ? "w-full shrink bg-muted/60" : "w-6 shrink-0"
      )}
    >
      {open ? null : (
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              aria-label={placeholder}
              aria-expanded={false}
              onClick={() => onOpenChange(true)}
              className="peer absolute inset-0 z-10 rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
          </TooltipTrigger>
          <TooltipContent>{placeholder}</TooltipContent>
        </Tooltip>
      )}
      <Search
        aria-hidden="true"
        className={cn(
          // Above the button, so its hover background never hides the magnifier.
          "pointer-events-none absolute left-[5px] top-[5px] z-20 size-3.5 transition-colors",
          open ? "text-foreground" : "text-muted-foreground peer-hover:text-foreground"
        )}
      />
      <input
        ref={input}
        type="search"
        value={value}
        tabIndex={open ? 0 : -1}
        aria-hidden={!open || undefined}
        aria-label={placeholder}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") close();
        }}
        onBlur={() => {
          if (!value.trim()) onOpenChange(false);
        }}
        className="size-full bg-transparent pl-6 pr-7 text-xs outline-none placeholder:text-muted-foreground [&::-webkit-search-cancel-button]:hidden"
      />
      {open ? (
        <button
          type="button"
          aria-label={closeLabel}
          // Keep the field's focus, so its blur does not close it first.
          onMouseDown={(event) => event.preventDefault()}
          onClick={close}
          className="absolute right-0 top-0 grid size-6 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <X className="size-3.5" />
        </button>
      ) : null}
    </div>
  );
}

type TaskTab = "mine" | "all" | "pinned";
type TaskPage = { rows: PlanningTaskListRow[]; totalCount: number };

function TasksPanel({
  data,
  copy,
  locale,
}: {
  data: HomePlanningSummary;
  copy: HomeCopy;
  locale: string;
}) {
  const [tab, setTab] = useState<TaskTab>("all");
  const [view, setView] = useState<ListSavedView | null>(null);
  const [viewsOpen, setViewsOpen] = useState(false);
  const [pinned, setPinned] = useState<string[]>(data.pinnedIds);
  const pinnedSet = useMemo(() => new Set(pinned), [pinned]);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setSearch(searchInput.trim().slice(0, 100)), 250);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const views = useQuery({
    queryKey: ["start-task-views", data.orgId],
    queryFn: async (): Promise<ListSavedView[]> => {
      const response = await fetch(`/api/saved-views?list=${encodeURIComponent(TASK_LIST_KEY)}`, {
        cache: "no-store",
      });
      const result = (await response.json()) as
        | { success: true; data: { views: ListSavedView[] } }
        | { success: false; error: string };
      if ("error" in result) throw new Error(result.error);
      return result.data.views;
    },
    enabled: viewsOpen,
    staleTime: STALE_TIME,
  });

  const isDefault = tab === "all" && !view && !search;
  const tasks = useQuery({
    queryKey: [
      "start-tasks",
      data.orgId,
      data.branchId,
      tab,
      view?.query ?? null,
      tab === "pinned" ? pinned.join(",") : null,
      search,
    ],
    queryFn: async (): Promise<TaskPage> => {
      const state = view ? loadTaskState(new URLSearchParams(view.query)) : null;
      const fromView = state ? taskFilters(state) : {};
      const scoped = Boolean(fromView.branch_ids?.length || fromView.org_wide);
      const filters: TaskListFilters = {
        ...fromView,
        status: fromView.status ?? OPEN_STATUSES,
        ...(scoped ? {} : { branch_id_or_global: data.branchId }),
        ...(tab === "mine" ? { assignees: [data.userId], unassigned: undefined } : {}),
        ...(tab === "pinned" ? { task_ids: pinned } : {}),
      };
      const result = await planningRead(
        "tasksDataView",
        {
          page: 1,
          pageSize: START_PANEL_LIMIT,
          search: search || (state?.q.trim().slice(0, 100) ?? ""),
          sort: state
            ? { field: state.sort, direction: state.direction }
            : { field: "due_at", direction: "asc" },
          filters: {},
        },
        data.orgId,
        filters
      );
      if (!result.success) throw new Error("error" in result ? result.error : "Error");
      return { rows: result.data.rows, totalCount: result.data.totalCount };
    },
    initialData: isDefault
      ? { rows: data.tasks, totalCount: data.openCount + data.inProgressCount }
      : undefined,
    staleTime: STALE_TIME,
  });

  const pin = useMutation({
    mutationFn: async (input: { taskId: string; pinned: boolean }) => {
      const result = await setTaskStartPinAction(input);
      if ("error" in result) throw new Error(result.error);
      return result.data;
    },
    onMutate: (input) => {
      const previous = pinned;
      setPinned((current) =>
        input.pinned
          ? [input.taskId, ...current.filter((id) => id !== input.taskId)]
          : current.filter((id) => id !== input.taskId)
      );
      return { previous };
    },
    onError: (_error, _input, context) => {
      if (context) setPinned(context.previous);
      toast.error(copy.pinFailed);
    },
  });

  // Pinned tasks first; otherwise the list keeps its order.
  const rows = useMemo(() => {
    const list = tasks.data?.rows ?? [];
    return [...list].sort((a, b) => Number(pinnedSet.has(b.id)) - Number(pinnedSet.has(a.id)));
  }, [tasks.data, pinnedSet]);

  const due = (row: PlanningTaskListRow) => {
    if (!row.due_at) return { text: row.task_number, overdue: false };
    const day = isoToDateOnlyInTimeZone(row.due_at, data.timeZone);
    const text =
      day === data.today
        ? copy.rangeToday
        : day === addDays(data.today, 1)
          ? copy.rangeTomorrow
          : new Intl.DateTimeFormat(locale, {
              day: "numeric",
              month: "short",
              timeZone: "UTC",
            }).format(new Date(`${day}T12:00:00Z`));
    return { text, overdue: day < data.today };
  };

  const empty = search
    ? copy.searchEmpty
    : view
      ? copy.viewEmpty
      : tab === "mine"
        ? copy.mineEmpty
        : tab === "pinned"
          ? copy.pinnedEmpty
          : copy.taskListEmpty;

  return (
    <Panel
      icon={ListTodo}
      title={copy.tasks}
      expanded={searchOpen}
      actions={
        <>
          <HeaderSearch
            open={searchOpen}
            value={searchInput}
            onOpenChange={setSearchOpen}
            onChange={setSearchInput}
            placeholder={copy.searchTasks}
            closeLabel={copy.closeSearch}
          />
          <Popover open={viewsOpen} onOpenChange={setViewsOpen}>
            <Tooltip>
              <TooltipTrigger asChild>
                <PopoverTrigger asChild>
                  <button
                    type="button"
                    aria-label={copy.views}
                    className={cn(
                      "grid size-6 shrink-0 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      (viewsOpen || view) && "bg-accent text-foreground"
                    )}
                  >
                    <Bookmark className={cn("size-3.5", view && "fill-current")} />
                  </button>
                </PopoverTrigger>
              </TooltipTrigger>
              <TooltipContent>{copy.views}</TooltipContent>
            </Tooltip>
            <PopoverContent align="end" className="w-60 p-1 text-xs">
              <p className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                {copy.views}
              </p>
              <ViewOption
                label={copy.noView}
                active={!view}
                onSelect={() => {
                  setView(null);
                  setViewsOpen(false);
                }}
              />
              {views.isPending ? (
                <p className="px-2 py-1.5 text-muted-foreground">…</p>
              ) : views.isError ? (
                <p className="px-2 py-1.5 text-muted-foreground">{copy.loadFailed}</p>
              ) : views.data.length === 0 ? (
                <p className="px-2 py-1.5 text-muted-foreground">{copy.noViews}</p>
              ) : (
                views.data.map((item) => (
                  <ViewOption
                    key={item.id}
                    label={item.name}
                    active={view?.id === item.id}
                    shared={item.is_shared ? copy.sharedView : undefined}
                    onSelect={() => {
                      setView(item);
                      setViewsOpen(false);
                    }}
                  />
                ))
              )}
              <Link
                href="/dashboard/planning/tasks"
                className="mt-1 flex items-center gap-2 rounded border-t px-2 pb-1.5 pt-2 text-muted-foreground hover:text-foreground"
              >
                <ArrowUpRight className="size-3.5" />
                {copy.manageViews}
              </Link>
            </PopoverContent>
          </Popover>
          <HeaderIconLink href="/dashboard/planning/tasks" label={copy.openTasks} />
        </>
      }
      toolbar={
        <>
          <Switches<TaskTab>
            label={copy.tasks}
            value={tab}
            onChange={setTab}
            options={[
              {
                value: "all",
                label: copy.tabAll,
                count: view ? undefined : data.openCount + data.inProgressCount,
              },
              { value: "mine", label: copy.tabMine, count: view ? undefined : data.mineCount },
              { value: "pinned", label: copy.tabPinned, count: view ? undefined : pinned.length },
            ]}
          />
          {view ? (
            <span className="flex max-w-[40%] shrink-0 items-center gap-0.5 border-l pl-2 pr-1 text-[11px] font-medium">
              <span className="truncate" title={view.name}>
                {view.name}
              </span>
              <button
                type="button"
                aria-label={copy.noView}
                onClick={() => setView(null)}
                className="grid size-4 shrink-0 place-items-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
              >
                <X className="size-3" />
              </button>
            </span>
          ) : null}
        </>
      }
    >
      {tasks.isError ? (
        <Message>{copy.loadFailed}</Message>
      ) : !tasks.data ? (
        <RowsSkeleton />
      ) : rows.length === 0 ? (
        <Message>{empty}</Message>
      ) : (
        <div className="divide-y">
          {rows.map((task) => {
            const look = taskLook(task);
            const isPinned = pinnedSet.has(task.id);
            const dueLabel = due(task);
            const pinLabel = isPinned ? copy.unpinTask : copy.pinTask;
            return (
              <div key={task.id} className="group relative">
                <Link
                  href={{
                    pathname: "/dashboard/planning/tasks/[taskId]",
                    params: { taskId: task.id },
                  }}
                  className={cn(
                    "relative flex items-center gap-2 py-2 pl-3 pr-9 text-xs transition-colors group-hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                    look ? LOOK_HOVER_TEXT : "hover:text-primary"
                  )}
                  style={lookHoverStyle(look)}
                >
                  {look ? (
                    <span aria-hidden="true" className={LOOK_EDGE} style={lookAccent(look)} />
                  ) : null}
                  <span className="flex min-w-0 flex-1 items-center gap-1.5">
                    {look ? <NoteLookIcon look={look} className="size-3.5" /> : null}
                    <span className="truncate font-medium">{task.title}</span>
                  </span>
                  <span
                    className={cn(
                      "shrink-0 text-[10px] tabular-nums",
                      dueLabel.overdue ? "font-medium text-destructive" : "text-muted-foreground"
                    )}
                  >
                    {dueLabel.text}
                  </span>
                </Link>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      aria-label={pinLabel}
                      aria-pressed={isPinned}
                      onClick={() => pin.mutate({ taskId: task.id, pinned: !isPinned })}
                      className={cn(
                        "group/pin absolute right-2 top-1/2 grid size-6 -translate-y-1/2 place-items-center rounded transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        // An unpinned task always shows an empty pin, so pinning is discoverable.
                        isPinned
                          ? "text-foreground"
                          : "text-muted-foreground/40 group-hover:text-muted-foreground"
                      )}
                    >
                      {isPinned ? (
                        <>
                          <Pin className="size-3.5 fill-current group-hover/pin:hidden" />
                          <PinOff className="hidden size-3.5 group-hover/pin:block" />
                        </>
                      ) : (
                        <Pin className="size-3.5 group-hover/pin:fill-current" />
                      )}
                    </button>
                  </TooltipTrigger>
                  <TooltipContent>{pinLabel}</TooltipContent>
                </Tooltip>
              </div>
            );
          })}
        </div>
      )}
    </Panel>
  );
}

function ViewOption({
  label,
  active,
  shared,
  onSelect,
}: {
  label: string;
  active: boolean;
  shared?: string;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      className={cn(
        "flex w-full items-center gap-2 rounded px-2 py-1.5 text-left hover:bg-accent focus-visible:bg-accent focus-visible:outline-none",
        active && "font-medium"
      )}
    >
      <span className="grid size-3.5 shrink-0 place-items-center">
        {active ? <Check className="size-3.5" /> : null}
      </span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {shared ? (
        <Users aria-label={shared} className="size-3 shrink-0 text-muted-foreground" />
      ) : null}
    </button>
  );
}

// ---------------------------------------------------------------------------
// Kanban
// ---------------------------------------------------------------------------

function KanbanPanel({ data, copy }: { data: HomePlanningSummary; copy: HomeCopy }) {
  const [stored, store] = useStoredState(BOARD_STORAGE_KEY);
  const fallback = data.board?.id ?? data.boards[0]?.id ?? null;
  const boardId = stored && data.boards.some((board) => board.id === stored) ? stored : fallback;
  const query = useQuery({
    queryKey: ["start-board", data.orgId, boardId],
    queryFn: async (): Promise<StartBoardSummary> => {
      const result = await planningRead("board", boardId!);
      if (!result.success) throw new Error("error" in result ? result.error : "Error");
      return startBoardSummary(result.data);
    },
    enabled: Boolean(boardId),
    initialData: boardId && boardId === data.board?.id ? data.board : undefined,
    staleTime: STALE_TIME,
  });

  return (
    <Panel
      icon={Columns3}
      title={copy.kanbanSnapshot}
      actions={
        <HeaderIconLink
          href={
            boardId
              ? { pathname: "/dashboard/planning/boards", query: { board: boardId } }
              : "/dashboard/planning/boards"
          }
          label={copy.openBoard}
        />
      }
      toolbar={
        data.boards.length ? (
          <Select value={boardId ?? undefined} onValueChange={store}>
            <SelectTrigger
              aria-label={copy.chooseBoard}
              className="h-full min-w-0 flex-1 rounded-none border-0 bg-transparent px-3 text-[11px] font-medium shadow-none hover:bg-muted/40 focus:ring-2 focus:ring-inset"
            >
              <SelectValue placeholder={copy.chooseBoard} />
            </SelectTrigger>
            <SelectContent>
              {data.boards.map((board) => (
                <SelectItem key={board.id} value={board.id} className="text-xs">
                  {board.title}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : (
          <span className="flex items-center px-3 text-[11px] text-muted-foreground">
            {copy.kanbanEmpty}
          </span>
        )
      }
    >
      {!boardId ? (
        <Message>{copy.kanbanEmpty}</Message>
      ) : query.isError ? (
        <Message>{copy.loadFailed}</Message>
      ) : !query.data ? (
        <RowsSkeleton />
      ) : (
        <div className="divide-y">
          {query.data.columns.map((column) => (
            <div
              key={column.id}
              className="flex items-center justify-between gap-2 px-3 py-2 text-xs"
            >
              <span className="flex min-w-0 items-center gap-2">
                <span
                  className="size-1.5 shrink-0 rounded-full bg-muted-foreground"
                  style={column.color ? { backgroundColor: column.color } : undefined}
                />
                <span className="truncate">{column.title}</span>
              </span>
              <strong className="tabular-nums">{column.count}</strong>
            </div>
          ))}
        </div>
      )}
    </Panel>
  );
}

// ---------------------------------------------------------------------------

export function StartPlanningPanels({
  data,
  copy,
  locale,
}: {
  data: HomePlanningSummary;
  copy: HomeCopy;
  locale: string;
}) {
  return (
    <TooltipProvider delayDuration={300}>
      <section
        aria-label={copy.workPlanning}
        className="grid grid-cols-1 gap-px overflow-hidden rounded-md border bg-border lg:grid-cols-3"
      >
        <CalendarPanel data={data} copy={copy} locale={locale} />
        <TasksPanel data={data} copy={copy} locale={locale} />
        <KanbanPanel data={data} copy={copy} />
      </section>
    </TooltipProvider>
  );
}
