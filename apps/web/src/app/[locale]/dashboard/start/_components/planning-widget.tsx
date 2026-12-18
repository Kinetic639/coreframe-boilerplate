import { ArrowUpRight, CalendarDays, Columns3, ListTodo } from "lucide-react";
import { Link } from "@/i18n/navigation";
import { Card } from "@/components/ui/card";
import {
  LOOK_EDGE,
  LOOK_HOVER_TEXT,
  NoteLookIcon,
  lookAccent,
  lookHoverStyle,
} from "@/components/planning/notes/note-look";
import { cn } from "@/utils";
import { taskLook } from "@/lib/planning/note-look";
import { PanelIconLink } from "./panel-icon-link";
import type { ComponentProps, CSSProperties } from "react";
import type { HomeCopy } from "../_lib/copy";
import type { HomePlanningSummary, WidgetResult } from "../_lib/model";

type AppHref = ComponentProps<typeof Link>["href"];

function eventHref(item: HomePlanningSummary["todayItems"][number]): AppHref {
  if (item.sourceType === "planning_task")
    return {
      pathname: "/dashboard/planning/tasks/[taskId]",
      params: { taskId: item.sourceId },
    };
  if (item.sourceType === "helpdesk_ticket")
    return {
      pathname: "/dashboard/help-desk/tickets/[ticketId]",
      params: { ticketId: item.sourceId },
    };
  if (item.sourceType === "kanban_card" && typeof item.metadata.boardId === "string")
    return {
      pathname: "/dashboard/planning/boards",
      query: { board: item.metadata.boardId },
    };
  return "/dashboard/planning";
}

function eventTime(
  item: HomePlanningSummary["todayItems"][number],
  locale: string,
  timeZone: string,
  allDay: string
) {
  if (!item.startAt) return allDay;
  return new Intl.DateTimeFormat(locale, {
    hour: "2-digit",
    minute: "2-digit",
    timeZone,
  }).format(new Date(item.startAt));
}

function calendarEdgeStyle(color: string): CSSProperties | undefined {
  return /^#[0-9a-f]{6}$/i.test(color) ? { background: color } : undefined;
}

function PanelHeader({
  icon: Icon,
  title,
  href,
  openLabel,
}: {
  icon: typeof CalendarDays;
  title: string;
  href: AppHref;
  openLabel: string;
}) {
  return (
    <div className="flex items-center gap-2 border-b px-3 py-2">
      <Icon aria-hidden="true" className="size-3.5 text-muted-foreground" />
      <h2 className="text-xs font-semibold uppercase tracking-wide">{title}</h2>
      <PanelIconLink href={href} label={openLabel}>
        <ArrowUpRight className="size-3.5" />
      </PanelIconLink>
    </div>
  );
}

export async function PlanningWidget({
  resultPromise,
  copy,
  locale,
}: {
  resultPromise: Promise<WidgetResult<HomePlanningSummary>>;
  copy: HomeCopy;
  locale: string;
}) {
  const result = await resultPromise;
  if (result.state !== "ready") return null;
  const data = result.data;
  return (
    <section
      aria-label={copy.workPlanning}
      className="grid grid-cols-1 gap-px overflow-hidden rounded-md border bg-border lg:grid-cols-3"
    >
      <Card className="rounded-none border-0 shadow-none">
        <PanelHeader
          icon={CalendarDays}
          title={copy.today}
          href="/dashboard/planning"
          openLabel={copy.openCalendar}
        />
        <div className="divide-y">
          {data.todayItems.length ? (
            data.todayItems.map((item) => {
              const look = taskLook({
                icon: typeof item.metadata?.lookIcon === "string" ? item.metadata.lookIcon : null,
                color:
                  typeof item.metadata?.lookColor === "string" ? item.metadata.lookColor : null,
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
                    style={calendarEdgeStyle(item.calendarColor)}
                  />
                  <span className="whitespace-nowrap tabular-nums text-muted-foreground">
                    {eventTime(item, locale, data.timeZone, copy.allDay)}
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
            })
          ) : (
            <p className="px-3 py-3 text-xs text-muted-foreground">{copy.todayEmpty}</p>
          )}
        </div>
      </Card>

      <Card className="rounded-none border-0 shadow-none">
        <PanelHeader
          icon={ListTodo}
          title={copy.tasks}
          href="/dashboard/planning/tasks"
          openLabel={copy.openTasks}
        />
        <div className="divide-y">
          {data.tasks.length ? (
            data.tasks.map((task) => {
              const look = taskLook(task);
              return (
                <Link
                  key={task.id}
                  href={{
                    pathname: "/dashboard/planning/tasks/[taskId]",
                    params: { taskId: task.id },
                  }}
                  className={cn(
                    "group relative flex items-center justify-between gap-2 px-3 py-2 text-xs transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                    look ? LOOK_HOVER_TEXT : "hover:text-primary"
                  )}
                  style={lookHoverStyle(look)}
                >
                  {look ? (
                    <span aria-hidden="true" className={LOOK_EDGE} style={lookAccent(look)} />
                  ) : null}
                  <span className="flex min-w-0 items-center gap-1.5">
                    {look ? <NoteLookIcon look={look} className="size-3.5" /> : null}
                    <span className="truncate font-medium">{task.title}</span>
                  </span>
                  <span className="shrink-0 text-[10px] text-muted-foreground">
                    {task.task_number}
                  </span>
                </Link>
              );
            })
          ) : (
            <p className="px-3 py-3 text-xs text-muted-foreground">{copy.taskListEmpty}</p>
          )}
        </div>
      </Card>

      <Card className="rounded-none border-0 shadow-none">
        <PanelHeader
          icon={Columns3}
          title={copy.kanbanSnapshot}
          href={
            data.board
              ? { pathname: "/dashboard/planning/boards", query: { board: data.board.id } }
              : "/dashboard/planning/boards"
          }
          openLabel={copy.openBoard}
        />
        {data.board ? (
          <>
            <p className="truncate border-b px-3 py-2 text-xs font-medium">{data.board.title}</p>
            <div className="divide-y">
              {data.board.columns.slice(0, 5).map((column) => (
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
          </>
        ) : (
          <p className="px-3 py-3 text-xs text-muted-foreground">{copy.kanbanEmpty}</p>
        )}
      </Card>
    </section>
  );
}
