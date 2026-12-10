"use client";

import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { useFormatter, useTranslations } from "next-intl";
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  rectSortingStrategy,
  sortableKeyboardCoordinates,
  useSortable,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  AlertTriangle,
  ArrowDownUp,
  ExternalLink,
  EyeOff,
  GripVertical,
  Lock,
  MoreHorizontal,
  Pin,
  PinOff,
  Plus,
} from "lucide-react";
import { toast } from "react-toastify";
import { Link, useRouter } from "@/i18n/navigation";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { RichTextRenderer } from "@/components/primitives/rich-text/rich-text-renderer";
import { MemberProfilesProvider } from "@/components/planning/member-avatar";
import { PersonBadge, type PersonOption } from "@/components/people";
import { arrangeStartNotesAction, setMyNoteStateAction } from "@/app/actions/planning/notes";
import { canHideNote, isNoteHiddenOnStart, type PlanningNote } from "@/lib/types/planning-notes";
import { cn } from "@/utils";

/** A note changed in the last day shows "Updated". */
const FRESH_MS = 24 * 60 * 60 * 1000;

/**
 * The notes pinned for the person on Start: equal cards in a grid of at most
 * two rows ("Show all" opens the rest), a swipe gallery on a phone. Each
 * person arranges their own order by dragging, and hides what does not
 * concern them; a card opens the note's own page.
 */
