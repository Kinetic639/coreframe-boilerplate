import "server-only";
import { compactRichInput } from "@repo/rich-text/rich-text-utils";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { KanbanRecurrence } from "@/lib/types/kanban";
import type { DataViewListParams, PaginatedResult } from "@/lib/data-view/types";
import type {
  TaskStatus,
  TaskPriority,
  TaskListFilters,
  CreateTaskInput,
  UpdateTaskInput,
  AssignTaskInput,
} from "@/lib/validations/planning";
import { getSignedAvatarUrls } from "@/server/storage/avatar-signed-url";
import { personProfilePath } from "@/lib/object-links";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface PlanningTaskListRow {
  id: string;
  organization_id: string;
  task_number: string;
  title: string;
  status: TaskStatus;
  priority: TaskPriority;
  branch_id: string | null;
  /** Board the task sits on; null when it is in the author's inbox or on no board. */
  board_id: string | null;
  column_id: string | null;
  board_position: number;
  /** In its author's private inbox (visible only to the author). */
  is_inbox: boolean;
  /** The board's and the column's titles (list rows only; null otherwise). */
  board_title?: string | null;
  /**
   * Only its author sees it: in the inbox, or on a private board shared with
   * nobody (list rows only).
   */
  is_private?: boolean;
  column_title?: string | null;
  assigned_to: string | null;
  assignee_name: string | null;
  assignee_email: string | null;
  assignee_avatar_url: string | null;
  assignee_profile_href: string | null;
  created_by: string;
  creator_name: string | null;
  creator_email: string | null;
  due_at: string | null;
  started_at: string | null;
  completed_at: string | null;
  cancelled_at: string | null;
  created_at: string;
  updated_at: string;
  icon: string | null;
  color: string | null;
}

export interface PlanningTaskActivity {
  id: string;
  organization_id: string;
  task_id: string;
  activity_type: string;
  actor_id: string | null;
  actor_name: string | null;
  message: string | null;
  metadata: Record<string, unknown> | null;
  created_at: string;
}

export interface PlanningTaskDetail extends PlanningTaskListRow {
  description_plain: string | null;
  description_rich: unknown | null;
  updated_by: string | null;
  deleted_at: string | null;
  activity: PlanningTaskActivity[];
}

export interface TaskCalendarRow {
  id: string;
  task_number: string;
  title: string;
  due_at: string | null;
  due_has_time: boolean | null;
  due_date: string | null;
  calendar_all_day: boolean | null;
  calendar_start_date: string | null;
  calendar_end_date: string | null;
  calendar_start_at: string | null;
  calendar_end_at: string | null;
  calendar_timezone: string | null;
  status: TaskStatus;
  priority: TaskPriority;
  assigned_to: string | null;
  /** Read only for repeating tasks (the calendar draws their next occurrences). */
  recurrence?: KanbanRecurrence | null;
  icon?: string | null;
  color?: string | null;
}

export type ServiceResult<T> = { success: true; data: T } | { success: false; error: string };
export interface CalendarListParams {
  rangeStart: string;
  rangeEnd: string;
  rangeStartIso: string;
  rangeEndIso: string;
  /** false: only the unscheduled pool (no items in the range). */
  includeScheduled?: boolean;
  includeUnscheduled: boolean;
  unscheduledLimit: number;
  unscheduledSearch?: string;
}
export interface CalendarListResult<T> {
  scheduled: T[];
  unscheduled: T[];
  hasMoreUnscheduled: boolean;
  /** Repeating tasks whose current occurrence is on or before the range end. */
  recurring?: T[];
}

const TASK_CALENDAR_FIELDS =
  "id, task_number, title, due_at, due_has_time, due_date, calendar_all_day, calendar_start_date, calendar_end_date, calendar_start_at, calendar_end_at, calendar_timezone, status, priority, assigned_to, icon, color";

/** Repeating series read for one calendar range, at most. */
export const CALENDAR_RECURRING_LIMIT = 200;
type DataViewFilterValue = string | string[] | boolean | null | undefined;

const SORTABLE_TASK_FIELDS = new Set([
  "task_number",
  "title",
  "status",
  "priority",
  "branch_id",
  "assigned_to",
  "due_at",
  "started_at",
  "completed_at",
  "cancelled_at",
  "created_at",
  "updated_at",
]);

const AVATAR_SIGN_TIMEOUT_MS = 2_000;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * A board only its owner sees: private and shared with nobody. A private board
 * shared with people counts as shared (its tasks are not marked private).
 */
function isUnsharedPrivateBoard(board: unknown): boolean {
  const row = (Array.isArray(board) ? board[0] : board) as
    | { visibility?: string; shares?: unknown }
    | null
    | undefined;
  if (row?.visibility !== "private") return false;
  const shares = Array.isArray(row.shares) ? row.shares[0] : row.shares;
  const count = (shares as { count?: number } | null | undefined)?.count;
  return !(typeof count === "number" && count > 0);
}

function displayName(
  firstName: string | null,
  lastName: string | null,
  email: string | null
): string | null {
  const name = [firstName, lastName].filter(Boolean).join(" ").trim();
  return name || email || null;
}

function memberProfileHref(userId: string): string {
  return personProfilePath(userId);
}

