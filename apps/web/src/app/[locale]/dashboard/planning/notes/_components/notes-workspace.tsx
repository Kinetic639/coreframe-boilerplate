"use client";

import { useCallback, useMemo, useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useQueryStates } from "nuqs";
import { useFormatter, useTranslations } from "next-intl";
import { AlertTriangle, Loader2, Lock, MapPin, Pin, Plus, StickyNote, Users } from "lucide-react";
import { toast } from "react-toastify";
import { Button } from "@/components/ui/button";
import { FilterBar, type FilterField } from "@/components/data-table/filter-bar";
import type { ColumnLayout, ColumnSet, ColumnWidths } from "@/components/data-table/columns";
import { TableNavigationProvider } from "@/components/data-table/table-navigation";
import { ListPane } from "@/components/data-table/list-pane";
import { useListKeys } from "@/components/data-table/use-list-keys";
import { MemberProfilesProvider } from "@/components/planning/member-avatar";
import { PersonBadge, type PersonOption } from "@/components/people";
import { NoteEditor, noteKeys, noteListQuery, scopeText } from "@/components/planning/notes";
import { archiveNoteAction, createNoteAction } from "@/app/actions/planning/notes";
import type { NotePermissions, NoteScope, PlanningNoteListItem } from "@/lib/types/planning-notes";
import { cn } from "@/utils";
import {
  NOTE_AUTHOR_FILTER,
  NOTE_PAGE_SIZES,
  NOTE_SCOPE_FILTER,
  NOTE_START_FILTER,
  noteHref,
  notePage,
  noteParsers,
  startPlace,
  type NoteState,
} from "./notes-state";

/** Columns the list sorts by. */
const SORT_FIELD: Record<string, NoteState["sort"]> = { updated: "updated" };

/**
 * The notes: everything the person sees in the active branch (their own, the
 * branch's and the ones shared with them), with the open note beside the list
 * in the same editor as on its own page, built like the task editor.
 */
