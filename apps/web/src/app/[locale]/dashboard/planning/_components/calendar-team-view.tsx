"use client";

import { useMemo } from "react";
import { useLocale, useTranslations } from "next-intl";
import { format, isToday } from "date-fns";
import { pl, enUS } from "date-fns/locale";
import { CalendarOff, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { SchedulerTeamViewContext } from "@/components/primitives/scheduler";
import type { PlanningAbsence } from "@/lib/types/planning-absences";
import {
  buildTeamRows,
  dayKey,
  eventHoursOnDay,
  formatHours,
  loadRatio,
  UNASSIGNED_ROW_ID,
  type TeamMember,
} from "../_lib/team-workload";

const MAX_CHIPS = 3;

interface CalendarTeamViewProps {
  context: SchedulerTeamViewContext;
  members: TeamMember[];
  absences: PlanningAbsence[];
  currentUserId: string;
  canManageAbsences: boolean;
  onAddAbsence: (userId: string, day: string) => void;
  onOpenAbsence: (absence: PlanningAbsence) => void;
  /** Hours of a working day (the capacity of a cell). */
  dailyCapacity?: number;
  /** Working weekdays (0 = Sunday). */
  workingDays?: number[];
}

function initials(name: string) {
  const parts = name.split(/[\s@.]+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "") + (parts[1]?.[0] ?? "")).toUpperCase() || "?";
}

function barColor(ratio: number | null) {
  if (ratio === null) return "bg-muted";
  if (ratio > 1) return "bg-red-500";
  if (ratio >= 0.85) return "bg-amber-500";
  return "bg-emerald-500";
}