export function PinnedNotes({
  notes: initialNotes,
  people,
  canCreate,
}: {
  notes: PlanningNote[];
  people: PersonOption[];
  canCreate: boolean;
}) {
  const t = useTranslations("modules.planning.notes");
  const router = useRouter();
  const [notes, setNotes] = useState(initialNotes);
  const [arranging, setArranging] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [overflowing, setOverflowing] = useState(false);
  const gridRef = useRef<HTMLDivElement>(null);

  // New notes from the server (after a refresh) replace the local copy.
  const [lastInitial, setLastInitial] = useState(initialNotes);
  if (initialNotes !== lastInitial) {
    setLastInitial(initialNotes);
    setNotes(initialNotes);
  }

  const visible = useMemo(() => notes.filter((note) => !isNoteHiddenOnStart(note)), [notes]);

  // Whether a third row exists (the grid shows two until "Show all").
  useLayoutEffect(() => {
    const element = gridRef.current;
    if (!element) return;
    const measure = () => setOverflowing(element.scrollHeight > element.clientHeight + 2);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [visible.length, expanded, arranging]);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  const hide = async (note: PlanningNote) => {
    setNotes((list) =>
      list.map((item) => (item.id === note.id ? { ...item, hiddenVersion: item.version } : item))
    );
    const result = await setMyNoteStateAction({ id: note.id, hidden: true });
    if (!result.success) {
      toast.error(t("errors.generic"));
      setNotes((list) => list.map((item) => (item.id === note.id ? note : item)));
      return;
    }
    toast.success(t("toasts.hiddenFromStart"));
  };

  const unpinForMe = async (note: PlanningNote) => {
    setNotes((list) =>
      note.pinnedForAudience
        ? list.map((item) => (item.id === note.id ? { ...item, pinnedByMe: false } : item))
        : list.filter((item) => item.id !== note.id)
    );
    const result = await setMyNoteStateAction({ id: note.id, pinned: false });
    if (!result.success) {
      toast.error(t("errors.generic"));
      setNotes(initialNotes);
    }
  };

  const onDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const from = visible.findIndex((note) => note.id === active.id);
    const to = visible.findIndex((note) => note.id === over.id);
    if (from < 0 || to < 0) return;
    const ordered = arrayMove(visible, from, to);
    const hidden = notes.filter((note) => isNoteHiddenOnStart(note));
    setNotes([...ordered, ...hidden]);
  };

  const finishArranging = async () => {
    setArranging(false);
    const ids = visible.map((note) => note.id);
    if (ids.length === 0) return;
    const result = await arrangeStartNotesAction({ ids });
    if (!result.success) {
      toast.error(t("errors.generic"));
      return;
    }
    router.refresh();
  };

  if (visible.length === 0 && !canCreate) return null;

  return (
    <MemberProfilesProvider userIds={visible.map((note) => note.createdBy)}>
      <section
        aria-labelledby="home-pinned-notes"
        className="overflow-hidden rounded-md border bg-card text-card-foreground"
      >
        <div className="flex items-center gap-2 border-b px-3 py-2">
          <Pin aria-hidden="true" className="size-3.5 text-muted-foreground" />
          <h2 id="home-pinned-notes" className="text-xs font-semibold uppercase tracking-wide">
            {t("startSection.title")}
          </h2>
          {visible.length > 0 ? (
            <span className="text-[10px] tabular-nums text-muted-foreground">{visible.length}</span>
          ) : null}
          {visible.length > 1 ? (
            <Button
              variant={arranging ? "default" : "ghost"}
              size="sm"
              className="-my-1 ml-auto h-6 gap-1.5 px-2 text-xs"
              onClick={() => (arranging ? void finishArranging() : setArranging(true))}
            >
              <ArrowDownUp className="size-3.5" />
              {arranging ? t("startSection.done") : t("startSection.arrange")}
            </Button>
          ) : null}
        </div>

        {visible.length === 0 ? (
          <Link
            href="/dashboard/planning/notes"
            className="flex items-center gap-2 px-3 py-3 text-xs text-muted-foreground transition-colors hover:text-primary"
          >
            <Plus className="size-3.5" />
            {t("startSection.empty")}
          </Link>
        ) : (
          <>
            {arranging ? (
              <p className="border-b px-3 py-2 text-xs text-muted-foreground">
                {t("startSection.arrangeHint")}
              </p>
            ) : null}
            <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
              <SortableContext
                items={visible.map((note) => note.id)}
                strategy={rectSortingStrategy}
              >
                <div className="overflow-hidden">
                  <div
                    ref={gridRef}
                    className={cn(
                      // Cells share 1px dividers like the other Start panels: each
                      // draws its right and bottom edge, the outer ones are clipped.
                      // Phone: a swipe gallery; wider: two rows until "Show all".
                      "-mb-px -mr-px flex snap-x snap-mandatory overflow-x-auto [scrollbar-width:none]",
                      "sm:grid sm:snap-none sm:auto-rows-[11rem] sm:grid-cols-[repeat(auto-fill,minmax(16rem,1fr))] sm:overflow-visible",
                      !expanded && !arranging && "sm:max-h-[22rem] sm:overflow-hidden"
                    )}
                  >
                    {visible.map((note) => (
                      <NoteCard
                        key={note.id}
                        note={note}
                        people={people}
                        arranging={arranging}
                        onHide={() => void hide(note)}
                        onUnpinForMe={() => void unpinForMe(note)}
                        onArrange={() => setArranging(true)}
                      />
                    ))}
                  </div>
                </div>
              </SortableContext>
            </DndContext>
          </>
        )}

        <div className="flex items-center border-t">
          <Link
            href="/dashboard/planning/notes"
            className="px-3 py-2 text-xs font-medium underline-offset-4 hover:underline"
          >
            {t("startSection.allNotes")}
          </Link>
          {(overflowing || expanded) && !arranging ? (
            <button
              type="button"
              className="ml-auto hidden px-3 py-2 text-xs font-medium text-muted-foreground underline-offset-4 hover:text-foreground hover:underline sm:block"
              onClick={() => setExpanded((value) => !value)}
            >
              {expanded
                ? t("startSection.showLess")
                : t("startSection.showAll", { count: visible.length })}
            </button>
          ) : null}
        </div>
      </section>
    </MemberProfilesProvider>
  );
}