export function NotesWorkspace({
  orgId,
  branchId,
  branchName,
  initialNotes,
  path,
  set,
  layout: savedLayout,
  widths,
  cookie,
  labels,
  people,
  currentUserId,
  permissions,
}: {
  orgId: string;
  branchId: string;
  branchName: string | null;
  initialNotes: PlanningNoteListItem[];
  path: string;
  set: ColumnSet<string>;
  layout: ColumnLayout;
  widths: ColumnWidths;
  cookie: string;
  labels: Record<string, string>;
  people: PersonOption[];
  currentUserId: string;
  permissions: NotePermissions;
}) {
  const t = useTranslations("modules.planning.notes");
  const format = useFormatter();
  const queryClient = useQueryClient();
  const [state] = useQueryStates(noteParsers);
  const list = useQuery({ ...noteListQuery(orgId, branchId), initialData: initialNotes });
  const all = useMemo(() => list.data ?? [], [list.data]);
  const page = useMemo(() => notePage(all, state, currentUserId), [all, state, currentUserId]);
  const [layout, setLayout] = useState(savedLayout);
  const [creating, setCreating] = useState(false);
  /** The note just created: it opens with its title selected and its text editor open. */
  const [newId, setNewId] = useState<string | null>(null);

  /** Same page, new address: Next keeps useSearchParams in step with it. */
  const navigate = useCallback((href: string) => {
    window.history.pushState(null, "", href);
  }, []);
  const href = useCallback(
    (patch: Partial<NoteState>) => noteHref(path, state, patch),
    [path, state]
  );
  const preview = useCallback(
    (selected: string | null) => navigate(href({ selected })),
    [navigate, href]
  );
  const keys = useMemo(() => page.rows.map((row) => row.id), [page.rows]);
  useListKeys(keys, state.selected, preview);

  // A page past the end (a filter narrowed): go to the last one.
  useEffect(() => {
    if (state.strona !== page.page)
      window.history.replaceState(null, "", href({ strona: page.page }));
  }, [href, page.page, state.strona]);

  const refresh = useCallback(
    () => void queryClient.invalidateQueries({ queryKey: noteKeys.all(orgId) }),
    [orgId, queryClient]
  );

  /** One click: an empty note opens in the editor, everything is set there. */
  const createNow = async () => {
    setCreating(true);
    const result = await createNoteAction({ title: t("untitled"), scope: "private" });
    setCreating(false);
    if ("error" in result) {
      toast.error(
        result.error === "Insufficient permissions" ? t("errors.forbidden") : result.error
      );
      return;
    }
    setNewId(result.data.id);
    refresh();
    preview(result.data.id);
  };

  /** A new note closed untouched (default title, no text) is not kept. */
  const closeNote = (id: string) => {
    if (id === newId) {
      const note = queryClient.getQueryData<{ note: { title: string; version: number } }>(
        noteKeys.note(orgId, id)
      )?.note;
      if (note && note.version === 1 && note.title === t("untitled")) {
        void archiveNoteAction({ id }).then(refresh);
      }
      setNewId(null);
    }
    preview(null);
  };

  const personOf = (userId: string | null) =>
    userId ? (people.find((person) => person.user_id === userId) ?? null) : null;

  const fields: FilterField[] = [
    {
      kind: "list",
      id: "zasieg",
      label: labels.column_scope,
      options: NOTE_SCOPE_FILTER.map((value) => ({ value, label: t(`filters.scope.${value}`) })),
    },
    {
      kind: "list",
      id: "start",
      label: labels.column_start,
      options: NOTE_START_FILTER.map((value) => ({ value, label: t(`filters.start.${value}`) })),
    },
    {
      kind: "list",
      id: "autor",
      label: labels.column_author,
      options: NOTE_AUTHOR_FILTER.map((value) => ({ value, label: t(`filters.author.${value}`) })),
    },
  ];
  const order = ["title", ...layout.map((column) => column.id)].map((id) =>
    id === "scope" ? "zasieg" : id === "author" ? "autor" : id
  );

  const sortOf = (field: NoteState["sort"]) => ({
    href: href({
      sort: field,
      direction: state.sort === field && state.direction === "desc" ? "asc" : "desc",
      strona: 1,
      selected: null,
    }),
    direction: state.sort === field ? state.direction : null,
  });
  const rowHref = (row: PlanningNoteListItem) =>
    href({ selected: state.selected === row.id ? null : row.id });

  const ScopeIcon = ({ scope }: { scope: NoteScope }) => {
    const Icon = scope === "private" ? Lock : scope === "people" ? Users : MapPin;
    return <Icon className="size-3.5 shrink-0 text-muted-foreground" />;
  };

  const startCell = (row: PlanningNoteListItem) => {
    const place = startPlace(row);
    if (place === "none") return <span className="text-muted-foreground">—</span>;
    return (
      <span
        className={cn(
          "inline-flex items-center gap-1.5",
          place === "branch" ? "text-amber-700 dark:text-amber-300" : "text-muted-foreground"
        )}
      >
        {row.isImportant ? <AlertTriangle className="size-3.5" /> : <Pin className="size-3.5" />}
        {row.isImportant
          ? t("start.important")
          : place === "branch"
            ? row.scope === "people"
              ? t("start.forPeople")
              : t("start.forBranch")
            : t("start.forMe")}
      </span>
    );
  };

  const value = (row: PlanningNoteListItem, id: string) => {
    switch (id) {
      case "scope":
        return (
          <span className="inline-flex min-w-0 items-center gap-1.5">
            <ScopeIcon scope={row.scope} />
            <span className="truncate">
              {row.scope === "people" && row.shareCount > 0
                ? t("scope.peopleCount", { count: row.shareCount })
                : scopeText(t, row.scope, branchName)}
            </span>
          </span>
        );
      case "start":
        return startCell(row);
      case "author": {
        const person = personOf(row.createdBy);
        return (
          <PersonBadge
            userId={row.createdBy}
            name={person?.name}
            email={person?.email}
            avatarUrl={person?.avatar_url}
            avatarClassName="h-5 w-5"
          />
        );
      }
      case "updated":
        return (
          <span className="text-xs text-muted-foreground">
            {format.relativeTime(new Date(row.contentUpdatedAt))}
          </span>
        );
      default:
        return "—";
    }
  };
  const plainValue = (row: PlanningNoteListItem, id: string) => {
    if (id === "author") {
      const person = personOf(row.createdBy);
      return person?.name || person?.email || t("formerMember");
    }
    return value(row, id);
  };
  const filtered = !!(state.q || state.zasieg.length || state.start.length || state.autor.length);
  const selectedNote = all.find((note) => note.id === state.selected) ?? null;

  return (
    <TableNavigationProvider navigate={navigate}>
      <MemberProfilesProvider userIds={all.map((note) => note.createdBy)}>
        <section className="dt-list-view flex min-w-0 flex-col overflow-hidden rounded-lg border bg-background">
          <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b px-3 py-2.5 md:px-4">
            <div className="flex items-baseline gap-2">
              <h1 className="text-lg font-semibold tracking-tight">{labels.title}</h1>
              <span className="text-xs tabular-nums text-muted-foreground">{page.totalCount}</span>
            </div>
            {permissions.canCreate ? (
              <Button size="sm" onClick={() => void createNow()} disabled={creating}>
                {creating ? (
                  <Loader2 className="mr-1.5 size-3.5 animate-spin" />
                ) : (
                  <Plus className="mr-1.5 size-3.5" />
                )}
                {t("create")}
              </Button>
            ) : null}
          </header>
          <div className="dt-list-filter-row">
            <FilterBar
              parsers={noteParsers}
              fields={fields}
              resetOnChange={["strona", "selected"]}
              shallow
              order={order}
              search={{ label: labels.search, placeholder: labels.search }}
            />
          </div>
          <div className="flex min-h-0 min-w-0 flex-1">
            <ListPane
              rows={page.rows}
              totalCount={page.totalCount}
              page={page.page}
              size={state.wierszy}
              sizes={NOTE_PAGE_SIZES}
              selected={state.selected}
              rowKey={(row) => row.id}
              rowHref={rowHref}
              pageHref={(strona) => href({ strona, selected: null })}
              sizeHref={(wierszy) =>
                href({ wierszy: wierszy as NoteState["wierszy"], strona: 1, selected: null })
              }
              set={set}
              layout={layout}
              widths={widths}
              cookie={cookie}
              onLayoutChange={setLayout}
              sortOf={(id) => (SORT_FIELD[id] ? sortOf(SORT_FIELD[id]) : undefined)}
              pinnedSort={sortOf("title")}
              identity={(row) => (
                <>
                  <span className="flex size-7 shrink-0 items-center justify-center rounded-md border bg-muted/40">
                    {row.pinnedForAudience || row.pinnedByMe ? (
                      <Pin className="size-3.5 text-primary" />
                    ) : (
                      <StickyNote className="size-3.5 text-muted-foreground" />
                    )}
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate text-[13px] font-medium" title={row.title}>
                      {row.title}
                    </span>
                    <span className="block truncate text-[11px] leading-4 font-normal text-muted-foreground">
                      {row.preview || t("emptyContent")}
                    </span>
                  </span>
                </>
              )}
              value={value}
              plainValue={plainValue}
              badge={(row) => (startPlace(row) === "none" ? null : startCell(row))}
              cardHidden={["start"]}
              labels={labels}
              empty={filtered ? labels.empty : labels.emptyAll}
              loading={list.isPending}
              refreshing={list.isFetching && !list.isPending}
              error={list.isError ? list.error.message : null}
              onRetry={() => void list.refetch()}
              onPreview={preview}
            />
            {state.selected ? (
              <aside
                aria-label={selectedNote?.title ?? labels.title}
                className="dt-list-panel fixed inset-y-0 right-0 z-[var(--z-modal)] flex w-full max-w-5xl flex-col overflow-hidden border-l bg-background shadow-2xl xl:static xl:z-auto xl:min-w-0 xl:flex-1 xl:max-w-none xl:shadow-none"
              >
                <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
                  <NoteEditor
                    key={state.selected}
                    orgId={orgId}
                    noteId={state.selected}
                    people={people}
                    currentUserId={currentUserId}
                    permissions={permissions}
                    branchName={branchName}
                    showClose
                    onChanged={refresh}
                    isNew={state.selected === newId}
                    onOpenNote={preview}
                    onClose={() => closeNote(state.selected!)}
                  />
                </div>
              </aside>
            ) : null}
          </div>
        </section>
      </MemberProfilesProvider>
    </TableNavigationProvider>
  );
}
