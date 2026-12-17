import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { ServiceResult } from "@/server/services/kanban-boards.service";
import type { RichTextValue } from "@repo/rich-text/rich-text-types";
import { extractPlainText, normalizeRichText } from "@repo/rich-text/rich-text-utils";
import {
  NOTE_PIN_LIMIT_ERROR,
  NOTE_SCOPES,
  NOTE_VERSION_CONFLICT,
  parseNoteNumber,
  type NoteAccess,
  type NoteLookPreset,
  type NotePermissions,
  type NoteRevision,
  type NoteScope,
  type NoteShare,
  type PlanningNote,
  type PlanningNoteListItem,
} from "@/lib/types/planning-notes";
import type {
  CreateNoteInput,
  CreateNoteLookPresetInput,
  SaveNoteContentInput,
  UpdateNoteSettingsInput,
} from "@/lib/validations/planning-notes";

const NOTE_FIELDS =
  "id, note_number, branch_id, title, scope, branch_can_edit, pinned_for_audience, is_important, " +
  "important_dismissible, show_until, card_wide, icon, color, pinned_at, pinned_by, version, created_by, " +
  "created_at, updated_by, content_updated_at";
const LIST_LIMIT = 300;
const PREVIEW_LENGTH = 160;

type Row = Record<string, unknown>;

export interface NoteViewer {
  userId: string;
  orgId: string;
  branchId: string;
  permissions: NotePermissions;
}

function failure(e: unknown): { success: false; error: string } {
  return { success: false, error: e instanceof Error ? e.message : "Unexpected error" };
}

/** Readable reasons for the database's own refusals. */
export function noteError(message: string, hint?: string | null): string {
  if (hint === "pin_limit" || message.includes("At most 6 notes")) return NOTE_PIN_LIMIT_ERROR;
  if (message.includes("row-level security")) return "Insufficient permissions";
  return message;
}

function emptyDoc(): RichTextValue {
  return { type: "doc", content: [{ type: "paragraph" }] };
}

/** The caller's access, computed the same way as planning_note_access(). */
export function noteAccess(
  row: Row,
  viewer: Pick<NoteViewer, "userId" | "permissions">,
  myShare: NoteShare | undefined
): NoteAccess {
  if (row.created_by === viewer.userId) return "owner";
  if (myShare) return myShare.canEdit ? "editor" : "viewer";
  if (row.scope === "branch") return row.branch_can_edit === true ? "editor" : "viewer";
  return "viewer";
}

function mapBase(row: Row, access: NoteAccess, state: Row | undefined) {
  const scope = (NOTE_SCOPES as readonly string[]).includes(row.scope as string)
    ? (row.scope as NoteScope)
    : "private";
  return {
    id: String(row.id),
    noteNumber: String(row.note_number ?? ""),
    branchId: String(row.branch_id),
    title: String(row.title ?? ""),
    scope,
    branchCanEdit: row.branch_can_edit === true,
    pinnedForAudience: row.pinned_for_audience === true,
    isImportant: row.is_important === true,
    importantDismissible: row.important_dismissible !== false,
    showUntil: typeof row.show_until === "string" ? row.show_until : null,
    cardWide: row.card_wide === true,
    icon: typeof row.icon === "string" ? row.icon : null,
    color: typeof row.color === "string" ? row.color : null,
    pinnedAt: typeof row.pinned_at === "string" ? row.pinned_at : null,
    pinnedBy: typeof row.pinned_by === "string" ? row.pinned_by : null,
    createdAt: String(row.created_at ?? row.content_updated_at ?? ""),
    version: Number(row.version ?? 1),
    createdBy: String(row.created_by),
    updatedBy: typeof row.updated_by === "string" ? row.updated_by : null,
    contentUpdatedAt: String(row.content_updated_at ?? ""),
    access,
    pinnedByMe: state?.pinned === true,
    hiddenVersion: typeof state?.hidden_version === "number" ? state.hidden_version : null,
    pinOrder: typeof state?.pin_order === "number" ? state.pin_order : null,
  };
}