function NoteCard({
  note,
  people,
  arranging,
  onHide,
  onUnpinForMe,
  onArrange,
}: {
  note: PlanningNote;
  people: PersonOption[];
  arranging: boolean;
  onHide: () => void;
  onUnpinForMe: () => void;
  onArrange: () => void;
}) {
  const t = useTranslations("modules.planning.notes");
  const format = useFormatter();
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: note.id,
    disabled: !arranging,
  });
  const author = people.find((person) => person.user_id === note.createdBy) ?? null;
  const fresh =
    Date.now() - new Date(note.contentUpdatedAt).getTime() < FRESH_MS && note.version > 1;
  const hideable = canHideNote(note);
  const href = {
    pathname: "/dashboard/planning/notes/[noteId]",
    params: { noteId: note.id },
  } as const;

  return (
    <article
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cn(
        "group relative flex h-44 w-[85%] shrink-0 snap-start flex-col border-b border-r bg-card sm:h-auto sm:w-auto",
        note.cardWide && "sm:col-span-2",
        isDragging && "z-10 shadow-lg ring-2 ring-primary/40"
      )}
    >
      {note.isImportant ? (
        <span aria-hidden="true" className="absolute inset-y-0 left-0 w-0.5 bg-amber-500" />
      ) : null}
      <header className="flex items-center gap-2 py-1.5 pl-3 pr-1.5">
        {arranging ? (
          <button
            type="button"
            className="-ml-1 cursor-grab touch-none rounded p-0.5 text-muted-foreground hover:bg-accent active:cursor-grabbing"
            aria-label={t("startSection.dragHandle", { title: note.title })}
            {...attributes}
            {...listeners}
          >
            <GripVertical className="size-3.5" />
          </button>
        ) : null}
        <Link
          href={href}
          tabIndex={arranging ? -1 : undefined}
          className={cn(
            "min-w-0 flex-1 truncate text-xs font-medium hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            arranging && "pointer-events-none"
          )}
          title={note.title}
        >
          {note.title}
        </Link>
        {note.isImportant ? (
          <span className="flex shrink-0 items-center gap-1 text-[10px] font-medium text-amber-600 dark:text-amber-400">
            {note.importantDismissible ? (
              <AlertTriangle aria-hidden="true" className="size-3" />
            ) : (
              <Lock aria-label={t("startSection.cannotHide")} className="size-3" />
            )}
            {t("start.important")}
          </span>
        ) : null}
        {!arranging ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="h-6 w-6 shrink-0 text-muted-foreground"
                aria-label={t("menu")}
              >
                <MoreHorizontal className="size-3.5" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56">
              <DropdownMenuItem asChild>
                <Link href={href}>
                  <ExternalLink className="mr-2 size-3.5" />
                  {t("startSection.open")}
                </Link>
              </DropdownMenuItem>
              {hideable ? (
                <DropdownMenuItem onSelect={onHide}>
                  <EyeOff className="mr-2 size-3.5" />
                  <span>
                    {t("hideOnMyStart")}
                    <span className="block text-xs text-muted-foreground">
                      {t("startSection.hideHint")}
                    </span>
                  </span>
                </DropdownMenuItem>
              ) : null}
              {note.pinnedByMe ? (
                <DropdownMenuItem onSelect={onUnpinForMe}>
                  <PinOff className="mr-2 size-3.5" />
                  {t("unpinForMe")}
                </DropdownMenuItem>
              ) : null}
              <DropdownMenuItem onSelect={onArrange}>
                <ArrowDownUp className="mr-2 size-3.5" />
                {t("startSection.arrange")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </header>
      <Link
        href={href}
        tabIndex={-1}
        aria-hidden="true"
        className={cn(
          "relative min-h-0 flex-1 overflow-hidden px-3 text-muted-foreground",
          "[mask-image:linear-gradient(to_bottom,black_70%,transparent)]",
          arranging && "pointer-events-none"
        )}
      >
        <RichTextRenderer
          value={note.content}
          emptyText={t("emptyContent")}
          className="text-xs leading-relaxed [&_p]:my-0.5"
        />
      </Link>
      <footer className="flex items-center gap-1.5 px-3 py-1.5 text-[10px] text-muted-foreground">
        <PersonBadge
          userId={note.createdBy}
          name={author?.name}
          email={author?.email}
          avatarUrl={author?.avatar_url}
          avatarClassName="h-4 w-4"
          className="min-w-0"
        />
        <span aria-hidden="true">·</span>
        <span className="shrink-0 whitespace-nowrap">
          {format.relativeTime(new Date(note.contentUpdatedAt))}
        </span>
        {fresh ? (
          <>
            <span aria-hidden="true">·</span>
            <span className="shrink-0 whitespace-nowrap font-medium text-foreground">
              {t("startSection.updated")}
            </span>
          </>
        ) : null}
      </footer>
    </article>
  );
}
