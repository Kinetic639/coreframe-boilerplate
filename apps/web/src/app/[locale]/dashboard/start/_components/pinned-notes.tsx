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
  ArrowDownUp,
  ArrowUpRight,
  ExternalLink,
  EyeOff,
  GripVertical,
  MoreHorizontal,
  Pin,
  PinOff,
  Plus,
  X,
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
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { PanelIconLink } from "./panel-icon-link";
import { RichTextRenderer } from "@/components/primitives/rich-text/rich-text-renderer";
import { MemberProfilesProvider } from "@/components/planning/member-avatar";
import { PersonBadge, type PersonOption } from "@/components/people";
import { arrangeStartNotesAction, setMyNoteStateAction } from "@/app/actions/planning/notes";
import { canHideNote, isNoteHiddenOnStart, type PlanningNote } from "@/lib/types/planning-notes";
import { noteLook } from "@/lib/planning/note-look";
import {
  LOOK_EDGE,
  LOOK_GROUP_HOVER_TEXT,
  NoteLookIcon,
  lookAccent,
  lookHoverStyle,
} from "@/components/planning/notes";
import { cn } from "@/utils";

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
  const [previewId, setPreviewId] = useState<string | null>(null);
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
          <PanelIconLink
            href="/dashboard/planning/notes"
            label={t("startSection.allNotes")}
            className={visible.length > 1 ? "ml-0" : undefined}
          >
            <ArrowUpRight className="size-3.5" />
          </PanelIconLink>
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
                      // Phone: a swipe gallery. Wider: rows of cards that share the
                      // whole width (one note fills the row, more split it), two
                      // rows until "Show all".
                      "-mb-px -mr-px flex snap-x snap-mandatory overflow-x-auto [scrollbar-width:none]",
                      "sm:snap-none sm:flex-wrap sm:overflow-visible",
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
                        onOpen={() => setPreviewId(note.id)}
                      />
                    ))}
                  </div>
                </div>
              </SortableContext>
            </DndContext>
          </>
        )}

        {(overflowing || expanded) && !arranging ? (
          <div className="hidden justify-end border-t sm:flex">
            <button
              type="button"
              className="px-3 py-2 text-xs font-medium text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
              onClick={() => setExpanded((value) => !value)}
            >
              {expanded
                ? t("startSection.showLess")
                : t("startSection.showAll", { count: visible.length })}
            </button>
          </div>
        ) : null}
      </section>
      <NotePreviewDialog
        note={visible.find((note) => note.id === previewId) ?? null}
        people={people}
        onClose={() => setPreviewId(null)}
        onHide={(note) => {
          setPreviewId(null);
          void hide(note);
        }}
        onUnpinForMe={(note) => {
          setPreviewId(null);
          void unpinForMe(note);
        }}
      />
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
  onOpen,
}: {
  note: PlanningNote;
  people: PersonOption[];
  arranging: boolean;
  onHide: () => void;
  onUnpinForMe: () => void;
  onArrange: () => void;
  onOpen: () => void;
}) {
  const t = useTranslations("modules.planning.notes");
  const format = useFormatter();
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: note.id,
    disabled: !arranging,
  });
  const author = people.find((person) => person.user_id === note.createdBy) ?? null;
  const hideable = canHideNote(note);
  const href = noteInListHref(note.noteNumber);
  const look = noteLook(note);

  return (
    <article
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cn(
        "group group/look relative flex h-44 w-[85%] shrink-0 snap-start flex-col border-b border-r bg-card sm:w-auto sm:min-w-0",
        note.cardWide ? "sm:flex-[2_1_32rem]" : "sm:flex-[1_1_16rem]",
        isDragging && "z-10 shadow-lg ring-2 ring-primary/40"
      )}
    >
      {look ? <span aria-hidden="true" className={LOOK_EDGE} style={lookAccent(look)} /> : null}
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
        {look ? (
          <NoteLookIcon
            look={look}
            label={note.isImportant ? t("start.important") : undefined}
            className="size-[18px]"
          />
        ) : null}
        <button
          type="button"
          tabIndex={arranging ? -1 : undefined}
          onClick={onOpen}
          className={cn(
            "min-w-0 flex-1 truncate text-left text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            // Like a task row: hovering anywhere on the card colours the title.
            look ? LOOK_GROUP_HOVER_TEXT : "hover:text-primary",
            arranging && "pointer-events-none"
          )}
          style={lookHoverStyle(look)}
          title={note.title}
        >
          {note.title}
        </button>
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
              {note.pinnedByMe && !note.pinnedForAudience ? (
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
      <div
        aria-hidden="true"
        onClick={arranging ? undefined : onOpen}
        className={cn(
          "relative min-h-0 flex-1 cursor-pointer overflow-hidden px-3 text-muted-foreground",
          "[mask-image:linear-gradient(to_bottom,black_70%,transparent)]",
          arranging && "pointer-events-none"
        )}
      >
        <RichTextRenderer
          value={note.content}
          emptyText={t("emptyContent")}
          className="text-xs leading-relaxed [&_p]:my-0.5"
        />
      </div>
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
      </footer>
    </article>
  );
}

