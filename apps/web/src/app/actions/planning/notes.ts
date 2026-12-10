"use server";

import { createClient } from "@/utils/supabase/server";
import { loadDashboardContextV2 } from "@/server/loaders/v2/load-dashboard-context.v2";
import { checkPermission } from "@/lib/utils/permissions";
import { getAuthUser } from "@/server/auth/get-auth-user";
import { withServerSpan } from "@/server/observability/tracing";
import { PlanningNotesService, type NoteViewer } from "@/server/services/planning-notes.service";
import {
  PLANNING_NOTES_CREATE,
  PLANNING_NOTES_IMPORTANT,
  PLANNING_NOTES_MANAGE,
  PLANNING_NOTES_PUBLISH,
  PLANNING_NOTES_READ,
} from "@/lib/constants/permissions";
import {
  createNoteSchema,
  listNotesSchema,
  noteIdSchema,
  saveNoteContentSchema,
  setMyNoteStateSchema,
  setNoteSharesSchema,
  updateNoteSettingsSchema,
  type CreateNoteInput,
  type ListNotesInput,
  type NoteIdInput,
  type SaveNoteContentInput,
  type SetMyNoteStateInput,
  type SetNoteSharesInput,
  type UpdateNoteSettingsInput,
} from "@/lib/validations/planning-notes";
import type {
  NoteRevision,
  NoteShare,
  PlanningNote,
  PlanningNoteListItem,
} from "@/lib/types/planning-notes";

type ActionResult<T> = { success: true; data: T } | { success: false; error: string };

/** The caller in the active organization and branch, with their note rights. */
async function getNotesContext() {
  const context = await loadDashboardContextV2();
  const orgId = context?.app.activeOrgId;
  const branchId = context?.app.activeBranchId;
  if (!context || !orgId || !branchId) return null;
  const {
    data: { user },
  } = await getAuthUser();
  if (!user) return null;
  const snapshot = context.user.permissionSnapshot;
  if (!checkPermission(snapshot, PLANNING_NOTES_READ)) return null;
  const viewer: NoteViewer = {
    userId: user.id,
    orgId,
    branchId,
    permissions: {
      canCreate: checkPermission(snapshot, PLANNING_NOTES_CREATE),
      canPublish: checkPermission(snapshot, PLANNING_NOTES_PUBLISH),
      canMarkImportant: checkPermission(snapshot, PLANNING_NOTES_IMPORTANT),
      canManage: checkPermission(snapshot, PLANNING_NOTES_MANAGE),
    },
  };
  return { supabase: await createClient(), viewer };
}

function firstZodError(error: unknown) {
  const issues = (error as { issues?: Array<{ message?: string }> })?.issues;
  return issues?.[0]?.message ?? "Invalid input";
}

async function run<T>(
  name: string,
  body: (ctx: NonNullable<Awaited<ReturnType<typeof getNotesContext>>>) => Promise<ActionResult<T>>
): Promise<ActionResult<T>> {
  try {
    return await withServerSpan(`planning.notes.${name}`, {}, async () => {
      const ctx = await getNotesContext();
      if (!ctx) return { success: false, error: "Unauthorized" };
      return body(ctx);
    });
  } catch {
    return { success: false, error: "Unexpected error" };
  }
}

export async function listNotesAction(
  input?: ListNotesInput
): Promise<ActionResult<PlanningNoteListItem[]>> {
  return run("list", async (ctx) => {
    const parsed = listNotesSchema.safeParse(input);
    if (!parsed.success) return { success: false, error: firstZodError(parsed.error) };
    return PlanningNotesService.list(ctx.supabase, ctx.viewer, parsed.data.search);
  });
}

export async function getNoteAction(
  input: NoteIdInput
): Promise<ActionResult<{ note: PlanningNote; shares: NoteShare[] }>> {
  return run("get", async (ctx) => {
    const parsed = noteIdSchema.safeParse(input);
    if (!parsed.success) return { success: false, error: firstZodError(parsed.error) };
    return PlanningNotesService.get(ctx.supabase, ctx.viewer, parsed.data.id);
  });
}

export async function createNoteAction(
  input: CreateNoteInput
): Promise<ActionResult<{ id: string }>> {
  return run("create", async (ctx) => {
    if (!ctx.viewer.permissions.canCreate) {
      return { success: false, error: "Insufficient permissions" };
    }
    const parsed = createNoteSchema.safeParse(input);
    if (!parsed.success) return { success: false, error: firstZodError(parsed.error) };
    return PlanningNotesService.create(ctx.supabase, ctx.viewer, parsed.data);
  });
}

export async function saveNoteContentAction(
  input: SaveNoteContentInput
): Promise<ActionResult<{ version: number; contentUpdatedAt: string }>> {
  return run("save", async (ctx) => {
    const parsed = saveNoteContentSchema.safeParse(input);
    if (!parsed.success) return { success: false, error: firstZodError(parsed.error) };
    return PlanningNotesService.saveContent(ctx.supabase, ctx.viewer.orgId, parsed.data);
  });
}

export async function updateNoteSettingsAction(
  input: UpdateNoteSettingsInput
): Promise<ActionResult<null>> {
  return run("settings", async (ctx) => {
    const parsed = updateNoteSettingsSchema.safeParse(input);
    if (!parsed.success) return { success: false, error: firstZodError(parsed.error) };
    const { permissions } = ctx.viewer;
    if (parsed.data.pinnedForAudience === true && !permissions.canPublish) {
      return { success: false, error: "Insufficient permissions" };
    }
    if (parsed.data.isImportant === true && !permissions.canMarkImportant) {
      return { success: false, error: "Insufficient permissions" };
    }
    return PlanningNotesService.updateSettings(ctx.supabase, ctx.viewer.orgId, parsed.data);
  });
}

export async function archiveNoteAction(input: NoteIdInput): Promise<ActionResult<null>> {
  return run("archive", async (ctx) => {
    const parsed = noteIdSchema.safeParse(input);
    if (!parsed.success) return { success: false, error: firstZodError(parsed.error) };
    return PlanningNotesService.archive(ctx.supabase, ctx.viewer.orgId, parsed.data.id);
  });
}

export async function setNoteSharesAction(input: SetNoteSharesInput): Promise<ActionResult<null>> {
  return run("shares", async (ctx) => {
    const parsed = setNoteSharesSchema.safeParse(input);
    if (!parsed.success) return { success: false, error: firstZodError(parsed.error) };
    return PlanningNotesService.setShares(
      ctx.supabase,
      ctx.viewer.orgId,
      parsed.data.id,
      parsed.data.shares
        .map((s) => ({ userId: String(s.userId), canEdit: s.canEdit === true }))
        .filter((s) => s.userId !== ctx.viewer.userId)
    );
  });
}

export async function setMyNoteStateAction(
  input: SetMyNoteStateInput
): Promise<ActionResult<null>> {
  return run("my_state", async (ctx) => {
    const parsed = setMyNoteStateSchema.safeParse(input);
    if (!parsed.success) return { success: false, error: firstZodError(parsed.error) };
    return PlanningNotesService.setMyState(ctx.supabase, ctx.viewer.userId, parsed.data.id, {
      pinned: parsed.data.pinned,
      hidden: parsed.data.hidden,
    });
  });
}

export async function listNoteRevisionsAction(
  input: NoteIdInput
): Promise<ActionResult<NoteRevision[]>> {
  return run("revisions", async (ctx) => {
    const parsed = noteIdSchema.safeParse(input);
    if (!parsed.success) return { success: false, error: firstZodError(parsed.error) };
    return PlanningNotesService.revisions(ctx.supabase, parsed.data.id);
  });
}
