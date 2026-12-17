import { queryOptions } from "@tanstack/react-query";
import {
  getNoteAction,
  listNoteLookPresetsAction,
  listNoteRevisionsAction,
  listNotesAction,
  listStartNotesAction,
} from "@/app/actions/planning/notes";

type Result<T> = { success: true; data: T } | { success: false; error: string };

function unwrap<T>(result: Result<T>): T {
  if ("error" in result) throw new Error(result.error);
  return result.data;
}

/** Cache keys of the notes; every change drops `all` (the list, the note and the Start). */
export const noteKeys = {
  all: (orgId: string) => ["planning-notes", orgId] as const,
  list: (orgId: string, branchId: string | null) =>
    ["planning-notes", orgId, "list", branchId] as const,
  note: (orgId: string, id: string) => ["planning-notes", orgId, "note", id] as const,
  revisions: (orgId: string, id: string) => ["planning-notes", orgId, "revisions", id] as const,
  start: (orgId: string, branchId: string | null) =>
    ["planning-notes", orgId, "start", branchId] as const,
  /** The caller's saved looks; not under `all`, a note change leaves them. */
  lookPresets: (orgId: string) => ["planning-note-looks", orgId] as const,
};

export const noteListQuery = (orgId: string, branchId: string | null) =>
  queryOptions({
    queryKey: noteKeys.list(orgId, branchId),
    queryFn: async () => unwrap(await listNotesAction()),
    staleTime: 15_000,
  });

export const noteQuery = (orgId: string, id: string) =>
  queryOptions({
    queryKey: noteKeys.note(orgId, id),
    queryFn: async () => unwrap(await getNoteAction({ id })),
    staleTime: 15_000,
  });

export const noteRevisionsQuery = (orgId: string, id: string) =>
  queryOptions({
    queryKey: noteKeys.revisions(orgId, id),
    queryFn: async () => unwrap(await listNoteRevisionsAction({ id })),
    staleTime: 15_000,
  });

export const startNotesQuery = (orgId: string, branchId: string | null) =>
  queryOptions({
    queryKey: noteKeys.start(orgId, branchId),
    queryFn: async () => unwrap(await listStartNotesAction()),
    staleTime: 30_000,
  });

export const noteLookPresetsQuery = (orgId: string) =>
  queryOptions({
    queryKey: noteKeys.lookPresets(orgId),
    queryFn: async () => unwrap(await listNoteLookPresetsAction()),
    staleTime: 60_000,
  });