/** The note in the notes list (selected there), where it can be edited. */
function noteInListHref(noteNumber: string) {
  return { pathname: "/dashboard/planning/notes", query: { selected: noteNumber } } as const;
}

/** A note opened from Start: read it here, edit it in the notes list. */
function NotePreviewDialog({
  note,
  people,
  onClose,
  onHide,
  onUnpinForMe,
}: {
  note: PlanningNote | null;
  people: PersonOption[];
  onClose: () => void;
  onHide: (note: PlanningNote) => void;
  onUnpinForMe: (note: PlanningNote) => void;
}) {
  const t = useTranslations("modules.planning.notes");
  const format = useFormatter();
  const author = note ? (people.find((person) => person.user_id === note.createdBy) ?? null) : null;
  return (
    <Dialog open={note !== null} onOpenChange={(open) => (open ? null : onClose())}>
      <DialogContent
        hideClose
        className="flex max-h-[85vh] max-w-2xl flex-col gap-0 p-0"
        // Focus the text, not the first icon button: that would open its tooltip.
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          (event.currentTarget as HTMLElement)
            .querySelector<HTMLElement>("[data-preview-body]")
            ?.focus();
        }}
      >
        {note ? (
          <TooltipProvider delayDuration={300}>
            <header className="flex items-center gap-2 border-b py-2 pl-4 pr-2">
              {noteLook(note) ? (
                <NoteLookIcon
                  look={noteLook(note)!}
                  label={note.isImportant ? t("start.important") : undefined}
                  className="size-5"
                />
              ) : null}
              <DialogTitle className="min-w-0 flex-1 truncate text-base font-semibold">
                {note.title}
              </DialogTitle>
              <DialogDescription className="sr-only">{t("startSection.preview")}</DialogDescription>
              {note.pinnedByMe && !note.pinnedForAudience ? (
                <PreviewIconButton label={t("unpinForMe")} onClick={() => onUnpinForMe(note)}>
                  <PinOff className="size-4" />
                </PreviewIconButton>
              ) : null}
              {canHideNote(note) ? (
                <PreviewIconButton label={t("hideOnMyStart")} onClick={() => onHide(note)}>
                  <EyeOff className="size-4" />
                </PreviewIconButton>
              ) : null}
              <PreviewIconButton label={t("close")} onClick={onClose}>
                <X className="size-4" />
              </PreviewIconButton>
            </header>
            <div
              data-preview-body
              tabIndex={-1}
              className="min-h-0 flex-1 overflow-y-auto px-4 py-3 outline-none"
            >
              <RichTextRenderer value={note.content} emptyText={t("emptyContent")} />
            </div>
            <footer className="flex items-center gap-2 border-t px-4 py-2.5 text-xs text-muted-foreground">
              <PersonBadge
                userId={note.createdBy}
                name={author?.name}
                email={author?.email}
                avatarUrl={author?.avatar_url}
                avatarClassName="h-5 w-5"
                className="min-w-0"
              />
              <span aria-hidden="true">·</span>
              <span className="shrink-0 whitespace-nowrap">
                {format.relativeTime(new Date(note.contentUpdatedAt))}
              </span>
              <Button asChild variant="outline" size="sm" className="ml-auto h-8 gap-1.5 text-xs">
                <Link href={noteInListHref(note.noteNumber)}>
                  <ExternalLink className="size-3.5" />
                  {t("startSection.openInNotes")}
                </Link>
              </Button>
            </footer>
          </TooltipProvider>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function PreviewIconButton({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="h-8 w-8 shrink-0 text-muted-foreground"
          aria-label={label}
          onClick={onClick}
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}