export function mapNote(row: Row, access: NoteAccess, state?: Row): PlanningNote {
  return {
    ...mapBase(row, access, state),
    content: normalizeRichText(row.content) ?? emptyDoc(),
  };
}

function preview(text: unknown): string {
  const flat = String(text ?? "")
    .replace(/\s+/g, " ")
    .trim();
  return flat.length > PREVIEW_LENGTH ? `${flat.slice(0, PREVIEW_LENGTH - 1)}…` : flat;
}

async function myStates(supabase: SupabaseClient, ids: string[]) {
  if (ids.length === 0) return new Map<string, Row>();
  const { data } = await supabase
    .from("planning_note_user_state")
    .select("note_id, pinned, pin_order, hidden_version")
    .in("note_id", ids);
  return new Map((data ?? []).map((s: Row) => [String(s.note_id), s]));
}

async function sharesOf(supabase: SupabaseClient, ids: string[]) {
  const byNote = new Map<string, NoteShare[]>();
  if (ids.length === 0) return byNote;
  const { data } = await supabase
    .from("planning_note_shares")
    .select("note_id, user_id, can_edit")
    .in("note_id", ids);
  for (const s of (data ?? []) as Row[]) {
    const list = byNote.get(String(s.note_id)) ?? [];
    list.push({ userId: String(s.user_id), canEdit: s.can_edit === true });
    byNote.set(String(s.note_id), list);
  }
  return byNote;
}

function textFor(content: RichTextValue | undefined): string {
  return content ? extractPlainText(content).slice(0, 100_000) : "";
}