async function batchSignAvatarUrls(
  entries: Array<{ userId: string; avatarPath: string }>
): Promise<Map<string, string>> {
  if (entries.length === 0) return new Map();

  // Signed in one storage call and reused across requests (see getSignedAvatarUrls).
  const sign = () => getSignedAvatarUrls(entries);

  const timeout = new Promise<Map<string, string>>((resolve) => {
    setTimeout(() => resolve(new Map()), AVATAR_SIGN_TIMEOUT_MS);
  });

  return Promise.race([sign(), timeout]);
}

function resolveAvatarUrl(
  userId: string | null,
  avatarUrl: string | null,
  avatarPath: string | null,
  signedUrls: Map<string, string>
): string | null {
  if (userId && avatarPath?.startsWith(`${userId}/`)) {
    return signedUrls.get(userId) ?? avatarUrl;
  }
  return avatarUrl;
}

function collectAvatarSignEntries(rows: any[]): Array<{ userId: string; avatarPath: string }> {
  const entries = new Map<string, string>();

  rows.forEach((row) => {
    const assignee = Array.isArray(row.assignee) ? row.assignee[0] : row.assignee;
    const userId = row.assigned_to as string | null;
    const avatarPath = assignee?.avatar_path as string | null | undefined;

    if (userId && avatarPath?.startsWith(`${userId}/`)) entries.set(userId, avatarPath);
  });

  return Array.from(entries, ([userId, avatarPath]) => ({ userId, avatarPath }));
}

// Board placement columns (board_id, column_id, board_position, is_inbox) are
// not selected yet: they come with migration 20261115130000 and are read once
// the board view uses them (phase 2). Until then rows map them to defaults.
function mapTaskRow(row: any, signedAvatarUrls: Map<string, string>): PlanningTaskListRow {
  const assignee = Array.isArray(row.assignee) ? row.assignee[0] : row.assignee;
  const creator = Array.isArray(row.creator) ? row.creator[0] : row.creator;
  const assignedTo = row.assigned_to ?? null;

  return {
    id: row.id,
    organization_id: row.organization_id,
    task_number: row.task_number,
    title: row.title,
    status: row.status as TaskStatus,
    priority: row.priority as TaskPriority,
    branch_id: row.branch_id ?? null,
    board_id: row.board_id ?? null,
    column_id: row.column_id ?? null,
    board_position: row.board_position ?? 0,
    is_inbox: row.is_inbox ?? false,
    board_title: (Array.isArray(row.board) ? row.board[0] : row.board)?.title ?? null,
    is_private: Boolean(row.is_inbox) || isUnsharedPrivateBoard(row.board),
    column_title:
      (Array.isArray(row.board_column) ? row.board_column[0] : row.board_column)?.title ?? null,
    assigned_to: assignedTo,
    assignee_name: assignee
      ? displayName(assignee.first_name, assignee.last_name, assignee.email)
      : null,
    assignee_email: assignee?.email ?? null,
    assignee_avatar_url: assignee
      ? resolveAvatarUrl(
          assignedTo,
          assignee.avatar_url ?? null,
          assignee.avatar_path ?? null,
          signedAvatarUrls
        )
      : null,
    assignee_profile_href: assignedTo ? memberProfileHref(assignedTo) : null,
    created_by: row.created_by,
    creator_name: creator
      ? displayName(creator.first_name, creator.last_name, creator.email)
      : null,
    creator_email: creator?.email ?? null,
    due_at: row.due_at ?? null,
    started_at: row.started_at ?? null,
    completed_at: row.completed_at ?? null,
    cancelled_at: row.cancelled_at ?? null,
    created_at: row.created_at,
    updated_at: row.updated_at,
    icon: row.icon ?? null,
    color: row.color ?? null,
  };
}

function stringArrayFilter(value: DataViewFilterValue): string[] | undefined {
  if (Array.isArray(value)) return value.filter((item): item is string => Boolean(item));
  if (typeof value === "string" && value) return [value];
  return undefined;
}

function nullableStringFilter(value: DataViewFilterValue): string | null | undefined {
  if (value === null) return null;
  if (typeof value === "string" && value) return value;
  return undefined;
}

function normalizeFilters(params: DataViewListParams, filters: TaskListFilters): TaskListFilters {
  const rawFilters = params.filters ?? {};
  return {
    search: filters.search ?? params.search?.trim() ?? undefined,
    status: filters.status ?? (stringArrayFilter(rawFilters.status) as TaskStatus[] | undefined),
    priority:
      filters.priority ?? (stringArrayFilter(rawFilters.priority) as TaskPriority[] | undefined),
    branch_id: filters.branch_id ?? nullableStringFilter(rawFilters.branch_id),
    branch_id_or_global: filters.branch_id_or_global,
    assigned_to: filters.assigned_to ?? nullableStringFilter(rawFilters.assigned_to),
    assignees: filters.assignees?.filter(looksLikeUuid),
    unassigned: filters.unassigned,
    branch_ids: filters.branch_ids?.filter(looksLikeUuid),
    org_wide: filters.org_wide,
    board_ids: filters.board_ids?.filter(looksLikeUuid),
    task_ids: filters.task_ids?.filter(looksLikeUuid),
    no_board: filters.no_board,
    visibility: filters.visibility,
    due_from: filters.due_from,
    due_to: filters.due_to,
  };
}

