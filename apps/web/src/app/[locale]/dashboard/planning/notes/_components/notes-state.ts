import {
  createLoader,
  createParser,
  createSerializer,
  parseAsArrayOf,
  parseAsInteger,
  parseAsNumberLiteral,
  parseAsString,
  parseAsStringLiteral,
  type inferParserType,
} from "nuqs/server";
import { matchesSearch, pageOf, sortRows } from "@/components/data-table/local-list";
import type { ColumnSet } from "@/components/data-table/columns";
import { parseNoteNumber, type PlanningNoteListItem } from "@/lib/types/planning-notes";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// The notes list's whole state is its address: the search, the filters, the
// sort, the page and the note open beside the list. Every note the person
// sees in the branch is loaded; the address picks among them.

export const NOTE_PAGE_SIZES = [20, 50, 100] as const;
export const NOTE_SORTS = ["updated", "title", "created"] as const;
/** Who sees the note. */
export const NOTE_SCOPE_FILTER = ["private", "branch", "people"] as const;
/** Where it is pinned on the Start screen. */
export const NOTE_START_FILTER = ["branch", "me", "none"] as const;
/** Whose note it is. */
export const NOTE_AUTHOR_FILTER = ["me", "others"] as const;

export const noteParsers = {
  q: parseAsString.withDefault(""),
  strona: parseAsInteger.withDefault(1),
  wierszy: parseAsNumberLiteral(NOTE_PAGE_SIZES).withDefault(50),
  sort: parseAsStringLiteral(NOTE_SORTS).withDefault("updated"),
  direction: parseAsStringLiteral(["asc", "desc"] as const).withDefault("desc"),
  /** The open note: its number (`NT-000001`); an id from an older link is accepted too. */
  selected: createParser({
    parse: (value) => parseNoteNumber(value) ?? (UUID_RE.test(value) ? value : null),
    serialize: (value: string) => value,
  }),
  zasieg: parseAsArrayOf(parseAsStringLiteral(NOTE_SCOPE_FILTER)).withDefault([]),
  start: parseAsArrayOf(parseAsStringLiteral(NOTE_START_FILTER)).withDefault([]),
  autor: parseAsArrayOf(parseAsStringLiteral(NOTE_AUTHOR_FILTER)).withDefault([]),
};

export type NoteState = inferParserType<typeof noteParsers>;
export const loadNoteState = createLoader(noteParsers);
export const serializeNoteState = createSerializer(noteParsers);

export function noteHref(path: string, state: NoteState, patch: Partial<NoteState> = {}) {
  return serializeNoteState(path, { ...state, ...patch });
}

/** Where a note stands on the caller's Start screen. */
export function startPlace(note: Pick<PlanningNoteListItem, "pinnedForAudience" | "pinnedByMe">) {
  if (note.pinnedForAudience) return "branch" as const;
  if (note.pinnedByMe) return "me" as const;
  return "none" as const;
}

/** The notes the address asks for, in its order. */
export function filterNotes(rows: PlanningNoteListItem[], state: NoteState, userId: string) {
  const matching = rows.filter(
    (note) =>
      matchesSearch(state.q, note.noteNumber, note.title, note.preview) &&
      (state.zasieg.length === 0 || state.zasieg.includes(note.scope)) &&
      (state.start.length === 0 || state.start.includes(startPlace(note))) &&
      (state.autor.length === 0 ||
        state.autor.includes(note.createdBy === userId ? "me" : "others"))
  );
  const valueOf = (note: PlanningNoteListItem) =>
    state.sort === "title"
      ? note.title
      : state.sort === "created"
        ? note.createdAt
        : note.contentUpdatedAt;
  return sortRows(matching, valueOf, state.direction, (note) => note.id);
}

/** The page of notes the address shows. */
export function notePage(rows: PlanningNoteListItem[], state: NoteState, userId: string) {
  return pageOf(filterNotes(rows, state, userId), state.strona, state.wierszy);
}

export function noteColumnSet(labels: Record<string, string>): ColumnSet<string> {
  const ids = ["scope", "start", "author", "updated"];
  return {
    ids,
    labels: Object.fromEntries(ids.map((id) => [id, labels[`column_${id}`]])),
    widths: { scope: 190, start: 80, author: 190, updated: 150 },
    shownByDefault: ids,
    pinned: { id: "title", label: labels.column_title, width: 380 },
  };
}
