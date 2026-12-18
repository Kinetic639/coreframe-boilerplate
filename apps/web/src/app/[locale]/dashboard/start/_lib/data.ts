import "server-only";
import { loadDashboardContextV2 } from "@/server/loaders/v2/load-dashboard-context.v2";
import { loadUserContextV2 } from "@/server/loaders/v2/load-user-context.v2";
import { EntitlementsService } from "@/server/services/entitlements-service";
import {
  HelpdeskTicketsService,
  type HelpdeskTicketListRow,
} from "@/server/services/helpdesk-tickets.service";
import {
  HelpdeskTicketTypesService,
  type HelpdeskBadgeConfig,
} from "@/server/services/helpdesk-ticket-types.service";
import { PlanningTasksService } from "@/server/services/planning-tasks.service";
import { KanbanBoardsService } from "@/server/services/kanban-boards.service";
import { getPlanningCalendarDataAction } from "@/app/actions/planning/calendar";
import { isoToDateOnlyInTimeZone } from "@/lib/planning/calendar-dates";
import { checkPermission } from "@/lib/utils/permissions";
import { PLANNING_BOARDS_READ } from "@/lib/constants/permissions";
import { getPersonalActivityAction } from "@/app/actions/audit/get-personal-activity";
import { createClient } from "@/utils/supabase/server";
import { InventoryReceivingService } from "@/server/services/inventory-receiving.service";
import type { PaginatedResult } from "@/lib/data-view/types";
import {
  START_PANEL_LIMIT,
  attentionFilters,
  canSeeStartNotes,
  getHomeActions,
  readWidget,
  startBoardSummary,
  startCalendarItems,
} from "./model";
import { PlanningTaskPinsService } from "@/server/services/planning-task-pins.service";
import { PlanningNotesService } from "@/server/services/planning-notes.service";
import { notePermissions } from "@/server/planning/notes-viewer";
import { loadNotePeople } from "@/server/planning/note-people";
import type { NotePermissions, PlanningNote } from "@/lib/types/planning-notes";
import type { PersonOption } from "@/components/people/people";
import type { HomePlanningSummary } from "./model";
import { getOrganizationTimeZone } from "@/server/time-zone";

type AttentionData = PaginatedResult<HelpdeskTicketListRow> & {
  priorityConfigs: Record<string, HelpdeskBadgeConfig> | null;
};

/** URL scope is only a selector; accessibleBranches and a fresh snapshot authorize it. */
export async function loadHomeContext(requestedBranch?: string) {
  const context = await loadDashboardContextV2();
  if (!context) return null;
  const { app } = context;
  const branch =
    app.accessibleBranches.find(
      (b) => b.id === requestedBranch && b.organization_id === app.activeOrgId
    ) ?? app.activeBranch;
  const [user, entitlement] = await Promise.all([
    branch?.id !== app.activeBranchId
      ? loadUserContextV2(app.activeOrgId, branch?.id ?? null)
      : Promise.resolve(context.user),
    app.activeOrgId
      ? EntitlementsService.loadEntitlements(app.activeOrgId).catch(() => null)
      : Promise.resolve(null),
  ]);
  const actions =
    user && app.activeOrgId
      ? getHomeActions(user.permissionSnapshot, entitlement?.enabled_modules ?? [], Boolean(branch))
      : [];
  return {
    orgId: app.activeOrgId,
    orgName: app.activeOrg
      ? [app.activeOrg.name, app.activeOrg.name_2].filter(Boolean).join(" ")
      : null,
    branchId: branch?.id ?? null,
    branchName: branch?.name ?? null,
    actions,
    userId: user?.user?.id ?? null,
    // Notes pinned on Start, and what the person may do with them in this branch.
    notes:
      user && app.activeOrgId
        ? canSeeStartNotes(
            user.permissionSnapshot,
            entitlement?.enabled_modules ?? [],
            Boolean(branch)
          )
        : false,
    notePermissions: user ? notePermissions(user.permissionSnapshot) : null,
  };
}

export interface StartNotesData {
  notes: PlanningNote[];
  people: PersonOption[];
}

/** The notes pinned for the person on this branch's Start, with their authors' names. */
export async function loadStartNotes(orgId: string, branchId: string) {
  return readWidget<StartNotesData>(async () => {
    const supabase = await createClient();
    const notes = await PlanningNotesService.startNotes(supabase, orgId, branchId);
    if ("error" in notes) return { success: false as const, error: notes.error };
    const people = notes.data.length > 0 ? await loadNotePeople(supabase, orgId) : [];
    return { success: true as const, data: { notes: notes.data, people } };
  });
}