function resolveSortField(field: string | null | undefined): string {
  return field && SORTABLE_TASK_FIELDS.has(field) ? field : "created_at";
}

function looksLikeUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

async function insertActivity(
  supabase: SupabaseClient,
  orgId: string,
  taskId: string,
  actorId: string,
  activityType: string,
  message: string,
  metadata: Record<string, unknown> | null = null,
  branchId: string | null = null
): Promise<ServiceResult<void>> {
  const { error } = await supabase.from("planning_task_activity").insert({
    organization_id: orgId,
    task_id: taskId,
    activity_type: activityType,
    actor_id: actorId,
    message,
    metadata,
    branch_id: branchId,
  });
  if (error) return { success: false, error: error.message };
  return { success: true, data: undefined };
}

async function assertBranchBelongsToOrg(
  supabase: SupabaseClient,
  orgId: string,
  branchId: string | null | undefined
): Promise<ServiceResult<void>> {
  if (!branchId) return { success: true, data: undefined };

  const { data, error } = await supabase
    .from("branches")
    .select("id")
    .eq("id", branchId)
    .eq("organization_id", orgId)
    .is("deleted_at", null)
    .maybeSingle();

  if (error) return { success: false, error: error.message };
  if (!data) return { success: false, error: "Branch does not belong to this organization" };
  return { success: true, data: undefined };
}

async function assertUserIsActiveOrgMember(
  supabase: SupabaseClient,
  orgId: string,
  userId: string | null | undefined
): Promise<ServiceResult<void>> {
  if (!userId) return { success: true, data: undefined };

  const { data, error } = await supabase
    .from("organization_members")
    .select("user_id")
    .eq("organization_id", orgId)
    .eq("user_id", userId)
    .eq("status", "active")
    .is("deleted_at", null)
    .maybeSingle();

  if (error) return { success: false, error: error.message };
  if (!data) return { success: false, error: "Assignee is not an active organization member" };
  return { success: true, data: undefined };
}

// ---------------------------------------------------------------------------
// Service
// ---------------------------------------------------------------------------

