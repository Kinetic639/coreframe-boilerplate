import type { RichTextValue } from "@repo/rich-text/rich-text-types";

export const NOTE_SCOPES = ["private", "branch", "people"] as const;
export type NoteScope = (typeof NOTE_SCOPES)[number];

/** The caller's rights on a note, as the database computes them. */
export type NoteAccess = "owner" | "editor" | "viewer";

/** At most this many notes are pinned for one branch (enforced by the database). */
export const NOTE_BRANCH_PIN_LIMIT = 6;

/** The error a save returns when someone else saved the note in the meantime. */
export const NOTE_VERSION_CONFLICT = "NOTE_VERSION_CONFLICT";
/** The error a pin returns when the branch already has the most pinned notes. */
export const NOTE_PIN_LIMIT_ERROR = "NOTE_PIN_LIMIT";

export interface NotePerson {
  userId: string;
  name: string;
  avatarUrl: string | null;
}

export interface NoteShare {
  userId: string;
  canEdit: boolean;
}

export interface PlanningNote {
  id: string;
  /** The note's number in its organization (`NT-000001`), used in links. */
  noteNumber: string;
  branchId: string;
  title: string;
  content: RichTextValue;
  scope: NoteScope;
  branchCanEdit: boolean;
  pinnedForAudience: boolean;
  isImportant: boolean;
  importantDismissible: boolean;
  showUntil: string | null;
  /** Two columns wide on the Start screen (tables). */
  cardWide: boolean;
  /** Its own look: an icon name (NOTE_ICONS) and a colour (#RRGGBB); null = default. */
  icon: string | null;
  color: string | null;
  pinnedAt: string | null;
  pinnedBy: string | null;
  createdAt: string;
  version: number;
  createdBy: string;
  updatedBy: string | null;
  contentUpdatedAt: string;
  access: NoteAccess;
  /** The caller's own pin and hide state. */
  pinnedByMe: boolean;
  /** The version the caller hid on their Start, or null. */
  hiddenVersion: number | null;
  /** The caller's own place for the note on their Start; null = not arranged. */
  pinOrder: number | null;
}

/** A row of the notes list: the text is a short preview. */
export interface PlanningNoteListItem extends Omit<PlanningNote, "content"> {
  preview: string;
  shareCount: number;
}

export interface NoteRevision {
  version: number;
  title: string;
  content: RichTextValue;
  editedBy: string | null;
  editedAt: string;
}

/** What the caller may do with notes in the active branch. */
export interface NotePermissions {
  canCreate: boolean;
  canPublish: boolean;
  canMarkImportant: boolean;
  canManage: boolean;
}

/** At most this many notes show on the Start screen before "Show all". */
export const START_NOTES_VISIBLE = 8;

/** A note on the Start screen: shown unless the caller hid this version. */
export function isNoteHiddenOnStart(
  note: Pick<PlanningNote, "hiddenVersion" | "version" | "pinnedByMe">
) {
  if (note.pinnedByMe) return false;
  return note.hiddenVersion !== null && note.hiddenVersion >= note.version;
}

/** Whether the caller may hide a note from their Start. */
export function canHideNote(
  note: Pick<PlanningNote, "isImportant" | "importantDismissible" | "access" | "pinnedForAudience">
) {
  if (!note.pinnedForAudience) return false;
  if (note.access === "owner") return true;
  return !note.isImportant || note.importantDismissible;
}

/** A note number as typed or linked (`NT-000001`, `nt-1`), normalized; null when it is not one. */
export function parseNoteNumber(value: string): string | null {
  const match = /^NT-?(\d{1,9})$/i.exec(value.trim());
  return match ? `NT-${match[1]!.padStart(6, "0")}` : null;
}

/** A look the person saved for reuse (icon + colour). */
export interface NoteLookPreset {
  id: string;
  name: string;
  icon: string;
  color: string;
}