export type { NotePermissions };
export async function loadAttention(orgId: string, branchId: string) {
  return readWidget<AttentionData>(async () => {
    const supabase = await createClient();
    const [tickets, settings] = await Promise.all([
      HelpdeskTicketsService.listForDataView(supabase, orgId, {
        page: 1,
        pageSize: 5,
        search: "",
        sort: { field: "updated_at", direction: "desc" },
        filters: attentionFilters(branchId),
      }),
      HelpdeskTicketTypesService.getSettings(supabase, orgId).catch(() => null),
    ]);

    if ("error" in tickets) return { success: false, error: tickets.error };
    return {
      success: true as const,
      data: {
        ...tickets.data,
        priorityConfigs: settings?.success && settings.data ? settings.data.priority_configs : null,
      },
    };
  });
}
export async function loadHomeActivity() {
  return readWidget(() => getPersonalActivityAction(30, 0));
}

export async function loadOpenTaskCount(orgId: string, branchId: string) {
  return readWidget(async () => {
    const result = await PlanningTasksService.listForDataView(
      await createClient(),
      orgId,
      {
        page: 1,
        pageSize: 1,
        search: "",
        sort: { field: "updated_at", direction: "desc" },
        filters: {},
      },
      { branch_id_or_global: branchId, status: ["open", "in_progress"] }
    );

    if ("error" in result) return result;
    return { success: true as const, data: { totalCount: result.data.totalCount } };
  });
}

/** Zone 5: how many items wait in the branch's receiving zone. */
export async function loadPutawayCount(orgId: string, branchId: string) {
  return readWidget(async () => {
    const result = await InventoryReceivingService.countPending(
      await createClient(),
      orgId,
      branchId
    );
    if (!result.success) {
      return {
        success: false as const,
        error: (result as { success: false; error: string }).error,
      };
    }
    return { success: true as const, data: { totalCount: result.data } };
  });
}

export async function loadPlanningSummary(orgId: string, branchId: string) {
  return readWidget<HomePlanningSummary>(async () => {
    const context = await loadDashboardContextV2();
    const userId = context?.user.user?.id;
    if (!context || !userId || context.app.activeOrgId !== orgId) {
      return { success: false as const, error: "Unavailable" };
    }
    const supabase = await createClient();
    // "Today" for due dates is a business date, in the organization's zone.
    const timeZone = await getOrganizationTimeZone(orgId);
    const today = isoToDateOnlyInTimeZone(new Date().toISOString(), timeZone);
    const baseParams = {
      page: 1,
      pageSize: START_PANEL_LIMIT,
      search: "",
      sort: { field: "due_at", direction: "asc" as const },
      filters: {},
    };
    const countParams = { ...baseParams, pageSize: 1 };
    const scope = { branch_id_or_global: branchId };
    const canReadBoards = checkPermission(context.user.permissionSnapshot, PLANNING_BOARDS_READ);
    const [tasks, mine, open, inProgress, calendar, boards, pins] = await Promise.all([
      PlanningTasksService.listForDataView(supabase, orgId, baseParams, {
        ...scope,
        status: ["open", "in_progress"],
      }),
      PlanningTasksService.listForDataView(supabase, orgId, countParams, {
        ...scope,
        status: ["open", "in_progress"],
        assignees: [userId],
      }),
      PlanningTasksService.listForDataView(supabase, orgId, countParams, {
        ...scope,
        status: ["open"],
      }),
      PlanningTasksService.listForDataView(supabase, orgId, countParams, {
        ...scope,
        status: ["in_progress"],
      }),
      getPlanningCalendarDataAction({
        rangeStart: today,
        rangeEnd: today,
        includeUnscheduled: false,
        unscheduledLimit: 0,
      }),
      canReadBoards
        ? KanbanBoardsService.listBoards(supabase, orgId, userId)
        : Promise.resolve({ success: true as const, data: [] }),
      PlanningTaskPinsService.listIds(supabase, orgId, userId),
    ]);
    if (
      !tasks.success ||
      !mine.success ||
      !open.success ||
      !inProgress.success ||
      !calendar.success
    ) {
      return { success: false as const, error: "Unavailable" };
    }
    const boardList = boards.success ? boards.data : [];
    const firstBoard = boardList[0];
    const board = firstBoard
      ? await KanbanBoardsService.getBoard(supabase, orgId, firstBoard.id, userId)
      : null;
    return {
      success: true as const,
      data: {
        orgId,
        userId,
        branchId,
        timeZone,
        today,
        todayItems: startCalendarItems(calendar.data, START_PANEL_LIMIT),
        tasks: tasks.data.rows,
        mineCount: mine.data.totalCount,
        openCount: open.data.totalCount,
        inProgressCount: inProgress.data.totalCount,
        // Pins are a convenience: the panel still works without them.
        pinnedIds: pins.success ? pins.data : [],
        boards: boardList.map((item) => ({ id: item.id, title: item.title })),
        board: board?.success ? startBoardSummary(board.data) : null,
      },
    };
  });
}