export const PlanningTasksService = {
  // ── List for DataView ────────────────────────────────────────────────────

  async listForDataView(
    supabase: SupabaseClient,
    orgId: string,
    params: DataViewListParams,
    filters: TaskListFilters = {}
  ): Promise<ServiceResult<PaginatedResult<PlanningTaskListRow>>> {
    try {
      const page = params.page ?? 1;
      const pageSize = params.pageSize ?? 20;
      const offset = (page - 1) * pageSize;
      const resolvedFilters = normalizeFilters(params, filters);
      if (
        resolvedFilters.branch_id_or_global &&
        !looksLikeUuid(resolvedFilters.branch_id_or_global)
      ) {
        return { success: false, error: "Invalid branch scope" };
      }

      let query = supabase
        .from("planning_tasks")
        .select(
          `id, organization_id, task_number, title, status, priority,
           branch_id, board_id, column_id, is_inbox,
           assigned_to, due_at, started_at, completed_at, cancelled_at,
           created_by, created_at, updated_at, icon, color,
           board:planning_kanban_boards!board_id(title, visibility, shares:planning_kanban_board_members(count)),
           board_column:planning_kanban_columns!column_id(title),
           assignee:users!assigned_to(first_name, last_name, email, avatar_url, avatar_path),
           creator:users!created_by(first_name, last_name, email)`,
          { count: "exact" }
        )
        .eq("organization_id", orgId)
        .is("deleted_at", null);

      if (resolvedFilters.task_ids) {
        if (!resolvedFilters.task_ids.length) {
          return { success: true, data: { rows: [], totalCount: 0, page, pageSize } };
        }
        query = query.in("id", resolvedFilters.task_ids);
      }
      if (resolvedFilters.status?.length) query = query.in("status", resolvedFilters.status);
      if (resolvedFilters.priority?.length) query = query.in("priority", resolvedFilters.priority);
      if (resolvedFilters.branch_id !== undefined) {
        if (resolvedFilters.branch_id === null) query = query.is("branch_id", null);
        else query = query.eq("branch_id", resolvedFilters.branch_id);
      }
      if (resolvedFilters.branch_id_or_global) {
        query = query.or(`branch_id.is.null,branch_id.eq.${resolvedFilters.branch_id_or_global}`);
      }
      if (resolvedFilters.assigned_to !== undefined) {
        if (resolvedFilters.assigned_to === null) query = query.is("assigned_to", null);
        else query = query.eq("assigned_to", resolvedFilters.assigned_to);
      }
      const assignees = resolvedFilters.assignees ?? [];
      if (resolvedFilters.unassigned && assignees.length) {
        query = query.or(`assigned_to.is.null,assigned_to.in.(${assignees.join(",")})`);
      } else if (resolvedFilters.unassigned) {
        query = query.is("assigned_to", null);
      } else if (assignees.length) {
        query = query.in("assigned_to", assignees);
      }
      const branchIds = resolvedFilters.branch_ids ?? [];
      if (resolvedFilters.org_wide && branchIds.length) {
        query = query.or(`branch_id.is.null,branch_id.in.(${branchIds.join(",")})`);
      } else if (resolvedFilters.org_wide) {
        query = query.is("branch_id", null);
      } else if (branchIds.length) {
        query = query.in("branch_id", branchIds);
      }
      const boardIds = resolvedFilters.board_ids ?? [];
      if (resolvedFilters.no_board && boardIds.length) {
        query = query.or(`board_id.is.null,board_id.in.(${boardIds.join(",")})`);
      } else if (resolvedFilters.no_board) {
        query = query.is("board_id", null);
      } else if (boardIds.length) {
        query = query.in("board_id", boardIds);
      }
      if (resolvedFilters.visibility) {
        // Private: in someone's inbox or on a private board (the boards the
        // viewer may see; the rest of the rows are hidden by RLS anyway).
        // A private board shared with people counts as shared.
        const { data: privateBoards, error: boardsError } = await supabase
          .from("planning_kanban_boards")
          .select("id, visibility, shares:planning_kanban_board_members(count)")
          .eq("organization_id", orgId)
          .eq("visibility", "private");
        if (boardsError) return { success: false, error: boardsError.message };
        const ids = (privateBoards ?? [])
          .filter((board) => isUnsharedPrivateBoard(board))
          .map((board: { id: string }) => board.id);
        if (resolvedFilters.visibility === "private") {
          query = ids.length
            ? query.or(`is_inbox.eq.true,board_id.in.(${ids.join(",")})`)
            : query.eq("is_inbox", true);
        } else {
          query = query.eq("is_inbox", false);
          if (ids.length) query = query.or(`board_id.is.null,board_id.not.in.(${ids.join(",")})`);
        }
      }
      if (resolvedFilters.due_from) query = query.gte("due_at", resolvedFilters.due_from);
      if (resolvedFilters.due_to) query = query.lte("due_at", resolvedFilters.due_to);
      if (resolvedFilters.search) {
        // Quoted, so , ( ) in the text stay text; then the ilike wildcards.
        const escaped = resolvedFilters.search
          .replace(/\\/g, "\\\\")
          .replace(/"/g, '\\"')
          .replace(/[%_]/g, (c) => `\\${c}`);
        query = query.or(`title.ilike."%${escaped}%",task_number.ilike."%${escaped}%"`);
      }

      const sortField = resolveSortField(params.sort?.field);
      const sortAsc = params.sort?.direction === "asc";
      query = query
        .order(sortField, { ascending: sortAsc, nullsFirst: false })
        .order("created_at", { ascending: false })
        .order("id", { ascending: true })
        .range(offset, offset + pageSize - 1);

      const { data, error, count } = await query;
      if (error) return { success: false, error: error.message };

      const rawRows = (data ?? []) as any[];
      const signedAvatarUrls = await batchSignAvatarUrls(collectAvatarSignEntries(rawRows));
      const rows = rawRows.map((row) => mapTaskRow(row, signedAvatarUrls));

      return { success: true, data: { rows, totalCount: count ?? 0, page, pageSize } };
    } catch (e) {
      return { success: false, error: e instanceof Error ? e.message : "Unexpected error" };
    }
  },

  // ── Get detail ───────────────────────────────────────────────────────────

  async getDetail(
    supabase: SupabaseClient,
    orgId: string,
    taskIdentifier: string
  ): Promise<ServiceResult<PlanningTaskDetail>> {
    try {
      const identifierColumn = looksLikeUuid(taskIdentifier) ? "id" : "task_number";
      const { data: raw, error } = await supabase
        .from("planning_tasks")
        .select(
          `id, organization_id, task_number, title, description_plain, description_rich,
           status, priority, branch_id, assigned_to, due_at, started_at, completed_at,
           cancelled_at, created_by, updated_by, created_at, updated_at, deleted_at, icon, color,
           assignee:users!assigned_to(first_name, last_name, email, avatar_url, avatar_path),
           creator:users!created_by(first_name, last_name, email)`
        )
        .eq("organization_id", orgId)
        .eq(identifierColumn, taskIdentifier)
        .is("deleted_at", null)
        .single();

      if (error) return { success: false, error: error.message };
      if (!raw) return { success: false, error: "Not found" };

      const row = raw as any;
      const signedAvatarUrls = await batchSignAvatarUrls(collectAvatarSignEntries([row]));
      const mappedRow = mapTaskRow(row, signedAvatarUrls);

      // Fetch activity
      const { data: activityRaw } = await supabase
        .from("planning_task_activity")
        .select(
          `id, organization_id, task_id, activity_type, actor_id, message, metadata, created_at,
           actor:users!actor_id(first_name, last_name, email)`
        )
        .eq("task_id", row.id)
        .eq("organization_id", orgId)
        .order("created_at", { ascending: true });

      const activity: PlanningTaskActivity[] = (activityRaw ?? []).map((a) => {
        const act = a as any;
        const actor = Array.isArray(act.actor) ? act.actor[0] : act.actor;
        return {
          id: act.id,
          organization_id: act.organization_id,
          task_id: act.task_id,
          activity_type: act.activity_type,
          actor_id: act.actor_id ?? null,
          actor_name: actor ? displayName(actor.first_name, actor.last_name, actor.email) : null,
          message: act.message ?? null,
          metadata: act.metadata ?? null,
          created_at: act.created_at,
        };
      });

      return {
        success: true,
        data: {
          id: row.id,
          organization_id: row.organization_id,
          task_number: row.task_number,
          title: row.title,
          description_plain: row.description_plain ?? null,
          description_rich: row.description_rich ?? null,
          status: mappedRow.status,
          priority: mappedRow.priority,
          branch_id: mappedRow.branch_id,
          board_id: mappedRow.board_id,
          column_id: mappedRow.column_id,
          board_position: mappedRow.board_position,
          is_inbox: mappedRow.is_inbox,
          assigned_to: mappedRow.assigned_to,
          assignee_name: mappedRow.assignee_name,
          assignee_email: mappedRow.assignee_email,
          assignee_avatar_url: mappedRow.assignee_avatar_url,
          assignee_profile_href: mappedRow.assignee_profile_href,
          created_by: mappedRow.created_by,
          creator_name: mappedRow.creator_name,
          creator_email: mappedRow.creator_email,
          updated_by: row.updated_by ?? null,
          due_at: mappedRow.due_at,
          started_at: mappedRow.started_at,
          completed_at: mappedRow.completed_at,
          cancelled_at: mappedRow.cancelled_at,
          created_at: mappedRow.created_at,
          updated_at: mappedRow.updated_at,
          icon: mappedRow.icon,
          color: mappedRow.color,
          deleted_at: row.deleted_at ?? null,
          activity,
        },
      };
    } catch (e) {
      return { success: false, error: e instanceof Error ? e.message : "Unexpected error" };
    }
  },

  // ── Create ───────────────────────────────────────────────────────────────

  async create(
    supabase: SupabaseClient,
    orgId: string,
    userId: string,
    input: CreateTaskInput
  ): Promise<ServiceResult<PlanningTaskDetail>> {
    try {
      const branchResult = await assertBranchBelongsToOrg(supabase, orgId, input.branch_id);
      if (!branchResult.success) return branchResult as { success: false; error: string };

      const assigneeResult = await assertUserIsActiveOrgMember(supabase, orgId, input.assigned_to);
      if (!assigneeResult.success) return assigneeResult as { success: false; error: string };

      const { data: inserted, error } = await supabase
        .from("planning_tasks")
        .insert({
          organization_id: orgId,
          created_by: userId,
          updated_by: userId,
          title: input.title,
          description_plain: input.description_plain ?? null,
          description_rich: input.description_rich
            ? (() => {
                try {
                  return compactRichInput(JSON.parse(input.description_rich));
                } catch {
                  return null;
                }
              })()
            : null,
          status: "open",
          priority: input.priority ?? "normal",
          branch_id: input.branch_id ?? null,
          // Placement columns are sent only when used, so this keeps working on
          // a database without the board placement migration. The column
          // decides the board and the status (database trigger).
          ...(input.column_id ? { column_id: input.column_id } : {}),
          ...(!input.column_id && input.is_inbox ? { is_inbox: true } : {}),
          assigned_to: input.assigned_to ?? null,
          due_at: input.due_at ?? null,
          // Sent only when given, so the database trigger still derives the day otherwise.
          ...(input.due_at && input.due_date ? { due_date: input.due_date } : {}),
          ...(input.due_at && input.due_has_time ? { due_has_time: true } : {}),
        })
        .select(
          `id, organization_id, task_number, title, description_plain, description_rich,
           status, priority, branch_id, assigned_to, due_at, started_at, completed_at,
           cancelled_at, created_by, updated_by, created_at, updated_at, deleted_at, icon, color,
           assignee:users!assigned_to(first_name, last_name, email, avatar_url, avatar_path),
           creator:users!created_by(first_name, last_name, email)`
        )
        .single();

      if (error) return { success: false, error: error.message };

      const row = inserted as any;
      const taskId = row.id as string;

      await insertActivity(supabase, orgId, taskId, userId, "task_created", "Task created");

      if (input.assigned_to) {
        await insertActivity(
          supabase,
          orgId,
          taskId,
          userId,
          "assigned",
          "Task assigned",
          { from: null, to: input.assigned_to },
          input.branch_id ?? null
        );
      }

      const signedAvatarUrls = await batchSignAvatarUrls(collectAvatarSignEntries([row]));
      const mappedRow = mapTaskRow(row, signedAvatarUrls);

      return {
        success: true,
        data: {
          id: row.id,
          organization_id: row.organization_id,
          task_number: row.task_number,
          title: row.title,
          description_plain: row.description_plain ?? null,
          description_rich: row.description_rich ?? null,
          status: mappedRow.status,
          priority: mappedRow.priority,
          branch_id: mappedRow.branch_id,
          board_id: mappedRow.board_id,
          column_id: mappedRow.column_id,
          board_position: mappedRow.board_position,
          is_inbox: mappedRow.is_inbox,
          assigned_to: mappedRow.assigned_to,
          assignee_name: mappedRow.assignee_name,
          assignee_email: mappedRow.assignee_email,
          assignee_avatar_url: mappedRow.assignee_avatar_url,
          assignee_profile_href: mappedRow.assignee_profile_href,
          created_by: mappedRow.created_by,
          creator_name: mappedRow.creator_name,
          creator_email: mappedRow.creator_email,
          updated_by: row.updated_by ?? null,
          due_at: mappedRow.due_at,
          started_at: mappedRow.started_at,
          completed_at: mappedRow.completed_at,
          cancelled_at: mappedRow.cancelled_at,
          created_at: mappedRow.created_at,
          updated_at: mappedRow.updated_at,
          icon: mappedRow.icon,
          color: mappedRow.color,
          deleted_at: row.deleted_at ?? null,
          activity: [],
        },
      };
    } catch (e) {
      return { success: false, error: e instanceof Error ? e.message : "Unexpected error" };
    }
  },

  // ── Update ───────────────────────────────────────────────────────────────

  async update(
    supabase: SupabaseClient,
    orgId: string,
    userId: string,
    input: UpdateTaskInput,
    previous: {
      title: string;
      priority: TaskPriority;
      due_at: string | null;
      description_plain: string | null;
    }
  ): Promise<ServiceResult<PlanningTaskDetail>> {
    try {
      const branchResult = await assertBranchBelongsToOrg(supabase, orgId, input.branch_id);
      if (!branchResult.success) return branchResult as { success: false; error: string };

      const { error } = await supabase
        .from("planning_tasks")
        .update({
          title: input.title,
          description_plain: input.description_plain ?? null,
          description_rich: input.description_rich
            ? (() => {
                try {
                  return compactRichInput(JSON.parse(input.description_rich));
                } catch {
                  return null;
                }
              })()
            : null,
          priority: input.priority,
          branch_id: input.branch_id ?? null,
          due_at: input.due_at ?? null,
          updated_by: userId,
        })
        .eq("id", input.id)
        .eq("organization_id", orgId)
        .is("deleted_at", null);

      if (error) return { success: false, error: error.message };

      // Write activity for each changed field
      if (input.title !== previous.title) {
        await insertActivity(supabase, orgId, input.id, userId, "title_changed", "Title updated", {
          from: previous.title,
          to: input.title,
        });
      }
      if (input.priority !== previous.priority) {
        await insertActivity(
          supabase,
          orgId,
          input.id,
          userId,
          "priority_changed",
          "Priority changed",
          { from: previous.priority, to: input.priority }
        );
      }
      if ((input.due_at ?? null) !== (previous.due_at ?? null)) {
        await insertActivity(
          supabase,
          orgId,
          input.id,
          userId,
          "due_date_changed",
          "Due date updated",
          { from: previous.due_at, to: input.due_at ?? null }
        );
      }
      if ((input.description_plain ?? null) !== (previous.description_plain ?? null)) {
        await insertActivity(
          supabase,
          orgId,
          input.id,
          userId,
          "description_changed",
          "Description updated"
        );
      }

      return PlanningTasksService.getDetail(supabase, orgId, input.id);
    } catch (e) {
      return { success: false, error: e instanceof Error ? e.message : "Unexpected error" };
    }
  },

  // ── Change status ────────────────────────────────────────────────────────

  async changeStatus(
    supabase: SupabaseClient,
    orgId: string,
    userId: string,
    taskId: string,
    newStatus: TaskStatus,
    previousStatus: TaskStatus
  ): Promise<ServiceResult<PlanningTaskDetail>> {
    try {
      const now = new Date().toISOString();
      const patch: Record<string, unknown> = {
        status: newStatus,
        updated_by: userId,
      };

      let activityType = "status_changed";
      let message = `Status changed from ${previousStatus} to ${newStatus}`;

      if (newStatus === "in_progress" && previousStatus === "open") {
        patch.started_at = now;
        activityType = "status_changed";
      }
      if (newStatus === "completed") {
        patch.completed_at = now;
        patch.cancelled_at = null;
        activityType = "completed";
        message = "Task marked as completed";
      }
      if (newStatus === "cancelled") {
        patch.cancelled_at = now;
        patch.completed_at = null;
        activityType = "cancelled";
        message = "Task cancelled";
      }
      if (
        newStatus === "open" &&
        (previousStatus === "completed" || previousStatus === "cancelled")
      ) {
        patch.completed_at = null;
        patch.cancelled_at = null;
        activityType = "reopened";
        message = "Task reopened";
      }

      const { error } = await supabase
        .from("planning_tasks")
        .update(patch)
        .eq("id", taskId)
        .eq("organization_id", orgId)
        .is("deleted_at", null);

      if (error) return { success: false, error: error.message };

      await insertActivity(supabase, orgId, taskId, userId, activityType, message, {
        from: previousStatus,
        to: newStatus,
      });

      return PlanningTasksService.getDetail(supabase, orgId, taskId);
    } catch (e) {
      return { success: false, error: e instanceof Error ? e.message : "Unexpected error" };
    }
  },

  // ── Assign ───────────────────────────────────────────────────────────────

  async assign(
    supabase: SupabaseClient,
    orgId: string,
    userId: string,
    input: AssignTaskInput,
    previousAssignee: string | null
  ): Promise<ServiceResult<PlanningTaskDetail>> {
    try {
      const assigneeResult = await assertUserIsActiveOrgMember(supabase, orgId, input.assigned_to);
      if (!assigneeResult.success) return assigneeResult as { success: false; error: string };

      const { error } = await supabase
        .from("planning_tasks")
        .update({ assigned_to: input.assigned_to, updated_by: userId })
        .eq("id", input.id)
        .eq("organization_id", orgId)
        .is("deleted_at", null);

      if (error) return { success: false, error: error.message };

      const activityType = input.assigned_to ? "assigned" : "unassigned";
      const message = input.assigned_to ? "Task assigned" : "Task unassigned";
      await insertActivity(supabase, orgId, input.id, userId, activityType, message, {
        from: previousAssignee,
        to: input.assigned_to,
      });

      return PlanningTasksService.getDetail(supabase, orgId, input.id);
    } catch (e) {
      return { success: false, error: e instanceof Error ? e.message : "Unexpected error" };
    }
  },

  // ── Soft delete ──────────────────────────────────────────────────────────

  async softDelete(
    supabase: SupabaseClient,
    orgId: string,
    userId: string,
    taskId: string
  ): Promise<ServiceResult<void>> {
    try {
      const { error } = await supabase
        .from("planning_tasks")
        .update({ deleted_at: new Date().toISOString(), updated_by: userId })
        .eq("id", taskId)
        .eq("organization_id", orgId)
        .is("deleted_at", null);

      if (error) return { success: false, error: error.message };

      await insertActivity(supabase, orgId, taskId, userId, "archived", "Task archived");
      return { success: true, data: undefined };
    } catch (e) {
      return { success: false, error: e instanceof Error ? e.message : "Unexpected error" };
    }
  },

  // ── Calendar ─────────────────────────────────────────────────────────────

  async listForCalendar(
    supabase: SupabaseClient,
    orgId: string,
    params: CalendarListParams
  ): Promise<ServiceResult<CalendarListResult<TaskCalendarRow>>> {
    try {
      const scheduledQuery = supabase
        .from("planning_tasks")
        .select(
          "id, task_number, title, due_at, due_has_time, due_date, calendar_all_day, calendar_start_date, calendar_end_date, calendar_start_at, calendar_end_at, calendar_timezone, status, priority, assigned_to"
        )
        .eq("organization_id", orgId)
        .is("deleted_at", null)
        // A task on a board shows in that board's calendar instead.
        .is("board_id", null)
        .neq("status", "cancelled")
        .or(
          [
            `and(calendar_all_day.eq.true,calendar_start_date.lte.${params.rangeEnd},calendar_end_date.gte.${params.rangeStart})`,
            `and(calendar_all_day.eq.false,calendar_start_at.lte.${params.rangeEndIso},calendar_end_at.gte.${params.rangeStartIso})`,
            `and(calendar_all_day.is.null,due_date.gte.${params.rangeStart},due_date.lte.${params.rangeEnd})`,
          ].join(",")
        )
        .order("due_date", { ascending: true });

      // Repeating tasks whose current occurrence is on or before the range end:
      // their later occurrences may fall inside the range.
      const recurringQuery = supabase
        .from("planning_tasks")
        .select(`${TASK_CALENDAR_FIELDS}, recurrence`)
        .eq("organization_id", orgId)
        .is("deleted_at", null)
        .is("board_id", null)
        .not("recurrence", "is", null)
        .neq("status", "cancelled")
        .neq("status", "completed")
        .or(
          [
            `due_date.lte.${params.rangeEnd}`,
            `calendar_start_date.lte.${params.rangeEnd}`,
            `calendar_start_at.lte.${params.rangeEndIso}`,
          ].join(",")
        )
        .limit(CALENDAR_RECURRING_LIMIT);

      const [
        { data: scheduledData, error: scheduledError },
        { data: recurringData, error: recurringError },
      ] =
        params.includeScheduled === false
          ? [
              { data: [], error: null },
              { data: [], error: null },
            ]
          : await Promise.all([scheduledQuery, recurringQuery]);
      if (scheduledError) return { success: false, error: scheduledError.message };
      if (recurringError) return { success: false, error: recurringError.message };

      let unscheduled: TaskCalendarRow[] = [];
      let hasMoreUnscheduled = false;
      if (params.includeUnscheduled && params.unscheduledLimit > 0) {
        let unscheduledQuery = supabase
          .from("planning_tasks")
          .select(
            "id, task_number, title, due_at, due_has_time, due_date, calendar_all_day, calendar_start_date, calendar_end_date, calendar_start_at, calendar_end_at, calendar_timezone, status, priority, assigned_to"
          )
          .eq("organization_id", orgId)
          .is("deleted_at", null)
          .is("board_id", null)
          .is("due_date", null)
          .is("calendar_all_day", null)
          .neq("status", "cancelled")
          .neq("status", "completed")
          .order("updated_at", { ascending: false })
          .limit(params.unscheduledLimit + 1);

        if (params.unscheduledSearch) {
          unscheduledQuery = unscheduledQuery.ilike("title", `%${params.unscheduledSearch}%`);
        }

        const { data: unscheduledData, error: unscheduledError } = await unscheduledQuery;
        if (unscheduledError) return { success: false, error: unscheduledError.message };
        const rows = (unscheduledData ?? []) as TaskCalendarRow[];
        hasMoreUnscheduled = rows.length > params.unscheduledLimit;
        unscheduled = rows.slice(0, params.unscheduledLimit);
      }

      return {
        success: true,
        data: {
          scheduled: (scheduledData ?? []) as TaskCalendarRow[],
          unscheduled,
          hasMoreUnscheduled,
          recurring: (recurringData ?? []) as unknown as TaskCalendarRow[],
        },
      };
    } catch (e) {
      return { success: false, error: e instanceof Error ? e.message : "Unexpected error" };
    }
  },

  /**
   * Moves one later occurrence of a repeating task (or card) to another day:
   * only that occurrence (a separate task; the series skips the day) or that
   * one and the ones after it (the series ends; a new one starts). Runs as
   * the caller, so RLS decides. Returns the new task's id.
   */
  async rescheduleOccurrence(
    supabase: SupabaseClient,
    orgId: string,
    input: { taskId: string; occurrenceDay: string; newDay: string; scope: "this" | "following" }
  ): Promise<ServiceResult<{ id: string }>> {
    try {
      const { data: task, error: taskError } = await supabase
        .from("planning_tasks")
        .select("id")
        .eq("organization_id", orgId)
        .eq("id", input.taskId)
        .is("deleted_at", null)
        .maybeSingle();
      if (taskError) return { success: false, error: taskError.message };
      if (!task) return { success: false, error: "Task not found" };

      const { data, error } = await supabase.rpc("planning_reschedule_occurrence", {
        p_task_id: input.taskId,
        p_occurrence: input.occurrenceDay,
        p_new_day: input.newDay,
        p_scope: input.scope,
      });
      if (error) return { success: false, error: error.message };
      return { success: true, data: { id: data as string } };
    } catch (e) {
      return { success: false, error: e instanceof Error ? e.message : "Unexpected error" };
    }
  },

  async updateDueAt(
    supabase: SupabaseClient,
    orgId: string,
    userId: string,
    taskId: string,
    dueAt: string | null,
    dueDate?: string | null,
    /** The due moment carries a time of day (otherwise it is a plain day). */
    dueHasTime = false
  ): Promise<ServiceResult<void>> {
    try {
      const { data: previous, error: fetchError } = await supabase
        .from("planning_tasks")
        .select("due_at, due_date")
        .eq("id", taskId)
        .eq("organization_id", orgId)
        .is("deleted_at", null)
        .maybeSingle();

      if (fetchError) return { success: false, error: fetchError.message };
      if (!previous) return { success: false, error: "Task not found" };

      const { error } = await supabase
        .from("planning_tasks")
        .update({
          due_at: dueAt,
          due_has_time: Boolean(dueAt) && dueHasTime,
          due_date: dueDate ?? null,
          updated_by: userId,
        })
        .eq("id", taskId)
        .eq("organization_id", orgId)
        .is("deleted_at", null);

      if (error) return { success: false, error: error.message };

      if ((previous.due_date ?? null) !== (dueDate ?? null)) {
        await insertActivity(
          supabase,
          orgId,
          taskId,
          userId,
          "due_date_changed",
          "Due date updated",
          {
            from: previous.due_date,
            to: dueDate ?? null,
            due_at_from: previous.due_at,
            due_at_to: dueAt,
          }
        );
      }

      return { success: true, data: undefined };
    } catch (e) {
      return { success: false, error: e instanceof Error ? e.message : "Unexpected error" };
    }
  },

  async updateCalendarSchedule(
    supabase: SupabaseClient,
    orgId: string,
    userId: string,
    taskId: string,
    schedule:
      | {
          allDay: true;
          startDate: string;
          endDate: string;
          timezone: string;
        }
      | {
          allDay: false;
          startAt: string;
          endAt: string;
          timezone: string;
        }
      | null
  ): Promise<ServiceResult<void>> {
    try {
      let update:
        | {
            calendar_all_day: null;
            calendar_start_date: null;
            calendar_end_date: null;
            calendar_start_at: null;
            calendar_end_at: null;
            calendar_timezone: null;
            updated_by: string;
          }
        | {
            calendar_all_day: boolean;
            calendar_start_date: string | null;
            calendar_end_date: string | null;
            calendar_start_at: string | null;
            calendar_end_at: string | null;
            calendar_timezone: string;
            updated_by: string;
          };

      if (schedule === null) {
        update = {
          calendar_all_day: null,
          calendar_start_date: null,
          calendar_end_date: null,
          calendar_start_at: null,
          calendar_end_at: null,
          calendar_timezone: null,
          updated_by: userId,
        };
      } else if (schedule.allDay === true) {
        update = {
          calendar_all_day: true,
          calendar_start_date: schedule.startDate,
          calendar_end_date: schedule.endDate,
          calendar_start_at: null,
          calendar_end_at: null,
          calendar_timezone: schedule.timezone,
          updated_by: userId,
        };
      } else {
        update = {
          calendar_all_day: false,
          calendar_start_date: null,
          calendar_end_date: null,
          calendar_start_at: schedule.startAt,
          calendar_end_at: schedule.endAt,
          calendar_timezone: schedule.timezone,
          updated_by: userId,
        };
      }

      const { error } = await supabase
        .from("planning_tasks")
        .update(update)
        .eq("id", taskId)
        .eq("organization_id", orgId)
        .is("deleted_at", null);

      if (error) return { success: false, error: error.message };

      await insertActivity(
        supabase,
        orgId,
        taskId,
        userId,
        "calendar_schedule_changed",
        "Calendar schedule updated",
        { schedule }
      );

      return { success: true, data: undefined };
    } catch (e) {
      return { success: false, error: e instanceof Error ? e.message : "Unexpected error" };
    }
  },
};
