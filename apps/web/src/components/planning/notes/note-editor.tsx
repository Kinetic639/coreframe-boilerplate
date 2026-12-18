"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import {
  AlertTriangle,
  Archive,
  Check,
  ChevronDown,
  EyeOff,
  ExternalLink,
  History,
  Link2,
  Loader2,
  Lock,
  MapPin,
  MoreHorizontal,
  Pin,
  PinOff,
  Plus,
  Share2,
  SmilePlus,
  Users,
  X,
} from "lucide-react";
import { toast } from "react-toastify";
import { getPathname, Link } from "@/i18n/navigation";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { CommentsThread } from "@/components/features/comments";
import { RichTextInlineField } from "@/components/primitives/rich-text/rich-text-inline-field";
import type { RichTextValue } from "@/components/primitives/rich-text/rich-text-types";
import { MemberProfilesProvider } from "@/components/planning/member-avatar";
import { PersonBadge, type PersonOption } from "@/components/people";
import { chipClass } from "@/components/planning/task-editor/task-editor-extras";
import {
  archiveNoteAction,
  saveNoteContentAction,
  setMyNoteStateAction,
  updateNoteSettingsAction,
} from "@/app/actions/planning/notes";
import {
  canHideNote,
  NOTE_BRANCH_PIN_LIMIT,
  NOTE_PIN_LIMIT_ERROR,
  NOTE_VERSION_CONFLICT,
  type NotePermissions,
  type NoteScope,
  type NoteShare,
  type PlanningNote,
} from "@/lib/types/planning-notes";
import type { UpdateNoteSettingsInput } from "@/lib/validations/planning-notes";
import { cn } from "@/utils";
import { noteKeys, noteQuery } from "./note-queries";
import { NoteShareDialog } from "./note-share-dialog";
import { NoteActivity } from "./note-activity";
import { NoteBreadcrumbs } from "./note-breadcrumbs";
import { NoteLookIcon, NoteLookPicker } from "./note-look";
import { noteLook } from "@/lib/planning/note-look";
import { ENTITY_MENTIONS } from "@/components/v2/mentions/mention-suggestion-list";
import { useDocumentMentionRenderer } from "@/components/v2/mentions/rich-text-with-mentions";

type NoteData = { note: PlanningNote; shares: NoteShare[] };
type Settings = Omit<UpdateNoteSettingsInput, "id">;

export interface NoteEditorProps {
  orgId: string;
  /** The note's id or its number (NT-000001). */
  noteId: string;
  /** The organization's people (sharing, names). */
  people: PersonOption[];
  currentUserId: string;
  /** The caller's note rights in the active branch. */
  permissions: NotePermissions;
  /** The note's branch, shown above the title. */
  branchName?: string | null;
  /** "Open full view" in the menu (left out on the note's own page). */
  showOpenFull?: boolean;
  /** A close button in the top bar (a side panel). */
  showClose?: boolean;
  onClose?: () => void;
  /** Every saved change, so the host can refresh its list. */
  onChanged?: () => void;
  /** A note just created: the title is selected and the text editor is open. */
  isNew?: boolean;
  /** Opens another note from the top bar; without it the note's own page opens. */
  onOpenNote?: (noteNumber: string) => void;
}

/**
 * One editor for a note wherever it opens (the notes list, its own page and
 * the Start screen), built like the task editor: the note on the left, its
 * details, comments and history on the right. Each setting saves on its own;
 * the text saves with Save and is checked against the version it started
 * from, so two people never overwrite each other.
 */
const UUID = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;

export function NoteEditor(props: NoteEditorProps) {
  // A note number (NT-000001) is looked up once; the note then lives under its id,
  // which every change of it updates.
  const byId = UUID.test(props.noteId);
  const lookup = useQuery({ ...noteQuery(props.orgId, props.noteId), enabled: !byId });
  const id = byId ? props.noteId : lookup.data?.note.id;
  const byIdQuery = useQuery({
    ...noteQuery(props.orgId, id ?? props.noteId),
    enabled: !!id,
    initialData: byId ? undefined : lookup.data,
  });
  const note = id ? byIdQuery : lookup;
  if (note.isPending || note.isError) {
    return (
      <>
        {props.showClose && props.onClose ? (
          <div className="flex h-12 shrink-0 items-center border-b px-3 sm:px-4">
            <CloseButton onClose={props.onClose} />
          </div>
        ) : null}
        {note.isPending ? <NoteEditorSkeleton /> : <NoteError message={note.error.message} />}
      </>
    );
  }
  return (
    <MemberProfilesProvider
      userIds={[
        note.data.note.createdBy,
        note.data.note.updatedBy,
        note.data.note.pinnedBy,
        ...note.data.shares.map((share) => share.userId),
      ]}
    >
      <NoteEditorBody key={note.data.note.id} {...props} data={note.data} />
    </MemberProfilesProvider>
  );
}

function NoteError({ message }: { message: string }) {
  const t = useTranslations("modules.planning.notes");
  return (
    <p className="p-6 text-sm text-destructive">
      {message === "Not found" ? t("errors.notFound") : message}
    </p>
  );
}

function CloseButton({ onClose }: { onClose: () => void }) {
  const t = useTranslations("modules.planning.notes");
  return (
    <Button
      variant="ghost"
      size="icon"
      className="h-8 w-8 shrink-0"
      onClick={onClose}
      aria-label={t("close")}
    >
      <X className="h-4 w-4" />
    </Button>
  );
}