export const PlanningNotesService = {
  /**
   * Notes the caller sees in the active branch: their own (any branch),
   * the branch's shared notes and notes shared with them.
   */
  async list(
    supabase: SupabaseClient,
    viewer: NoteViewer,
    search?: string
  ): Promise<ServiceResult<PlanningNoteListItem[]>> {
    try {
      let query = supabase
        .from("planning_notes")
        .select(`${NOTE_FIELDS}, content_text`)
        .eq("organization_id", viewer.orgId)
        .is("deleted_at", null)
        .or(
          `created_by.eq.${viewer.userId},scope.eq.people,and(scope.eq.branch,branch_id.eq.${viewer.branchId})`
        );
      if (search) {
        const term = search.replace(/[%_,()]/g, " ").trim();
        if (term) query = query.or(`title.ilike.%${term}%,content_text.ilike.%${term}%`);
      }
      const { data, error } = await query
        .order("content_updated_at", { ascending: false })
        .limit(LIST_LIMIT);
      if (error) return { success: false, error: noteError(error.message, error.hint) };
      const rows = (data ?? []) as unknown as Row[];
      const ids = rows.map((r) => String(r.id));
      const [states, shares] = await Promise.all([
        myStates(supabase, ids),
        sharesOf(supabase, ids),
      ]);
      return {
        success: true,
        data: rows.map((row) => {
          const noteShares = shares.get(String(row.id)) ?? [];
          const mine = noteShares.find((s) => s.userId === viewer.userId);
          return {
            ...mapBase(row, noteAccess(row, viewer, mine), states.get(String(row.id))),
            preview: preview(row.content_text),
            shareCount: noteShares.length,
          };
        }),
      };
    } catch (e) {
      return failure(e);
    }
  },

  /** One note by its id or its number (`NT-000001`). */
  async get(
    supabase: SupabaseClient,
    viewer: NoteViewer,
    ref: string
  ): Promise<ServiceResult<{ note: PlanningNote; shares: NoteShare[] }>> {
    try {
      const number = parseNoteNumber(ref);
      const { data, error } = await supabase
        .from("planning_notes")
        .select(`${NOTE_FIELDS}, content`)
        .eq(number ? "note_number" : "id", number ?? ref)
        .eq("organization_id", viewer.orgId)
        .is("deleted_at", null)
        .maybeSingle();
      if (error) return { success: false, error: noteError(error.message, error.hint) };
      if (!data) return { success: false, error: "Not found" };
      const row = data as unknown as Row;
      const id = String(row.id);
      const [states, shares] = await Promise.all([
        myStates(supabase, [id]),
        sharesOf(supabase, [id]),
      ]);
      const noteShares = shares.get(id) ?? [];
      const mine = noteShares.find((s) => s.userId === viewer.userId);
      return {
        success: true,
        data: {
          note: mapNote(row, noteAccess(row, viewer, mine), states.get(id)),
          shares: noteShares,
        },
      };
    } catch (e) {
      return failure(e);
    }
  },

  /** Notes pinned for the caller on the Start screen of the active branch. */
  async startNotes(
    supabase: SupabaseClient,
    orgId: string,
    branchId: string
  ): Promise<ServiceResult<PlanningNote[]>> {
    try {
      const { data, error } = await supabase.rpc("planning_start_notes", {
        p_org_id: orgId,
        p_branch_id: branchId,
      });
      if (error) return { success: false, error: noteError(error.message, error.hint) };
      return {
        success: true,
        data: ((data ?? []) as Row[]).map((row) => {
          const access = (["owner", "editor", "viewer"] as const).includes(row.access as NoteAccess)
            ? (row.access as NoteAccess)
            : "viewer";
          return mapNote(row, access, {
            pinned: row.pinned_by_me,
            hidden_version: row.hidden_version,
            pin_order: row.pin_order,
          });
        }),
      };
    } catch (e) {
      return failure(e);
    }
  },

  async create(
    supabase: SupabaseClient,
    viewer: NoteViewer,
    input: CreateNoteInput
  ): Promise<ServiceResult<{ id: string; noteNumber: string }>> {
    try {
      const content = (input.content as RichTextValue | undefined) ?? emptyDoc();
      const { data, error } = await supabase
        .from("planning_notes")
        .insert({
          organization_id: viewer.orgId,
          branch_id: viewer.branchId,
          created_by: viewer.userId,
          title: input.title,
          scope: input.scope ?? "private",
          content,
          content_text: textFor(content),
        })
        .select("id, note_number")
        .single();
      if (error) return { success: false, error: noteError(error.message, error.hint) };
      return {
        success: true,
        data: { id: String((data as Row).id), noteNumber: String((data as Row).note_number) },
      };
    } catch (e) {
      return failure(e);
    }
  },

  /**
   * Saves title and text if nobody saved since `version`. Returns the new
   * version, or NOTE_VERSION_CONFLICT when someone else got there first.
   */
  async saveContent(
    supabase: SupabaseClient,
    orgId: string,
    input: SaveNoteContentInput
  ): Promise<ServiceResult<{ version: number; contentUpdatedAt: string }>> {
    try {
      const content = input.content as RichTextValue;
      const { data, error } = await supabase
        .from("planning_notes")
        .update({ title: input.title, content, content_text: textFor(content) })
        .eq("id", input.id)
        .eq("organization_id", orgId)
        .eq("version", input.version)
        .is("deleted_at", null)
        .select("version, content_updated_at");
      if (error) return { success: false, error: noteError(error.message, error.hint) };
      const row = (data ?? [])[0] as Row | undefined;
      if (!row) return { success: false, error: NOTE_VERSION_CONFLICT };
      return {
        success: true,
        data: {
          version: Number(row.version),
          contentUpdatedAt: String(row.content_updated_at),
        },
      };
    } catch (e) {
      return failure(e);
    }
  },

  async updateSettings(
    supabase: SupabaseClient,
    orgId: string,
    input: UpdateNoteSettingsInput
  ): Promise<ServiceResult<null>> {
    try {
      const patch: Row = {};
      if (input.scope !== undefined) patch.scope = input.scope;
      if (input.branchCanEdit !== undefined) patch.branch_can_edit = input.branchCanEdit;
      if (input.pinnedForAudience !== undefined)
        patch.pinned_for_audience = input.pinnedForAudience;
      if (input.isImportant !== undefined) patch.is_important = input.isImportant;
      if (input.importantDismissible !== undefined)
        patch.important_dismissible = input.importantDismissible;
      if (input.showUntil !== undefined) patch.show_until = input.showUntil;
      if (input.cardWide !== undefined) patch.card_wide = input.cardWide;
      if (input.icon !== undefined) patch.icon = input.icon;
      if (input.color !== undefined) patch.color = input.color?.toUpperCase() ?? null;
      // A private note is never pinned for others nor edited by the branch.
      if (input.scope === "private") {
        patch.pinned_for_audience = false;
        patch.is_important = false;
        patch.branch_can_edit = false;
      }
      if (input.isImportant === true) patch.pinned_for_audience = true;
      const { data, error } = await supabase
        .from("planning_notes")
        .update(patch)
        .eq("id", input.id)
        .eq("organization_id", orgId)
        .is("deleted_at", null)
        .select("id");
      if (error) return { success: false, error: noteError(error.message, error.hint) };
      if (!data?.length) return { success: false, error: "Insufficient permissions" };
      return { success: true, data: null };
    } catch (e) {
      return failure(e);
    }
  },

  async archive(supabase: SupabaseClient, orgId: string, id: string): Promise<ServiceResult<null>> {
    try {
      const { data, error } = await supabase
        .from("planning_notes")
        .update({ deleted_at: new Date().toISOString() })
        .eq("id", id)
        .eq("organization_id", orgId)
        .is("deleted_at", null)
        .select("id");
      if (error) return { success: false, error: noteError(error.message, error.hint) };
      if (!data?.length) return { success: false, error: "Insufficient permissions" };
      return { success: true, data: null };
    } catch (e) {
      return failure(e);
    }
  },

  /** Replaces the people a note is shared with (author only, enforced by RLS). */
  async setShares(
    supabase: SupabaseClient,
    orgId: string,
    id: string,
    shares: NoteShare[]
  ): Promise<ServiceResult<null>> {
    try {
      const { data: current, error: readError } = await supabase
        .from("planning_note_shares")
        .select("user_id")
        .eq("note_id", id);
      if (readError) return { success: false, error: noteError(readError.message) };
      const keep = new Set(shares.map((s) => s.userId));
      const removed = ((current ?? []) as Row[])
        .map((r) => String(r.user_id))
        .filter((userId) => !keep.has(userId));
      if (removed.length > 0) {
        const { error } = await supabase
          .from("planning_note_shares")
          .delete()
          .eq("note_id", id)
          .in("user_id", removed);
        if (error) return { success: false, error: noteError(error.message) };
      }
      if (shares.length > 0) {
        const { error } = await supabase.from("planning_note_shares").upsert(
          shares.map((s) => ({
            note_id: id,
            organization_id: orgId,
            user_id: s.userId,
            can_edit: s.canEdit,
          })),
          { onConflict: "note_id,user_id" }
        );
        if (error) return { success: false, error: noteError(error.message) };
      }
      return { success: true, data: null };
    } catch (e) {
      return failure(e);
    }
  },

  /** The caller's own pin and hide state for one note. */
  async setMyState(
    supabase: SupabaseClient,
    userId: string,
    id: string,
    change: { pinned?: boolean; hidden?: boolean }
  ): Promise<ServiceResult<null>> {
    try {
      const { data: existing } = await supabase
        .from("planning_note_user_state")
        .select("pinned, hidden_version")
        .eq("note_id", id)
        .maybeSingle();
      // Pinned for me and hidden for me exclude each other: the newer choice wins.
      const row = {
        note_id: id,
        user_id: userId,
        pinned:
          change.hidden === true
            ? false
            : (change.pinned ?? (existing as Row | null)?.pinned === true),
        // The database stamps the note's current version on hide.
        hidden_version:
          change.pinned === true
            ? null
            : change.hidden === undefined
              ? ((existing as Row | null)?.hidden_version ?? null)
              : change.hidden
                ? 0
                : null,
      };
      const { error } = await supabase
        .from("planning_note_user_state")
        .upsert(row, { onConflict: "note_id,user_id" });
      if (error) return { success: false, error: noteError(error.message) };
      return { success: true, data: null };
    } catch (e) {
      return failure(e);
    }
  },

  /** The caller's own order of the notes on their Start (each person arranges their own). */
  async arrangeStart(
    supabase: SupabaseClient,
    userId: string,
    ids: string[]
  ): Promise<ServiceResult<null>> {
    try {
      const { data: existing, error: readError } = await supabase
        .from("planning_note_user_state")
        .select("note_id, pinned, hidden_version")
        .in("note_id", ids);
      if (readError) return { success: false, error: noteError(readError.message) };
      const states = new Map(((existing ?? []) as Row[]).map((r) => [String(r.note_id), r]));
      const { error } = await supabase.from("planning_note_user_state").upsert(
        ids.map((id, index) => ({
          note_id: id,
          user_id: userId,
          pin_order: index,
          pinned: states.get(id)?.pinned === true,
          hidden_version: states.get(id)?.hidden_version ?? null,
        })),
        { onConflict: "note_id,user_id" }
      );
      if (error) return { success: false, error: noteError(error.message) };
      return { success: true, data: null };
    } catch (e) {
      return failure(e);
    }
  },

  async revisions(supabase: SupabaseClient, id: string): Promise<ServiceResult<NoteRevision[]>> {
    try {
      const { data, error } = await supabase
        .from("planning_note_revisions")
        .select("version, title, content, edited_by, edited_at")
        .eq("note_id", id)
        .order("version", { ascending: false })
        .limit(50);
      if (error) return { success: false, error: noteError(error.message) };
      return {
        success: true,
        data: ((data ?? []) as Row[]).map((r) => ({
          version: Number(r.version),
          title: String(r.title),
          content: normalizeRichText(r.content) ?? emptyDoc(),
          editedBy: typeof r.edited_by === "string" ? r.edited_by : null,
          editedAt: String(r.edited_at),
        })),
      };
    } catch (e) {
      return failure(e);
    }
  },

  /** The caller's own saved looks, oldest first. */
  async lookPresets(
    supabase: SupabaseClient,
    viewer: Pick<NoteViewer, "userId" | "orgId">
  ): Promise<ServiceResult<NoteLookPreset[]>> {
    try {
      const { data, error } = await supabase
        .from("planning_note_look_presets")
        .select("id, name, icon, color")
        .eq("organization_id", viewer.orgId)
        .eq("user_id", viewer.userId)
        .order("created_at", { ascending: true })
        .limit(50);
      if (error) return { success: false, error: noteError(error.message) };
      return {
        success: true,
        data: ((data ?? []) as Row[]).map((r) => ({
          id: String(r.id),
          name: String(r.name),
          icon: String(r.icon),
          color: String(r.color),
        })),
      };
    } catch (e) {
      return failure(e);
    }
  },

  async createLookPreset(
    supabase: SupabaseClient,
    viewer: Pick<NoteViewer, "userId" | "orgId">,
    input: CreateNoteLookPresetInput
  ): Promise<ServiceResult<NoteLookPreset>> {
    try {
      const { data, error } = await supabase
        .from("planning_note_look_presets")
        .insert({
          organization_id: viewer.orgId,
          user_id: viewer.userId,
          name: input.name,
          icon: input.icon,
          color: input.color.toUpperCase(),
        })
        .select("id, name, icon, color")
        .single();
      if (error) return { success: false, error: noteError(error.message) };
      const r = data as Row;
      return {
        success: true,
        data: {
          id: String(r.id),
          name: String(r.name),
          icon: String(r.icon),
          color: String(r.color),
        },
      };
    } catch (e) {
      return failure(e);
    }
  },

  async deleteLookPreset(
    supabase: SupabaseClient,
    viewer: Pick<NoteViewer, "userId">,
    id: string
  ): Promise<ServiceResult<null>> {
    try {
      const { error } = await supabase
        .from("planning_note_look_presets")
        .delete()
        .eq("id", id)
        .eq("user_id", viewer.userId);
      if (error) return { success: false, error: noteError(error.message) };
      return { success: true, data: null };
    } catch (e) {
      return failure(e);
    }
  },
};
