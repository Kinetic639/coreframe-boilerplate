import { checkPermission } from "@/lib/utils/permissions";
import type { PermissionSnapshot } from "@/lib/types/permissions";
import {
  MODULE_WAREHOUSE_ACCESS,
  WAREHOUSE_LOCATIONS_READ,
  WAREHOUSE_INVENTORY_READ,
  MODULE_HELPDESK_ACCESS,
  HELPDESK_TICKETS_READ,
  MODULE_PLANNING_ACCESS,
  PLANNING_TASKS_READ,
  PLANNING_NOTES_READ,
  PERMISSION_TOOLS_READ,
} from "@/lib/constants/permissions";
import { MODULE_WAREHOUSE, MODULE_HELPDESK, MODULE_PLANNING } from "@/lib/constants/modules";
import type { ProjectedEvent } from "@/server/audit/types";
import type { PlanningTaskListRow } from "@/server/services/planning-tasks.service";
import type { CalendarEventDTO } from "@/lib/types/planning-calendar";

export interface HomePlanningSummary {
  timeZone: string;
  todayItems: Array<
    CalendarEventDTO & {
      calendarLabel: string;
      calendarColor: string;
    }
  >;
  tasks: PlanningTaskListRow[];
  openCount: number;
  inProgressCount: number;
  board: {
    id: string;
    title: string;
    columns: Array<{ id: string; title: string; color: string | null; count: number }>;
  } | null;
}

export type HomeAction = "tools" | "locations" | "putaway" | "tickets" | "tasks";
export type WidgetResult<T> = { state: "ready"; data: T } | { state: "unavailable" };

/** Same module + leaf permission gates as destination routes. Denies win. */
export function getHomeActions(
  snapshot: PermissionSnapshot,
  modules: string[],
  hasBranch: boolean
): HomeAction[] {
  const allowed = (...permissions: string[]) =>
    permissions.every((p) => checkPermission(snapshot, p));
  const actions: HomeAction[] = [];
  if (allowed(PERMISSION_TOOLS_READ)) actions.push("tools");
  if (
    hasBranch &&
    modules.includes(MODULE_WAREHOUSE) &&
    allowed(MODULE_WAREHOUSE_ACCESS, WAREHOUSE_LOCATIONS_READ)
  )
    actions.push("locations");
  // Zone 5: what waits in the receiving zone, not yet available stock.
  if (
    hasBranch &&
    modules.includes(MODULE_WAREHOUSE) &&
    allowed(MODULE_WAREHOUSE_ACCESS, WAREHOUSE_INVENTORY_READ)
  )
    actions.push("putaway");
  if (
    hasBranch &&
    modules.includes(MODULE_HELPDESK) &&
    allowed(MODULE_HELPDESK_ACCESS, HELPDESK_TICKETS_READ)
  )
    actions.push("tickets");
  if (
    hasBranch &&
    modules.includes(MODULE_PLANNING) &&
    allowed(MODULE_PLANNING_ACCESS, PLANNING_TASKS_READ)
  )
    actions.push("tasks");
  return actions;
}

/** Notes pinned on Start: the planning module and the right to read notes in the branch. */
export function canSeeStartNotes(
  snapshot: PermissionSnapshot,
  modules: string[],
  hasBranch: boolean
) {
  return (
    hasBranch &&
    modules.includes(MODULE_PLANNING) &&
    checkPermission(snapshot, MODULE_PLANNING_ACCESS) &&
    checkPermission(snapshot, PLANNING_NOTES_READ)
  );
}

export const ATTENTION_STATUSES = ["open", "in_progress", "waiting", "waiting_response"];
export const ATTENTION_PRIORITIES = ["high", "urgent"];
export function attentionFilters(branchId: string) {
  return { branchId, status: ATTENTION_STATUSES, priority: ATTENTION_PRIORITIES };
}
/** The tickets list's address for the same scope (its own filter params). */
export function ticketListQuery(branchId: string) {
  return {
    oddzial: branchId,
    status: ATTENTION_STATUSES.join(","),
    priorytet: ATTENTION_PRIORITIES.join(","),
    sort: "updated_at",
    direction: "desc",
  };
}
/** Routine sign-ins say nothing about work and would crowd out real activity. */
const ROUTINE_ACTIVITY = new Set(["auth.login"]);
/** Bounded personal preview, not a complete branch activity feed. */
export function activityForBranch(events: ProjectedEvent[], branchId: string | null) {
  return events
    .filter((event) => !ROUTINE_ACTIVITY.has(event.action_key))
    .filter((event) => event.branch_id === null || event.branch_id === branchId)
    .slice(0, 5);
}
export function formatActivityDate(value: string, locale: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat(locale, {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Europe/Warsaw",
  }).format(date);
}
export function formatRefreshTime(value: string, locale: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat(locale, {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    timeZone: "Europe/Warsaw",
  }).format(date);
}
/** Optional widgets fail independently; never expose service/SQL errors. */
export async function readWidget<T>(
  read: () => Promise<{ success: true; data: T } | { success: false; error: string }>
): Promise<WidgetResult<T>> {
  try {
    const result = await read();
    return result.success ? { state: "ready", data: result.data } : { state: "unavailable" };
  } catch {
    return { state: "unavailable" };
  }
}