/** A refusal from the server in the person's words. */
function useNoteErrorText() {
  const t = useTranslations("modules.planning.notes");
  return useCallback(
    (error: unknown) => {
      const message = error instanceof Error ? error.message : String(error ?? "");
      if (message === NOTE_PIN_LIMIT_ERROR) {
        return t("errors.pinLimit", { limit: NOTE_BRANCH_PIN_LIMIT });
      }
      if (message === "Insufficient permissions") return t("errors.forbidden");
      return message || t("errors.generic");
    },
    [t]
  );
}

async function unwrap<T>(
  promise: Promise<{ success: true; data: T } | { success: false; error: string }>
): Promise<T> {
  const result = await promise;
  if ("error" in result) throw new Error(result.error);
  return result.data;
}

function NoteEditorBody({
  orgId,
  data,
  people,
  currentUserId,
  permissions,
  branchName,
  showOpenFull = true,
  showClose = false,
  onClose,
  onChanged,
  isNew = false,
  onOpenNote,
}: NoteEditorProps & { data: NoteData }) {
  const t = useTranslations("modules.planning.notes");
  const format = useFormatter();
  const queryClient = useQueryClient();
  const errorText = useNoteErrorText();
  const { note, shares } = data;
  const key = noteKeys.note(orgId, note.id);

  const isOwner = note.access === "owner";
  const canEdit = note.access === "owner" || note.access === "editor";
  const isPrivate = note.scope === "private";
  // Only people who edit the note change it; pinning and "Ważne" also take
  // their own permission (the database checks the same).
  const canPinForAudience = canEdit && permissions.canPublish && !isPrivate;
  // The author may always take their own note off the Start screen.
  const canUnpinForAudience = canEdit && (permissions.canPublish || isOwner);
  const canMarkImportant = canEdit && permissions.canMarkImportant && !isPrivate;
  const canArchive = isOwner || (canEdit && permissions.canManage && !isPrivate);
  const canChangePin = note.pinnedForAudience ? canUnpinForAudience : canPinForAudience;

  const [conflict, setConflict] = useState(false);
  const [sharing, setSharing] = useState(false);

  const setNote = useCallback(
    (patch: Partial<PlanningNote>) =>
      queryClient.setQueryData<NoteData>(key, (current) =>
        current ? { ...current, note: { ...current.note, ...patch } } : current
      ),
    [key, queryClient]
  );

  const changed = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: noteKeys.all(orgId) });
    onChanged?.();
  }, [onChanged, orgId, queryClient]);

  const settings = useMutation({
    scope: { id: `planning-note-${note.id}` },
    mutationFn: (fields: Settings) => unwrap(updateNoteSettingsAction({ id: note.id, ...fields })),
    onMutate: (fields) => {
      const previous = queryClient.getQueryData<NoteData>(key)?.note;
      const next: Partial<PlanningNote> = {};
      if (fields.scope !== undefined) next.scope = fields.scope;
      if (fields.branchCanEdit !== undefined) next.branchCanEdit = fields.branchCanEdit;
      if (fields.pinnedForAudience !== undefined) {
        next.pinnedForAudience = fields.pinnedForAudience;
        if (!fields.pinnedForAudience) next.isImportant = false;
      }
      if (fields.isImportant !== undefined) {
        next.isImportant = fields.isImportant;
        if (fields.isImportant) next.pinnedForAudience = true;
      }
      if (fields.importantDismissible !== undefined)
        next.importantDismissible = fields.importantDismissible;
      if (fields.showUntil !== undefined) next.showUntil = fields.showUntil;
      if (fields.cardWide !== undefined) next.cardWide = fields.cardWide;
      if (fields.icon !== undefined) next.icon = fields.icon;
      if (fields.color !== undefined) next.color = fields.color;
      if (fields.scope === "private") {
        next.pinnedForAudience = false;
        next.isImportant = false;
        next.branchCanEdit = false;
      }
      setNote(next);
      return { previous };
    },
    onSuccess: changed,
    onError: (error, _fields, context) => {
      toast.error(errorText(error));
      if (context?.previous) setNote(context.previous);
    },
  });
  const saveSettings = settings.mutate;

  const myState = useMutation({
    scope: { id: `planning-note-${note.id}` },
    mutationFn: (change: { pinned?: boolean; hidden?: boolean }) =>
      unwrap(setMyNoteStateAction({ id: note.id, ...change })),
    onMutate: (change) => {
      // As the server: pinning for me shows the note again, hiding unpins it.
      if (change.pinned !== undefined) {
        setNote(change.pinned ? { pinnedByMe: true, hiddenVersion: null } : { pinnedByMe: false });
      }
      if (change.hidden !== undefined) {
        setNote(
          change.hidden
            ? { hiddenVersion: note.version, pinnedByMe: false }
            : { hiddenVersion: null }
        );
      }
    },
    onSuccess: (_data, change) => {
      if (change.hidden === true) toast.success(t("toasts.hidden"));
      if (change.pinned === true) toast.success(t("toasts.pinnedForMe"));
      changed();
    },
    onError: (error) => {
      toast.error(errorText(error));
      void queryClient.invalidateQueries({ queryKey: key });
    },
  });

  const content = useMutation({
    scope: { id: `planning-note-${note.id}` },
    mutationFn: async (fields: { title: string; content: RichTextValue }) => {
      // Always the newest version this editor knows of (a title save bumps it).
      const version = queryClient.getQueryData<NoteData>(key)?.note.version ?? note.version;
      return unwrap(
        saveNoteContentAction({
          id: note.id,
          version,
          title: fields.title,
          content: fields.content as { type: "doc"; content: unknown[] },
        })
      );
    },
    onSuccess: (saved, fields) => {
      setConflict(false);
      setNote({
        title: fields.title,
        content: fields.content,
        version: saved.version,
        contentUpdatedAt: saved.contentUpdatedAt,
        updatedBy: currentUserId,
      });
      void queryClient.invalidateQueries({ queryKey: noteKeys.revisions(orgId, note.id) });
      changed();
    },
    onError: (error) => {
      if (error instanceof Error && error.message === NOTE_VERSION_CONFLICT) {
        setConflict(true);
        return;
      }
      toast.error(errorText(error));
    },
  });

  /** Saves title and text; false keeps the text editor open (its draft stays). */
  const saveContent = async (fields: { title: string; content: RichTextValue }) => {
    try {
      await content.mutateAsync(fields);
      return true;
    } catch {
      return false;
    }
  };

  const [archiving, setArchiving] = useState(false);
  const archive = async () => {
    if (!window.confirm(t("archiveConfirm", { title: note.title }))) return;
    setArchiving(true);
    try {
      await unwrap(archiveNoteAction({ id: note.id }));
      toast.success(t("toasts.archived"));
      changed();
      onClose?.();
    } catch (error) {
      toast.error(errorText(error));
    } finally {
      setArchiving(false);
    }
  };

  const locale = useLocale();
  const copyLink = async () => {
    try {
      const path = getPathname({
        locale,
        href: {
          pathname: "/dashboard/planning/notes/[noteId]",
          params: { noteId: note.noteNumber },
        },
      });
      await navigator.clipboard.writeText(`${window.location.origin}${path}`);
      toast.success(t("toasts.linkCopied"));
    } catch {
      toast.error(t("errors.generic"));
    }
  };

  const reloadAfterConflict = () => {
    setConflict(false);
    void queryClient.invalidateQueries({ queryKey: key });
  };

  const formatDateTime = (value: string | null) =>
    value ? format.dateTime(new Date(value), { dateStyle: "medium", timeStyle: "short" }) : "—";
  const personOf = (userId: string | null) =>
    userId ? (people.find((person) => person.user_id === userId) ?? null) : null;
  const author = personOf(note.createdBy);
  const hideable = canHideNote(note);
  const hiddenNow = note.hiddenVersion !== null && note.hiddenVersion >= note.version;
  const startSummary = !note.pinnedForAudience
    ? t("start.none")
    : [
        note.scope === "people" ? t("start.forPeople") : t("start.forBranch"),
        note.isImportant ? t("start.important") : null,
      ]
        .filter(Boolean)
        .join(", ");
  const saving = settings.isPending || myState.isPending || content.isPending;

  const rootRef = useRef<HTMLDivElement>(null);
  const wide = useWideLayout(rootRef);
  const renderMention = useDocumentMentionRenderer(note.content);
  const [chosenTab, setChosenTab] = useState<EditorTab | null>(null);
  const tab: EditorTab =
    chosenTab === null || (wide && chosenTab === "note") ? (wide ? "details" : "note") : chosenTab;

  const toolbar = (
    <div className="flex h-12 shrink-0 items-center gap-2 border-b px-3 sm:px-4">
      {showClose && onClose ? <CloseButton onClose={onClose} /> : null}
      <NoteBreadcrumbs
        orgId={orgId}
        note={note}
        scopeLabel={scopeText(t, note.scope, branchName)}
        onOpenNote={onOpenNote}
      />
      <div className="ml-auto flex shrink-0 items-center gap-1">
        <SaveIndicator saving={saving} saved={settings.isSuccess || content.isSuccess} />
        {canEdit ? (
          <StartButton
            note={note}
            canPin={canPinForAudience}
            canUnpin={canUnpinForAudience}
            onAudience={(pinnedForAudience) => saveSettings({ pinnedForAudience })}
            onMine={(pinned) => myState.mutate({ pinned })}
          />
        ) : !note.pinnedForAudience ? (
          <IconToggle
            label={note.pinnedByMe ? t("unpinForMe") : t("pinForMe")}
            pressed={note.pinnedByMe}
            onClick={() => myState.mutate({ pinned: !note.pinnedByMe })}
          >
            <Pin className="h-4 w-4" />
          </IconToggle>
        ) : null}
        {canMarkImportant ? (
          <IconToggle
            label={note.isImportant ? t("start.unmarkImportant") : t("settings.important")}
            pressed={note.isImportant}
            tone="important"
            onClick={() => saveSettings({ isImportant: !note.isImportant })}
          >
            <AlertTriangle className="h-4 w-4" />
          </IconToggle>
        ) : null}
        {!canEdit && hideable ? (
          <IconToggle
            label={hiddenNow ? t("showOnMyStart") : t("hideOnMyStart")}
            pressed={hiddenNow}
            onClick={() => myState.mutate({ hidden: !hiddenNow })}
          >
            <EyeOff className="h-4 w-4" />
          </IconToggle>
        ) : null}
      </div>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" className="h-8 w-8 shrink-0" aria-label={t("menu")}>
            <MoreHorizontal className="h-4 w-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-60">
          {showOpenFull ? (
            <DropdownMenuItem asChild>
              <Link
                href={{
                  pathname: "/dashboard/planning/notes/[noteId]",
                  params: { noteId: note.noteNumber },
                }}
              >
                <ExternalLink className="mr-2 h-3.5 w-3.5" />
                {t("openFull")}
              </Link>
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuItem onSelect={() => void copyLink()}>
            <Link2 className="mr-2 h-3.5 w-3.5" />
            {t("copyLink")}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          {!note.pinnedForAudience ? (
            <DropdownMenuItem onSelect={() => myState.mutate({ pinned: !note.pinnedByMe })}>
              {note.pinnedByMe ? (
                <PinOff className="mr-2 h-3.5 w-3.5" />
              ) : (
                <Pin className="mr-2 h-3.5 w-3.5" />
              )}
              {note.pinnedByMe ? t("unpinForMe") : t("pinForMe")}
            </DropdownMenuItem>
          ) : null}
          {hideable ? (
            <DropdownMenuItem onSelect={() => myState.mutate({ hidden: !hiddenNow })}>
              <EyeOff className="mr-2 h-3.5 w-3.5" />
              {hiddenNow ? t("showOnMyStart") : t("hideOnMyStart")}
            </DropdownMenuItem>
          ) : null}
          {isOwner ? (
            <DropdownMenuItem onSelect={() => setSharing(true)}>
              <Share2 className="mr-2 h-3.5 w-3.5" />
              {t("share")}
            </DropdownMenuItem>
          ) : null}
          {canArchive ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                className="text-destructive focus:text-destructive"
                disabled={archiving}
                onSelect={() => void archive()}
              >
                <Archive className="mr-2 h-3.5 w-3.5" />
                {t("archive")}
              </DropdownMenuItem>
            </>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );

  const headingLook = noteLook(note);
  const heading = (
    <div className="space-y-4 px-4 pt-4 sm:px-6">
      <div className="flex items-start gap-2">
        {canEdit ? (
          <NoteLookPicker
            orgId={orgId}
            value={{ icon: note.icon, color: note.color }}
            isImportant={note.isImportant}
            onChange={(next) => saveSettings(next)}
          >
            {(look) => (
              <button
                type="button"
                aria-label={t("look.change")}
                title={t("look.change")}
                className={cn(
                  "mt-0.5 grid size-10 shrink-0 place-items-center rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  look
                    ? "hover:opacity-80"
                    : "text-muted-foreground/60 hover:bg-accent hover:text-foreground"
                )}
              >
                {look ? (
                  <NoteLookIcon look={look} badge className="size-10 rounded-lg" />
                ) : (
                  <SmilePlus className="size-5" />
                )}
              </button>
            )}
          </NoteLookPicker>
        ) : headingLook ? (
          <NoteLookIcon
            look={headingLook}
            badge
            label={note.isImportant ? t("start.important") : undefined}
            className="mt-0.5 size-10 rounded-lg"
          />
        ) : null}
        <div className="min-w-0 flex-1">
          <TitleField
            value={note.title}
            autoFocus={isNew}
            disabled={!canEdit}
            onSave={(title) => void saveContent({ title, content: note.content })}
          />
        </div>
      </div>
      {conflict ? (
        <div className="flex flex-wrap items-center gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm">
          <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
          <span className="min-w-0 flex-1">{t("conflict.text")}</span>
          <Button size="sm" variant="outline" onClick={reloadAfterConflict}>
            {t("conflict.reload")}
          </Button>
        </div>
      ) : null}
      <div
        className={cn(
          "flex gap-x-5 gap-y-3",
          wide
            ? "flex-wrap"
            : "-mx-4 overflow-x-auto px-4 pb-1 [scrollbar-width:none] sm:-mx-6 sm:px-6"
        )}
      >
        <Property label={t("fields.scope")}>
          {isOwner ? (
            <ScopeChip
              scope={note.scope}
              shareCount={shares.length}
              branchName={branchName}
              onChange={(scope) => {
                if (scope === "people") setSharing(true);
                if (scope !== note.scope) saveSettings({ scope });
              }}
            />
          ) : (
            <ReadOnlyValue icon={note.scope === "people" ? Users : MapPin}>
              {note.scope === "people" && shares.length > 0
                ? t("scope.peopleCount", { count: shares.length })
                : scopeText(t, note.scope, branchName)}
            </ReadOnlyValue>
          )}
        </Property>
        {!isPrivate ? (
          <Property label={t("fields.editing")}>
            {!isOwner ? (
              <ReadOnlyValue icon={canEdit ? Users : Lock}>
                {note.scope === "people"
                  ? t("editing.byShare")
                  : note.branchCanEdit
                    ? t("editing.branch")
                    : t("editing.author")}
              </ReadOnlyValue>
            ) : note.scope === "branch" ? (
              <EditingChip
                branchCanEdit={note.branchCanEdit}
                onChange={(branchCanEdit) => saveSettings({ branchCanEdit })}
              />
            ) : (
              <Button
                variant="outline"
                size="sm"
                className={chipClass}
                onClick={() => setSharing(true)}
              >
                <Users className="h-3.5 w-3.5" />
                {t("editing.byShare")}
              </Button>
            )}
          </Property>
        ) : null}
        <Property label={t("fields.author")}>
          <div className="flex h-8 items-center text-sm">
            <PersonBadge
              userId={note.createdBy}
              name={author?.name}
              email={author?.email}
              avatarUrl={author?.avatar_url}
              avatarClassName="h-5 w-5"
            />
          </div>
        </Property>
      </div>
    </div>
  );

  const work = (
    <div className="px-4 py-5 sm:px-6">
      <RichTextInlineField
        startEditing={isNew}
        mention={ENTITY_MENTIONS}
        renderMention={renderMention}
        value={note.content}
        emptyText={t("emptyContent")}
        draftKey={`planning-note:${note.id}`}
        disabled={!canEdit}
        saving={content.isPending}
        placeholder={t("contentPlaceholder")}
        contentClassName="min-h-[220px] [&_.ProseMirror]:min-h-[200px]"
        onSave={(rich) => saveContent({ title: note.title, content: rich })}
        labels={{
          edit: t("edit"),
          save: t("save"),
          saving: t("saving"),
          cancel: t("cancel"),
          unsaved: t("unsaved"),
          emptyCta: t("addContent"),
        }}
      />
    </div>
  );

  const details = (
    <div className="surface-stack space-y-4 p-3">
      <section className="space-y-1">
        <SideHeading>{t("details.sharing")}</SideHeading>
        <SideRow label={t("fields.scope")}>{scopeText(t, note.scope, branchName)}</SideRow>
        {note.scope === "branch" ? (
          <SideRow label={t("fields.editing")}>
            {note.branchCanEdit ? t("editing.branch") : t("editing.author")}
          </SideRow>
        ) : null}
        {shares.length > 0 ? (
          <ul className="space-y-1.5 pt-1">
            {shares.map((share) => {
              const person = personOf(share.userId);
              return (
                <li key={share.userId} className="flex items-center justify-between gap-2 text-sm">
                  <PersonBadge
                    userId={share.userId}
                    name={person?.name}
                    email={person?.email}
                    avatarUrl={person?.avatar_url}
                    avatarClassName="h-5 w-5"
                  />
                  <span className="shrink-0 text-xs text-muted-foreground">
                    {share.canEdit ? t("share.canEdit") : t("share.canRead")}
                  </span>
                </li>
              );
            })}
          </ul>
        ) : null}
        {isOwner ? (
          <Button
            variant="outline"
            size="sm"
            className="mt-2 w-full justify-start gap-1.5"
            onClick={() => setSharing(true)}
          >
            <Plus className="h-3.5 w-3.5" />
            {t("share.addPeople")}
          </Button>
        ) : null}
      </section>

      <section className="space-y-1">
        <SideHeading>{t("details.start")}</SideHeading>
        {canChangePin ? (
          <SwitchRow
            label={t("settings.pinForBranch")}
            hint={t("settings.pinForBranchHint", { limit: NOTE_BRANCH_PIN_LIMIT })}
            checked={note.pinnedForAudience}
            onChange={(pinnedForAudience) => saveSettings({ pinnedForAudience })}
          />
        ) : (
          <SideRow label={t("details.audienceStart")}>{startSummary}</SideRow>
        )}
        {canMarkImportant ? (
          <>
            <SwitchRow
              label={t("settings.important")}
              hint={t("settings.importantHint")}
              checked={note.isImportant}
              onChange={(isImportant) => saveSettings({ isImportant })}
            />
            {note.isImportant ? (
              <SwitchRow
                label={t("settings.dismissible")}
                hint={t("settings.dismissibleHint")}
                checked={note.importantDismissible}
                onChange={(importantDismissible) => saveSettings({ importantDismissible })}
              />
            ) : null}
          </>
        ) : null}
        {note.pinnedForAudience ? (
          canUnpinForAudience ? (
            <ShowUntilRow
              value={note.showUntil}
              onChange={(showUntil) => saveSettings({ showUntil })}
            />
          ) : (
            <SideRow label={t("settings.showUntil")}>
              {note.showUntil
                ? format.dateTime(new Date(note.showUntil), { dateStyle: "medium" })
                : t("settings.noEnd")}
            </SideRow>
          )
        ) : null}
        {canEdit ? (
          <SwitchRow
            label={t("settings.wide")}
            hint={t("settings.wideHint")}
            checked={note.cardWide}
            onChange={(cardWide) => saveSettings({ cardWide })}
          />
        ) : null}
      </section>

      {/* A note pinned for everyone is already on my Start: I can only hide it.
          Otherwise I can pin it just for me. */}
      {!note.pinnedForAudience || hideable ? (
        <section className="space-y-1">
          <SideHeading>{t("details.myStart")}</SideHeading>
          {note.pinnedForAudience ? (
            <SwitchRow
              label={t("hideOnMyStart")}
              hint={t("settings.hideHint")}
              checked={hiddenNow}
              onChange={(hidden) => myState.mutate({ hidden })}
            />
          ) : (
            <SwitchRow
              label={t("settings.pinForMe")}
              hint={t("settings.pinForMeHint")}
              checked={note.pinnedByMe}
              onChange={(pinned) => myState.mutate({ pinned })}
            />
          )}
        </section>
      ) : null}

      <section className="space-y-2">
        <SideHeading>{t("details.actions")}</SideHeading>
        <div className="grid grid-cols-1 gap-2 min-[380px]:grid-cols-2">
          {isOwner ? (
            <Button
              variant="outline"
              size="sm"
              className="w-full justify-start gap-1.5"
              onClick={() => setSharing(true)}
            >
              <Share2 className="h-3.5 w-3.5" />
              {t("share")}
            </Button>
          ) : null}
          <Button
            variant="outline"
            size="sm"
            className="w-full justify-start gap-1.5"
            onClick={() => setChosenTab("activity")}
          >
            <History className="h-3.5 w-3.5" />
            {t("versions", { count: note.version })}
          </Button>
          {canArchive ? (
            <Button
              variant="outline"
              size="sm"
              className="w-full justify-start gap-1.5 text-destructive hover:text-destructive"
              disabled={archiving}
              onClick={() => void archive()}
            >
              <Archive className="h-3.5 w-3.5" />
              {t("archive")}
            </Button>
          ) : null}
        </div>
      </section>

      <section className="space-y-1 text-xs text-muted-foreground">
        <p>
          {t("details.created")}:{" "}
          <span className="text-foreground">
            {author?.name || author?.email || t("formerMember")}, {formatDateTime(note.createdAt)}
          </span>
        </p>
        <p>
          {t("details.updated")}:{" "}
          <span className="text-foreground">{formatDateTime(note.contentUpdatedAt)}</span>
        </p>
      </section>
    </div>
  );

  const comments = (
    <div className="p-4">
      <CommentsThread
        targetType="planning.note"
        targetId={note.id}
        density="compact"
        composer="top"
        showTitle={false}
        labels={{
          title: t("comments.title"),
          empty: t("comments.empty"),
          placeholder: t("comments.placeholder"),
          submit: t("comments.submit"),
        }}
      />
    </div>
  );

  const activity = (
    <div className="p-4">
      <NoteActivity
        orgId={orgId}
        note={note}
        people={people}
        canRestore={canEdit}
        onRestore={(revision) => saveContent({ title: revision.title, content: revision.content })}
      />
    </div>
  );

  const tabs: { id: EditorTab; label: string }[] = [
    ...(wide ? [] : [{ id: "note" as const, label: t("tabs.note") }]),
    { id: "details", label: t("tabs.details") },
    { id: "comments", label: t("tabs.comments") },
    { id: "activity", label: t("tabs.activity") },
  ];

  const tabBar = (
    <div role="tablist" aria-label={t("tabs.label")} className="flex gap-1 rounded-lg bg-muted p-1">
      {tabs.map((item) => (
        <button
          key={item.id}
          type="button"
          role="tab"
          id={`note-tab-${item.id}`}
          aria-selected={tab === item.id}
          aria-controls={`note-panel-${item.id}`}
          onClick={() => setChosenTab(item.id)}
          className={cn(
            "flex h-8 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-md px-2 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground sm:text-sm",
            tab === item.id && "bg-background text-foreground shadow-sm"
          )}
        >
          <span className="truncate">{item.label}</span>
        </button>
      ))}
    </div>
  );

  const panel = (id: EditorTab, node: React.ReactNode) => (
    <div
      role="tabpanel"
      id={`note-panel-${id}`}
      aria-labelledby={`note-tab-${id}`}
      hidden={tab !== id}
    >
      {node}
    </div>
  );

  return (
    <TooltipProvider delayDuration={300}>
      <div ref={rootRef} className="flex min-h-0 flex-1 flex-col">
        {toolbar}
        {wide ? (
          <div className="flex min-h-0 flex-1">
            <div className="min-h-0 min-w-0 flex-1 overflow-y-auto">
              {heading}
              {work}
            </div>
            <aside className="flex min-h-0 w-[22rem] shrink-0 flex-col border-l bg-surface-inset xl:w-96">
              <div className="shrink-0 p-3 pb-0">{tabBar}</div>
              <div className="min-h-0 flex-1 overflow-y-auto">
                {panel("details", details)}
                {panel("comments", comments)}
                {panel("activity", activity)}
              </div>
            </aside>
          </div>
        ) : (
          <div className="min-h-0 flex-1 overflow-y-auto [--rich-text-toolbar-top:calc(3.5rem+1px)]">
            {heading}
            <div className="sticky top-0 z-20 mt-3 border-b bg-background/95 px-4 py-2 backdrop-blur sm:px-6">
              {tabBar}
            </div>
            {panel("note", work)}
            {panel("details", details)}
            {panel("comments", comments)}
            {panel("activity", activity)}
          </div>
        )}
        {isOwner ? (
          <NoteShareDialog
            open={sharing}
            onOpenChange={setSharing}
            note={note}
            shares={shares}
            people={people}
            currentUserId={currentUserId}
            onSaved={changed}
          />
        ) : null}
      </div>
    </TooltipProvider>
  );
}

type EditorTab = "note" | "details" | "comments" | "activity";

/** Wide enough for the note on the left and its tabs on the right (as the task editor). */
const WIDE_LAYOUT_MIN_WIDTH = 820;

function useWideLayout(ref: React.RefObject<HTMLElement | null>) {
  const [wide, setWide] = useState(true);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const measure = () => setWide(element.getBoundingClientRect().width >= WIDE_LAYOUT_MIN_WIDTH);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);
  return wide;
}

type Translate = ReturnType<typeof useTranslations<"modules.planning.notes">>;

export function scopeText(t: Translate, scope: NoteScope, branchName?: string | null) {
  if (scope === "private") return t("scope.private");
  if (scope === "people") return t("scope.people");
  return branchName ? t("scope.branchNamed", { branch: branchName }) : t("scope.branch");
}

function ScopeChip({
  scope,
  shareCount,
  branchName,
  onChange,
}: {
  scope: NoteScope;
  shareCount: number;
  branchName?: string | null;
  onChange: (scope: NoteScope) => void;
}) {
  const t = useTranslations("modules.planning.notes");
  const Icon = scope === "private" ? Lock : scope === "people" ? Users : MapPin;
  const label =
    scope === "people" && shareCount > 0
      ? t("scope.peopleCount", { count: shareCount })
      : scopeText(t, scope, branchName);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm" className={chipClass}>
          <Icon className="h-3.5 w-3.5 text-muted-foreground" />
          <span className="max-w-[14rem] truncate">{label}</span>
          <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-72">
        <DropdownMenuLabel>{t("fields.scope")}</DropdownMenuLabel>
        {(["private", "branch", "people"] as const).map((item) => (
          <DropdownMenuItem key={item} onSelect={() => onChange(item)} className="items-start">
            <div className="min-w-0 flex-1">
              <p>{scopeText(t, item, branchName)}</p>
              <p className="text-xs text-muted-foreground">{t(`scope.${item}Hint`)}</p>
            </div>
            {item === scope ? <Check className="ml-2 mt-0.5 h-3.5 w-3.5" /> : null}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function EditingChip({
  branchCanEdit,
  onChange,
}: {
  branchCanEdit: boolean;
  onChange: (branchCanEdit: boolean) => void;
}) {
  const t = useTranslations("modules.planning.notes");
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm" className={chipClass}>
          <Users className="h-3.5 w-3.5 text-muted-foreground" />
          {branchCanEdit ? t("editing.branch") : t("editing.author")}
          <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64">
        {[false, true].map((value) => (
          <DropdownMenuItem key={String(value)} onSelect={() => onChange(value)}>
            <span className="flex-1">{value ? t("editing.branch") : t("editing.author")}</span>
            {value === branchCanEdit ? <Check className="h-3.5 w-3.5" /> : null}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** An icon button that stays pressed while its setting is on; its name shows as a tooltip. */
function IconToggle({
  label,
  pressed,
  tone = "primary",
  onClick,
  children,
}: {
  label: string;
  pressed: boolean;
  tone?: "primary" | "important";
  onClick?: () => void;
  children: React.ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          aria-label={label}
          aria-pressed={pressed}
          onClick={onClick}
          className={cn(
            "h-8 w-8 shrink-0 border border-transparent text-muted-foreground",
            pressed &&
              (tone === "important"
                ? "border-amber-500/40 bg-amber-500/10 text-amber-600 hover:bg-amber-500/15 hover:text-amber-600 dark:text-amber-400 dark:hover:text-amber-400"
                : "border-primary/40 bg-primary/10 text-primary hover:bg-primary/15 hover:text-primary")
          )}
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

/** Where the note shows on Start, as one pin icon; the menu pins it for others or just for me. */
function StartButton({
  note,
  canPin,
  canUnpin,
  onAudience,
  onMine,
}: {
  note: PlanningNote;
  canPin: boolean;
  canUnpin: boolean;
  onAudience: (pinned: boolean) => void;
  onMine: (pinned: boolean) => void;
}) {
  const t = useTranslations("modules.planning.notes");
  const label = note.pinnedForAudience
    ? note.scope === "people"
      ? t("start.forPeople")
      : t("start.forBranch")
    : note.pinnedByMe
      ? t("start.forMe")
      : t("start.none");
  const active = note.pinnedForAudience || note.pinnedByMe;
  const audienceItem = note.pinnedForAudience ? (
    canUnpin ? (
      <DropdownMenuItem onSelect={() => onAudience(false)}>
        <PinOff className="mr-2 h-3.5 w-3.5" />
        {note.scope === "people" ? t("start.unpinForPeople") : t("start.unpinForBranch")}
      </DropdownMenuItem>
    ) : null
  ) : canPin ? (
    <DropdownMenuItem onSelect={() => onAudience(true)}>
      <Pin className="mr-2 h-3.5 w-3.5" />
      {note.scope === "people" ? t("start.pinForPeople") : t("start.pinForBranch")}
    </DropdownMenuItem>
  ) : null;
  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              aria-label={`${t("fields.start")}: ${label}`}
              className={cn(
                "h-8 w-8 shrink-0 border border-transparent text-muted-foreground",
                active &&
                  "border-primary/40 bg-primary/10 text-primary hover:bg-primary/15 hover:text-primary"
              )}
            >
              <Pin className="h-4 w-4" />
            </Button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent>{`${t("fields.start")}: ${label}`}</TooltipContent>
      </Tooltip>
      <DropdownMenuContent align="end" className="w-64">
        {audienceItem}
        {!note.pinnedForAudience ? (
          <DropdownMenuItem onSelect={() => onMine(!note.pinnedByMe)}>
            {note.pinnedByMe ? (
              <PinOff className="mr-2 h-3.5 w-3.5" />
            ) : (
              <Pin className="mr-2 h-3.5 w-3.5" />
            )}
            {note.pinnedByMe ? t("unpinForMe") : t("pinForMe")}
          </DropdownMenuItem>
        ) : null}
        {!audienceItem && !note.pinnedForAudience ? (
          <p className="px-2 py-1.5 text-xs text-muted-foreground">
            {note.scope === "private" ? t("settings.privateHint") : t("start.noPublishHint")}
          </p>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** A setting the caller cannot change, as plain text (no button look). */
function ReadOnlyValue({
  icon: Icon,
  children,
}: {
  icon: typeof Users;
  children: React.ReactNode;
}) {
  return (
    <div className="flex h-8 items-center gap-1.5 text-sm">
      <Icon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
      <span className="max-w-[16rem] truncate">{children}</span>
    </div>
  );
}

function SwitchRow({
  label,
  hint,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <label
      className={cn(
        "flex cursor-pointer items-start gap-3 border-b border-border/60 py-2 text-sm last:border-b-0",
        disabled && "cursor-default opacity-60"
      )}
    >
      <Switch
        checked={checked}
        disabled={disabled}
        onCheckedChange={onChange}
        className="mt-0.5 shrink-0"
      />
      <span className="min-w-0">
        <span className="block">{label}</span>
        {hint ? <span className="block text-xs text-muted-foreground">{hint}</span> : null}
      </span>
    </label>
  );
}

function ShowUntilRow({
  value,
  onChange,
}: {
  value: string | null;
  onChange: (value: string | null) => void;
}) {
  const t = useTranslations("modules.planning.notes");
  const day = value ? value.slice(0, 10) : "";
  return (
    <div className="flex items-center justify-between gap-3 border-b border-border/60 py-2 text-sm">
      <span>{t("settings.showUntil")}</span>
      <div className="flex items-center gap-1">
        <Input
          type="date"
          value={day}
          aria-label={t("settings.showUntil")}
          className="h-8 w-[9.5rem]"
          onChange={(event) => {
            const next = event.target.value;
            // The end of that day, local time.
            onChange(next ? new Date(`${next}T23:59:59`).toISOString() : null);
          }}
        />
        {value ? (
          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8"
            aria-label={t("settings.noEnd")}
            onClick={() => onChange(null)}
          >
            <X className="h-3.5 w-3.5" />
          </Button>
        ) : null}
      </div>
    </div>
  );
}

function Property({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="shrink-0 space-y-1">
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      {children}
    </div>
  );
}

function SideHeading({ children }: { children: React.ReactNode }) {
  return (
    <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
      {children}
    </h3>
  );
}

function SideRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 border-b border-border/60 py-1.5 text-sm last:border-b-0">
      <span className="text-muted-foreground">{label}</span>
      <span className="min-w-0 truncate text-right">{children}</span>
    </div>
  );
}

function SaveIndicator({ saving, saved }: { saving: boolean; saved: boolean }) {
  const t = useTranslations("modules.planning.notes");
  if (!saving && !saved) return null;
  return (
    <span className="ml-auto flex items-center gap-1 text-xs text-muted-foreground" role="status">
      {saving ? <Loader2 className="h-3 w-3 animate-spin" /> : <Check className="h-3 w-3" />}
      {saving ? t("saving") : t("saved")}
    </span>
  );
}

/** The title, edited in place: Enter or leaving the field saves, Esc puts it back. */
function TitleField({
  value,
  disabled,
  autoFocus = false,
  onSave,
}: {
  value: string;
  disabled: boolean;
  /** Focus and select the title (a note just created). */
  autoFocus?: boolean;
  onSave: (title: string) => void;
}) {
  const t = useTranslations("modules.planning.notes");
  const [draft, setDraft] = useState(value);
  const editing = useRef(false);
  const [lastValue, setLastValue] = useState(value);
  if (value !== lastValue) {
    setLastValue(value);
    if (!editing.current) setDraft(value);
  }

  const commit = () => {
    editing.current = false;
    const next = draft.trim();
    if (!next) {
      setDraft(value);
      return;
    }
    if (next !== value) onSave(next.slice(0, 160));
  };

  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (!autoFocus || disabled) return;
    ref.current?.focus();
    ref.current?.select();
  }, [autoFocus, disabled]);

  return (
    <Textarea
      ref={ref}
      value={draft}
      rows={1}
      maxLength={160}
      disabled={disabled}
      aria-label={t("fields.title")}
      onFocus={() => {
        editing.current = true;
      }}
      onChange={(event) => setDraft(event.target.value.replace(/\n/g, " "))}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          event.currentTarget.blur();
        }
        if (event.key === "Escape") {
          event.stopPropagation();
          setDraft(value);
          editing.current = false;
          event.currentTarget.blur();
        }
      }}
      className="-mx-1.5 min-h-0 resize-none rounded-md border-0 bg-transparent px-1.5 py-0.5 text-[1.75rem] font-semibold leading-snug shadow-none [field-sizing:content] focus-visible:bg-background focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-0 disabled:cursor-default disabled:opacity-100 md:text-[1.75rem]"
    />
  );
}

function NoteEditorSkeleton() {
  return (
    <div className="space-y-4 p-5">
      <Skeleton className="h-4 w-40" />
      <Skeleton className="h-7 w-2/3" />
      <div className="flex gap-2">
        <Skeleton className="h-7 w-28" />
        <Skeleton className="h-7 w-24" />
        <Skeleton className="h-7 w-32" />
      </div>
      <Skeleton className="h-48 w-full" />
    </div>
  );
}