export function CalendarTeamView({
  context,
  members,
  absences,
  currentUserId,
  canManageAbsences,
  onAddAbsence,
  onOpenAbsence,
  dailyCapacity,
  workingDays,
}: CalendarTeamViewProps) {
  const t = useTranslations("modules.planning.calendar");
  const locale = useLocale();
  const dateLocale = locale === "pl" ? pl : enUS;

  const holidays = useMemo(() => {
    const map = new Map<string, string>();
    if (!context.showBackgroundEvents) return map;
    for (const bg of context.backgroundEvents) {
      if (bg.type === "holiday") map.set(dayKey(new Date(bg.start)), bg.title);
    }
    return map;
  }, [context.backgroundEvents, context.showBackgroundEvents]);

  const rows = useMemo(
    () =>
      buildTeamRows({
        members,
        events: context.events,
        absences,
        days: context.days,
        holidays: new Set(holidays.keys()),
        firstUserId: currentUserId,
        dailyCapacity,
        workingDays,
      }),
    [
      members,
      context.events,
      context.days,
      absences,
      holidays,
      currentUserId,
      dailyCapacity,
      workingDays,
    ]
  );

  const columns = `minmax(180px, 220px) repeat(${context.days.length}, minmax(120px, 1fr))`;

  return (
    <div className="bg-background h-full overflow-auto" data-testid="calendar-team-view">
      <div className="min-w-max">
        {/* Header: days */}
        <div
          className="bg-muted/50 sticky top-0 z-20 grid border-b"
          style={{ gridTemplateColumns: columns }}
        >
          <div className="text-muted-foreground bg-muted/50 sticky left-0 z-10 flex items-center px-4 py-3 text-[11px] font-bold uppercase tracking-wider">
            {t("team.person")}
          </div>
          {context.days.map((date) => {
            const key = dayKey(date);
            const holiday = holidays.get(key);
            return (
              <div
                key={key}
                className={`border-l px-3 py-2 text-[11px] font-bold uppercase tracking-wider ${
                  isToday(date) ? "text-primary" : "text-muted-foreground"
                } ${holiday ? "bg-rose-50/60 dark:bg-rose-950/20" : ""}`}
              >
                <div>{format(date, "EEEEEE d.MM", { locale: dateLocale })}</div>
                {holiday && (
                  <div
                    className="truncate text-[10px] font-semibold normal-case tracking-normal text-rose-600 dark:text-rose-400"
                    title={holiday}
                  >
                    {holiday}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {rows.length === 0 && (
          <div className="text-muted-foreground p-10 text-center text-sm">{t("team.empty")}</div>
        )}

        {rows.map((row) => {
          const unassigned = row.userId === UNASSIGNED_ROW_ID;
          const name = unassigned ? t("team.unassigned") : row.name;
          const canAdd = !unassigned && (canManageAbsences || row.userId === currentUserId);
          return (
            <div
              key={row.userId}
              className="group/row grid border-b"
              style={{ gridTemplateColumns: columns }}
              data-team-row={row.userId}
            >
              {/* Person */}
              <div className="bg-background sticky left-0 z-10 flex items-center gap-3 px-4 py-3">
                <div
                  className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-bold ${
                    unassigned ? "bg-muted text-muted-foreground" : "bg-primary/15 text-primary"
                  }`}
                  aria-hidden
                >
                  {unassigned ? "–" : initials(name)}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-semibold">{name}</div>
                  {!unassigned && (
                    <div className="text-muted-foreground text-xs tabular-nums">
                      {t("team.weekLoad", {
                        hours: formatHours(row.totalHours, locale),
                        capacity: formatHours(row.totalCapacity, locale),
                      })}
                    </div>
                  )}
                </div>
                {canAdd && (
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    className="h-7 w-7 shrink-0 opacity-0 transition-opacity focus-visible:opacity-100 group-hover/row:opacity-100"
                    title={t("absences.add")}
                    aria-label={t("absences.addFor", { name })}
                    onClick={() => onAddAbsence(row.userId, dayKey(context.days[0]))}
                  >
                    <CalendarOff className="h-4 w-4" />
                  </Button>
                )}
              </div>

              {/* Days */}
              {row.cells.map((cell, index) => {
                const ratio = loadRatio(cell);
                const absence = cell.absence;
                const previous = index > 0 ? row.cells[index - 1].absence : null;
                // The absence's label shows on the first day of it in this week.
                const absenceStartsHere = absence && previous?.id !== absence.id;
                const hidden = Math.max(0, cell.events.length - MAX_CHIPS);
                return (
                  <div
                    key={cell.day}
                    className={`relative flex min-h-[96px] flex-col gap-1 border-l p-1.5 ${
                      holidays.has(cell.day) ? "bg-rose-50/40 dark:bg-rose-950/10" : ""
                    }`}
                    onClick={(event) => {
                      if (event.target === event.currentTarget) context.onCellClick(cell.date);
                    }}
                  >
                    {absence && (
                      <button
                        type="button"
                        onClick={() => onOpenAbsence(absence)}
                        className={`flex w-full items-center gap-1 truncate rounded border border-dashed px-1.5 py-1 text-left text-[11px] font-medium ${
                          absence.status === "approved"
                            ? "border-slate-300 bg-[repeating-linear-gradient(135deg,transparent,transparent_6px,rgba(100,116,139,0.12)_6px,rgba(100,116,139,0.12)_12px)] text-slate-600 dark:border-slate-600 dark:text-slate-300"
                            : "border-amber-300 bg-amber-50/70 text-amber-700 dark:border-amber-700 dark:bg-amber-950/30 dark:text-amber-300"
                        }`}
                        title={`${t(`absences.kinds.${absence.kind}`)} · ${
                          absence.status === "approved"
                            ? t("absences.approved")
                            : t("absences.requested")
                        }`}
                      >
                        <span className="truncate">
                          {absenceStartsHere
                            ? `${t(`absences.kinds.${absence.kind}`)} · ${
                                absence.status === "approved"
                                  ? t("absences.approved")
                                  : t("absences.requested")
                              }`
                            : t(`absences.kinds.${absence.kind}`)}
                        </span>
                      </button>
                    )}

                    {cell.events.slice(0, MAX_CHIPS).map((event) => {
                      const eventHours = eventHoursOnDay(event, cell.date);
                      return (
                        <button
                          key={event.id}
                          type="button"
                          onClick={() => context.onSelectEvent(event)}
                          className={`flex w-full items-center justify-between gap-1 rounded px-1.5 py-1 text-left text-[11px] font-medium hover:brightness-95 ${
                            event.isCompleted ? "opacity-60 line-through" : ""
                          }`}
                          style={{
                            backgroundColor: `${event.color ?? "#10b981"}22`,
                            color: event.color ?? undefined,
                          }}
                          title={event.title}
                        >
                          <span className="text-foreground truncate">{event.title}</span>
                          {eventHours > 0 && (
                            <span className="shrink-0 tabular-nums opacity-80">
                              {formatHours(eventHours, locale)} h
                            </span>
                          )}
                        </button>
                      );
                    })}
                    {hidden > 0 && (
                      <span className="text-muted-foreground px-1.5 text-[11px]">
                        {t("team.more", { count: hidden })}
                      </span>
                    )}

                    {!unassigned && (
                      <div className="mt-auto space-y-0.5 pt-1">
                        <div
                          className={`text-right text-[10px] tabular-nums ${
                            ratio !== null && ratio > 1
                              ? "font-semibold text-red-600"
                              : "text-muted-foreground"
                          }`}
                        >
                          {formatHours(cell.hours, locale)} / {formatHours(cell.capacity, locale)} h
                        </div>
                        <div className="bg-muted h-1 overflow-hidden rounded-full">
                          <div
                            className={`h-full rounded-full ${barColor(ratio)}`}
                            style={{
                              width: `${Math.min(100, Math.round((ratio === null ? 0 : Math.min(ratio, 1)) * 100))}%`,
                            }}
                          />
                        </div>
                      </div>
                    )}

                    {canAdd && !absence && (
                      <button
                        type="button"
                        className="text-muted-foreground hover:text-foreground absolute right-1 top-1 hidden rounded p-0.5 group-hover/row:block"
                        title={t("absences.add")}
                        aria-label={t("absences.addFor", { name })}
                        onClick={() => onAddAbsence(row.userId, cell.day)}
                      >
                        <Plus className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>
    </div>
  );
}
