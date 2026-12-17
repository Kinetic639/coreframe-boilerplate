import { z } from "zod";
import { NOTE_SCOPES, parseNoteNumber } from "@/lib/types/planning-notes";

/** A Tiptap document; the database caps its size. */
const richTextSchema = z
  .object({ type: z.literal("doc"), content: z.array(z.unknown()) })
  .passthrough();

const noteId = z.string().uuid();
const iconName = z.string().regex(/^[A-Za-z0-9]{1,48}$/);
const hexColor = z.string().regex(/^#[0-9A-Fa-f]{6}$/);

export const createNoteSchema = z.object({
  title: z.string().trim().min(1).max(160),
  content: richTextSchema.optional(),
  scope: z.enum(NOTE_SCOPES).default("private"),
});

export const saveNoteContentSchema = z.object({
  id: noteId,
  /** The version the editor started from; a newer one in the database is a conflict. */
  version: z.number().int().positive(),
  title: z.string().trim().min(1).max(160),
  content: richTextSchema,
});

export const updateNoteSettingsSchema = z
  .object({
    id: noteId,
    scope: z.enum(NOTE_SCOPES).optional(),
    branchCanEdit: z.boolean().optional(),
    pinnedForAudience: z.boolean().optional(),
    isImportant: z.boolean().optional(),
    importantDismissible: z.boolean().optional(),
    showUntil: z.string().datetime({ offset: true }).nullable().optional(),
    cardWide: z.boolean().optional(),
    icon: iconName.nullable().optional(),
    color: hexColor.nullable().optional(),
  })
  .refine((v) => Object.keys(v).length > 1, { message: "Nothing to change" });

export const noteIdSchema = z.object({ id: noteId });

export const createNoteLookPresetSchema = z.object({
  name: z.string().trim().min(1).max(40),
  icon: iconName,
  color: hexColor,
});

/** A note by its id or its number (NT-000001). */
export const noteRefSchema = z.object({
  id: z.union([noteId, z.string().refine((value) => parseNoteNumber(value) !== null)]),
});

export const setNoteSharesSchema = z.object({
  id: noteId,
  shares: z
    .array(z.object({ userId: z.string().uuid(), canEdit: z.boolean() }))
    .max(200)
    .refine((list) => new Set(list.map((s) => s.userId)).size === list.length, {
      message: "Duplicate person",
    }),
});

export const setMyNoteStateSchema = z.object({
  id: noteId,
  pinned: z.boolean().optional(),
  hidden: z.boolean().optional(),
});

/** The caller's order of the notes on their Start screen, first to last. */
export const arrangeStartNotesSchema = z.object({
  ids: z.array(noteId).min(1).max(30),
});

export const listNotesSchema = z
  .object({
    search: z.string().trim().max(120).optional(),
  })
  .optional()
  .default({});

export type CreateNoteInput = z.input<typeof createNoteSchema>;
export type SaveNoteContentInput = z.infer<typeof saveNoteContentSchema>;
export type UpdateNoteSettingsInput = z.infer<typeof updateNoteSettingsSchema>;
export type CreateNoteLookPresetInput = z.infer<typeof createNoteLookPresetSchema>;
export type NoteIdInput = z.infer<typeof noteIdSchema>;
export type SetNoteSharesInput = z.input<typeof setNoteSharesSchema>;
export type SetMyNoteStateInput = z.infer<typeof setMyNoteStateSchema>;
export type ArrangeStartNotesInput = z.infer<typeof arrangeStartNotesSchema>;
export type ListNotesInput = z.input<typeof listNotesSchema>;
