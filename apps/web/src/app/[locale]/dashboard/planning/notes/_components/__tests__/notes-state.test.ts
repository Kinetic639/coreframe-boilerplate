import { describe, expect, it } from "vitest";
import type { PlanningNoteListItem } from "@/lib/types/planning-notes";
import { filterNotes, loadNoteState, notePage, startPlace } from "../notes-state";

const ME = "00000000-0000-0000-0000-000000000001";
const OTHER = "00000000-0000-0000-0000-000000000002";

function note(patch: Partial<PlanningNoteListItem>): PlanningNoteListItem {
  return {
    id: "n",
    noteNumber: "NT-000001",
    icon: null,
    color: null,
    branchId: "b",
    title: "Notatka",
    scope: "branch",
    branchCanEdit: false,
    pinnedForAudience: false,
    isImportant: false,
    importantDismissible: true,
    showUntil: null,
    cardWide: false,
    pinnedAt: null,
    pinnedBy: null,
    createdAt: "2026-12-01T10:00:00Z",
    version: 1,
    createdBy: ME,
    updatedBy: ME,
    contentUpdatedAt: "2026-12-01T10:00:00Z",
    access: "owner",
    pinnedByMe: false,
    hiddenVersion: null,
    pinOrder: null,
    preview: "",
    shareCount: 0,
    ...patch,
  };
}

const rows = [
  note({
    id: "a",
    title: "Materiały do zleceń",
    preview: "Olej 5W-30",
    contentUpdatedAt: "2026-12-09T10:00:00Z",
    pinnedForAudience: true,
  }),
  note({
    id: "b",
    title: "Moje: do załatwienia",
    scope: "private",
    contentUpdatedAt: "2026-12-08T10:00:00Z",
    pinnedByMe: true,
  }),
  note({
    id: "c",
    title: "Kontakty",
    scope: "people",
    createdBy: OTHER,
    access: "viewer",
    contentUpdatedAt: "2026-12-07T10:00:00Z",
  }),
];

describe("notes list state", () => {
  it("sorts by the last change, newest first, by default", () => {
    const state = loadNoteState({});
    expect(filterNotes(rows, state, ME).map((n) => n.id)).toEqual(["a", "b", "c"]);
  });

  it("finds a note by the text inside it, without accents", () => {
    const state = loadNoteState({ q: "olej" });
    expect(filterNotes(rows, state, ME).map((n) => n.id)).toEqual(["a"]);
    expect(filterNotes(rows, loadNoteState({ q: "zalatwienia" }), ME).map((n) => n.id)).toEqual([
      "b",
    ]);
  });

  it("filters by scope, Start place and author", () => {
    expect(filterNotes(rows, loadNoteState({ zasieg: "people" }), ME).map((n) => n.id)).toEqual([
      "c",
    ]);
    expect(filterNotes(rows, loadNoteState({ start: "me" }), ME).map((n) => n.id)).toEqual(["b"]);
    expect(filterNotes(rows, loadNoteState({ autor: "others" }), ME).map((n) => n.id)).toEqual([
      "c",
    ]);
  });

  it("knows where a note stands on Start", () => {
    expect(startPlace(rows[0]!)).toBe("branch");
    expect(startPlace(rows[1]!)).toBe("me");
    expect(startPlace(rows[2]!)).toBe("none");
  });

  it("clamps a page past the end", () => {
    const page = notePage(rows, loadNoteState({ strona: "9", wierszy: "20" }), ME);
    expect(page.page).toBe(1);
    expect(page.totalCount).toBe(3);
  });
});
