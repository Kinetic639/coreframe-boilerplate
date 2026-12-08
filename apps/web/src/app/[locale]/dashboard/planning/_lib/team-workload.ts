import { addDays, format, startOfDay } from "date-fns";
import type { CalendarEvent } from "@/components/primitives/scheduler";
import { eventIntersectsDay } from "@/components/primitives/scheduler/scheduler-utils";
import type { PlanningAbsence } from "@/lib/types/planning-absences";

/** Working hours a person has on an ordinary working day. */
export const DEFAULT_DAILY_CAPACITY_HOURS = 8;
/** Items a source puts on one person (others, like meetings, have no assignee). */
const PERSON_SOURCE_TYPES = new Set(["planning_task", "kanban_card", "helpdesk_ticket"]);
export const UNASSIGNED_ROW_ID = "__unassigned__";

export interface TeamMember {
  user_id: string;
  name: string | null;
  email: string | null;
}

export interface TeamCell {
  /** yyyy-MM-dd */
  day: string;
  date: Date;
  events: CalendarEvent[];
  /** Planned hours: timed items only (a deadline without a time has no length). */
  hours: number;
  /** Hours the person can work that day: 0 on weekends, holidays and absences. */
  capacity: number;
  absence: PlanningAbsence | null;
}

export interface TeamRow {
  userId: string;
  name: string;
  email: string | null;
  cells: TeamCell[];
  totalHours: number;
  totalCapacity: number;
}

export function dayKey(date: Date): string {
  return format(date, "yyyy-MM-dd");
}

/** Hours of an item that fall on a day (0 for all-day items and deadlines). */
export function eventHoursOnDay(event: CalendarEvent, day: Date): number {
  if (event.allDay || event.displayMode === "deadline") return 0;
  const dayStart = startOfDay(day).getTime();
  const dayEnd = addDays(startOfDay(day), 1).getTime();
  const start = Math.max(new Date(event.start).getTime(), dayStart);
  const end = Math.min(new Date(event.end).getTime(), dayEnd);
  return end > start ? (end - start) / 3_600_000 : 0;
}

/**
 * The people an item is on: its assignee (tasks, cards, tickets; null when
 * nobody is assigned) or an event's attendees. undefined for items on nobody.
 */
function peopleOf(event: CalendarEvent): Array<string | null> | undefined {
  if (event.sourceType === "native_event") {
    const attendees = event.metadata?.attendeeIds;
    return Array.isArray(attendees) && attendees.length > 0
      ? attendees.filter((id): id is string => typeof id === "string")
      : undefined;
  }
  if (!PERSON_SOURCE_TYPES.has(event.sourceType ?? "")) return undefined;
  const assignee = event.metadata?.assignedTo;
  return [typeof assignee === "string" && assignee.length > 0 ? assignee : null];
}

function displayName(member: TeamMember): string {
  return member.name || member.email || "—";
}

/** The absence that covers a day for a person (approved ones first). */
function absenceOn(absences: PlanningAbsence[], userId: string, day: string) {
  let found: PlanningAbsence | null = null;
  for (const absence of absences) {
    if (absence.userId !== userId || absence.startDate > day || absence.endDate < day) continue;
    if (absence.status === "approved") return absence;
    found ??= absence;
  }
  return found;
}

/**
 * One row per person (and one for items nobody is assigned to, when there are
 * any), with the items, planned hours and capacity of each shown day.
 */
export function buildTeamRows(input: {
  members: TeamMember[];
  events: CalendarEvent[];
  absences: PlanningAbsence[];
  days: Date[];
  /** yyyy-MM-dd of days off for everyone (public holidays). */
  holidays: Set<string>;
  dailyCapacity?: number;
  /** Working weekdays (0 = Sunday); Monday–Friday by default. */
  workingDays?: number[];
  /** Shown first (the viewer). */
  firstUserId?: string | null;
}): TeamRow[] {
  const dailyCapacity = input.dailyCapacity ?? DEFAULT_DAILY_CAPACITY_HOURS;
  const workingDays = new Set(input.workingDays ?? [1, 2, 3, 4, 5]);
  const memberIds = new Set(input.members.map((member) => member.user_id));
  const byPerson = new Map<string, CalendarEvent[]>();
  for (const event of input.events) {
    const people = peopleOf(event);
    if (!people) continue;
    const keys = new Set(
      people.map((person) => (person && memberIds.has(person) ? person : UNASSIGNED_ROW_ID))
    );
    for (const key of keys) {
      const list = byPerson.get(key);
      if (list) list.push(event);
      else byPerson.set(key, [event]);
    }
  }

  const buildRow = (userId: string, name: string, email: string | null): TeamRow => {
    const personEvents = byPerson.get(userId) ?? [];
    const cells = input.days.map((date): TeamCell => {
      const day = dayKey(date);
      const events = personEvents
        .filter((event) => eventIntersectsDay(event, date))
        .sort((left, right) => new Date(left.start).getTime() - new Date(right.start).getTime());
      const hours = events.reduce((sum, event) => sum + eventHoursOnDay(event, date), 0);
      const absence = userId === UNASSIGNED_ROW_ID ? null : absenceOn(input.absences, userId, day);
      const dayOff =
        !workingDays.has(date.getDay()) ||
        input.holidays.has(day) ||
        absence?.status === "approved";
      return {
        day,
        date,
        events,
        hours,
        capacity: userId === UNASSIGNED_ROW_ID || dayOff ? 0 : dailyCapacity,
        absence,
      };
    });
    return {
      userId,
      name,
      email,
      cells,
      totalHours: cells.reduce((sum, cell) => sum + cell.hours, 0),
      totalCapacity: cells.reduce((sum, cell) => sum + cell.capacity, 0),
    };
  };

  const rows = [...input.members]
    .sort((left, right) => {
      if (left.user_id === input.firstUserId) return -1;
      if (right.user_id === input.firstUserId) return 1;
      return displayName(left).localeCompare(displayName(right), "pl");
    })
    .map((member) => buildRow(member.user_id, displayName(member), member.email));

  if (byPerson.has(UNASSIGNED_ROW_ID)) rows.push(buildRow(UNASSIGNED_ROW_ID, "", null));
  return rows;
}

/** 0–1+ share of the capacity a day's plan takes; null when there is no capacity. */
export function loadRatio(cell: Pick<TeamCell, "hours" | "capacity">): number | null {
  if (cell.capacity <= 0) return cell.hours > 0 ? Infinity : null;
  return cell.hours / cell.capacity;
}

/** "5,5" style hours (one decimal, without a trailing ",0"). */
export function formatHours(hours: number, locale: string): string {
  return new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(hours);
}
