"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import {
  Camera,
  FileText,
  Loader2,
  Paperclip,
  QrCode,
  RotateCw,
  TriangleAlert,
  X,
} from "lucide-react";
import { toast } from "react-toastify";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { RichTextEditorField } from "@/components/primitives/rich-text/rich-text-editor-field";
import { ENTITY_MENTIONS } from "@/components/v2/mentions/mention-suggestion-list";
import type { RichTextValue } from "@/components/primitives/rich-text/rich-text-types";
import {
  createEmptyRichText,
  extractPlainText,
} from "@/components/primitives/rich-text/rich-text-utils";
import {
  createTaskAction,
  assignQrToPlanningTaskAction,
  createAndAssignQrToPlanningTaskAction,
} from "@/app/actions/planning";
import { TASK_PRIORITIES, type TaskPriority } from "@/lib/validations/planning";
import { taskDueFields, type TaskDueFields } from "@/lib/planning/task-due";
import {
  InboxAssigneeWarning,
  TaskDestinationField,
  useTaskDestination,
} from "@/components/planning/task-destination/task-destination-field";
import {
  destinationToTaskInput,
  rememberDestination,
  type TaskDestination,
} from "@/components/planning/task-destination/task-destination";
import type { PlanningTaskDetail } from "@/server/services/planning-tasks.service";
import type { PlanningPriorityBadgeConfig } from "@/components/planning/planning-task-priority-badge";
import { QrCodeStagingField, type StagedQrCode } from "@/components/features/qr";
import { usePermissions } from "@/hooks/v2/use-permissions";
import { registerUploadedAttachments } from "@/hooks/queries/attachments/direct-upload";
import { useStagedAttachmentUploads } from "@/hooks/queries/attachments/use-staged-attachment-uploads";
import { MemberAvatar, MemberProfilesProvider } from "@/components/planning/member-avatar";
import { formatFileSize } from "@/components/primitives/attachments";
import { useAppStoreV2 } from "@/lib/stores/v2/app-store";
import { ATTACHMENT_INPUT_ACCEPT } from "@/lib/validations/attachments";
import { cn } from "@/utils";
import { QR_ASSIGN, QR_CREATE } from "@/lib/constants/permissions";

interface Member {
  user_id: string;
  name: string | null;
  email: string | null;
}

interface BranchOption {
  id: string;
  name: string;
}

interface PlanningTaskCreateFormProps {
  members: Member[];
  branches: BranchOption[];
  activeBranchId: string | null;
  currentUserId: string;
  canAssign: boolean;
  /** The saved task, plus the deadline as sent (the task row does not echo it back). */
  onCreated: (task: PlanningTaskDetail, due: TaskDueFields) => void;
  onCancel: () => void;
  onSubmittingChange?: (submitting: boolean) => void;
  priorityConfigs: Record<string, PlanningPriorityBadgeConfig> | null;
  /** The due day (yyyy-MM-dd) to start with, e.g. the day clicked in the calendar. */
  initialDueAt?: string;
  /** The due time (HH:mm) to start with; none starts with a whole-day deadline. */
  initialDueTime?: string | null;
  initialTitle?: string;
  /** The assignee to start with (a user id, or null for nobody); overrides defaultAssignToMe. */
  initialAssignee?: string | null;
  initialPriority?: TaskPriority;
  /** Where the task goes when the form opens (the place it was opened from). */
  initialDestination?: TaskDestination | null;
  /** Opened as "a card on a board": starts on a board even if another place was used last. */
  preferBoard?: boolean;
  initialQrCodeId?: string;
  initialToken?: string;
  initialLabel?: string | null;
  /**
   * "page": a page of its own on a phone (after scanning an empty QR code):
   * one column, quick choices and the create button stuck to the bottom.
   */
  variant?: "dialog" | "page";
  /** Starts with "Me" chosen as the assignee (the default); false starts with nobody. */
  defaultAssignToMe?: boolean;
}

const UNASSIGNED = "__unassigned__";

/** Outlined buttons in the theme's colours, as in the task editor. */
const OUTLINE_BUTTON =
  "h-10 gap-1.5 border-input bg-transparent font-normal text-foreground shadow-none hover:bg-accent hover:text-accent-foreground";

function localDate(offsetDays: number): string {
  const date = new Date();
  date.setDate(date.getDate() + offsetDays);
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

/** A row of choices that reads like one control (assignee, priority, due date). */
function Choice({
  selected,
  onClick,
  disabled,
  children,
}: {
  selected: boolean;
  onClick: () => void;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-pressed={selected}
      className={cn(
        "inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-md border px-3 text-sm transition-colors disabled:opacity-50",
        selected
          ? "border-primary bg-primary/10 font-medium text-foreground"
          : "border-input bg-transparent text-foreground hover:bg-accent hover:text-accent-foreground"
      )}
    >
      {children}
    </button>
  );
}

export function PlanningTaskCreateForm({
  members,
  branches,
  activeBranchId,
  currentUserId,
  canAssign,
  onCreated,
  onCancel,
  onSubmittingChange,
  priorityConfigs,
  initialDueAt,
  initialDueTime,
  initialTitle,
  initialAssignee,
  initialPriority,
  initialDestination,
  preferBoard,
  initialQrCodeId,
  initialToken,
  initialLabel,
  variant = "dialog",
  defaultAssignToMe = true,
}: PlanningTaskCreateFormProps) {
  const t = useTranslations("modules.planning.tasks");
  const tFiles = useTranslations("components.attachments");
  const { can } = usePermissions();
  const orgId = useAppStoreV2((state) => state.activeOrgId);
  const startAssignee =
    initialAssignee !== undefined
      ? (initialAssignee ?? UNASSIGNED)
      : defaultAssignToMe
        ? currentUserId
        : UNASSIGNED;
  const [title, setTitle] = useState(initialTitle ?? "");
  const [descriptionRich, setDescriptionRich] = useState<RichTextValue>(createEmptyRichText);
  const [priority, setPriority] = useState<TaskPriority>(initialPriority ?? "normal");
  const [assignedTo, setAssignedTo] = useState<string>(startAssignee);
  const [dueAt, setDueAt] = useState<string>(initialDueAt ?? "");
  const [hasDueTime, setHasDueTime] = useState(Boolean(initialDueTime));
  const [dueTime, setDueTime] = useState(initialDueTime ?? "09:00");
  const [titleError, setTitleError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const staged = useStagedAttachmentUploads(orgId);
  const [waitingForFiles, setWaitingForFiles] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  const destinationState = useTaskDestination({
    orgId,
    activeBranchId,
    initial: initialDestination,
    preferBoard,
  });
  const { destination } = destinationState;
  const [placementError, setPlacementError] = useState<string | null>(null);
  const qrFromScan = Boolean(initialQrCodeId && initialToken);
  const [stagedQr, setStagedQr] = useState<StagedQrCode | null>(
    initialQrCodeId && initialToken
      ? { qrCodeId: initialQrCodeId, token: initialToken, label: initialLabel ?? null }
      : null
  );
  const isPage = variant === "page";
  const others = members.filter(
    (member) => member.user_id !== currentUserId && (canAssign || member.user_id === currentUserId)
  );
  const assignedOther = assignedTo !== UNASSIGNED && assignedTo !== currentUserId;

  useEffect(() => {
    setDueAt(initialDueAt ?? "");
    setHasDueTime(Boolean(initialDueTime));
    setDueTime(initialDueTime ?? "09:00");
  }, [initialDueAt, initialDueTime]);

  function reset() {
    setTitle(initialTitle ?? "");
    setDescriptionRich(createEmptyRichText);
    setPriority(initialPriority ?? "normal");
    setAssignedTo(startAssignee);
    setDueAt(initialDueAt ?? "");
    setHasDueTime(Boolean(initialDueTime));
    setDueTime(initialDueTime ?? "09:00");
    setTitleError(null);
    staged.reset();
    setFileError(null);
    setPlacementError(null);
  }

  // Each file starts uploading the moment it is picked, so creating the task
  // only has to record the files that are already in storage.
  async function addFiles(input: HTMLInputElement) {
    const picked = Array.from(input.files ?? []);
    if (!picked.length) return;
    // Reading the files starts before the input is cleared (iPhones can make a
    // picked file unreadable once its input is reset).
    const adding = staged.add(picked);
    input.value = "";
    const problem = await adding;
    setFileError(problem ? tFiles(`problem.${problem}`) : null);
  }

  async function handleSubmit() {
    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setTitleError(t("titleRequired"));
      return;
    }
    setTitleError(null);
    if (destination.kind === "board" && !destination.columnId) {
      setPlacementError(t("placement.chooseColumn"));
      return;
    }
    setPlacementError(null);
    setSubmitting(true);
    onSubmittingChange?.(true);

    // Photos still on their way are waited for; the task is only created once
    // every file is in storage, so it never shows up without them.
    let uploaded: Awaited<ReturnType<typeof staged.settled>>["payloads"] = [];
    if (staged.items.length > 0) {
      setWaitingForFiles(true);
      const outcome = await staged.settled();
      setWaitingForFiles(false);
      if (outcome.failed > 0) {
        setFileError(t("filesNotSent"));
        setSubmitting(false);
        onSubmittingChange?.(false);
        return;
      }
      uploaded = outcome.payloads;
    }
    setFileError(null);

    const descriptionPlain = extractPlainText(descriptionRich as any);
    const hasDescription = descriptionPlain.trim().length > 0;

    try {
      const due: TaskDueFields = dueAt
        ? taskDueFields(dueAt, hasDueTime && dueTime ? dueTime : null)
        : { due_at: null };
      const result = await createTaskAction({
        title: trimmedTitle,
        description_plain: hasDescription ? descriptionPlain : undefined,
        description_rich: hasDescription ? JSON.stringify(descriptionRich) : undefined,
        priority,
        assigned_to: assignedTo === UNASSIGNED ? null : assignedTo || null,
        ...due,
        ...destinationToTaskInput(destination, activeBranchId),
      });

      if (!result.success) {
        toast.error(t("failedCreate"));
        return;
      }

      const followUps: Promise<unknown>[] = [];
      if (uploaded.length > 0) {
        followUps.push(
          registerUploadedAttachments({
            targetType: "planning.task",
            targetId: result.data.id,
            files: uploaded,
          }).catch(() => toast.error(t("attachmentsUploadFailed")))
        );
      }
      if (stagedQr) {
        followUps.push(
          // "New code": created and assigned now that the task exists.
          (stagedQr.isNew
            ? createAndAssignQrToPlanningTaskAction({
                taskId: result.data.id,
                label: title.trim() || null,
              })
            : assignQrToPlanningTaskAction({ qrCodeId: stagedQr.qrCodeId, taskId: result.data.id })
          )
            .then((qrResult) => {
              if (!qrResult.success) toast.error(t("qrAssignFailed"));
            })
            .catch(() => toast.error(t("qrAssignFailed")))
        );
      }
      await Promise.all(followUps);
      toast.success(t("taskCreated"));

      reset();
      rememberDestination(orgId, destination);
      onCreated(result.data, due);
    } catch {
      toast.error(t("failedCreateRetry"));
    } finally {
      setSubmitting(false);
      onSubmittingChange?.(false);
    }
  }

  const dueChoices = [
    { value: localDate(0), label: t("dueToday") },
    { value: localDate(1), label: t("dueTomorrow") },
    { value: localDate(7), label: t("dueNextWeek") },
  ];

  const fields = (
    <div className={cn("flex flex-col gap-5", isPage ? "pb-4" : "py-4")}>
      {qrFromScan && stagedQr ? (
        <div className="flex items-center gap-2.5 rounded-lg border border-primary/30 bg-primary/5 px-3 py-2.5 text-sm">
          <QrCode className="h-4 w-4 shrink-0 text-primary" />
          <span className="min-w-0">
            {t("qrWillBeAssigned", { code: stagedQr.label ?? stagedQr.token })}
          </span>
        </div>
      ) : null}

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="task-title">
          {t("title")} <span className="text-destructive">*</span>
        </Label>
        <Input
          id="task-title"
          value={title}
          onChange={(e) => {
            setTitle(e.target.value);
            if (titleError && e.target.value.trim()) setTitleError(null);
          }}
          onBlur={() => {
            if (!title.trim() && title.length > 0) setTitleError(t("titleRequired"));
          }}
          placeholder={t("titlePlaceholder")}
          disabled={submitting}
          className={cn(isPage && "h-11 text-base")}
          autoFocus={!isPage}
        />
        {titleError && <p className="text-destructive text-xs">{titleError}</p>}
      </div>

      <div className="flex flex-col gap-2">
        <TaskDestinationField
          state={destinationState}
          branches={branches}
          activeBranchId={activeBranchId}
          disabled={submitting}
          error={placementError}
        />
        {destination.kind === "inbox" && assignedOther ? (
          <InboxAssigneeWarning
            assigneeName={
              members.find((member) => member.user_id === assignedTo)?.name ??
              members.find((member) => member.user_id === assignedTo)?.email ??
              t("assignee")
            }
          />
        ) : null}
      </div>

      <div className="flex flex-col gap-1.5">
        <Label>{t("description")}</Label>
        <div className="border-input rounded-md border">
          <RichTextEditorField
            value={descriptionRich}
            onChange={setDescriptionRich}
            placeholder={t("descriptionPlaceholder")}
            disabled={submitting}
            mention={ENTITY_MENTIONS}
          />
        </div>
      </div>

      <div className="flex flex-col gap-2">
        <Label>{t("assignTo")}</Label>
        <div className="flex flex-wrap gap-2">
          <Choice
            selected={assignedTo === currentUserId}
            onClick={() => setAssignedTo(currentUserId)}
            disabled={submitting}
          >
            <MemberAvatar userId={currentUserId} className="h-5 w-5" disabledPopover />
            {t("assignMe")}
          </Choice>
          <Choice
            selected={assignedTo === UNASSIGNED}
            onClick={() => setAssignedTo(UNASSIGNED)}
            disabled={submitting}
          >
            {t("assignNobody")}
          </Choice>
        </div>
        {canAssign && others.length > 0 ? (
          <Select
            value={assignedOther ? assignedTo : ""}
            onValueChange={setAssignedTo}
            disabled={submitting}
          >
            <SelectTrigger className={cn("h-10", assignedOther && "border-primary bg-primary/10")}>
              <SelectValue placeholder={t("assignOther")} />
            </SelectTrigger>
            <SelectContent>
              {others.map((m) => (
                <SelectItem key={m.user_id} value={m.user_id}>
                  <span className="flex min-w-0 items-center gap-2">
                    <MemberAvatar
                      userId={m.user_id}
                      name={m.name}
                      email={m.email}
                      className="h-5 w-5"
                      disabledPopover
                    />
                    <span className="truncate">{m.name ?? m.email ?? m.user_id}</span>
                  </span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : null}
      </div>

      <div className="flex flex-col gap-2">
        <Label htmlFor="task-due">{t("dueDate")}</Label>
        <div className="flex flex-wrap gap-2">
          {dueChoices.map((choice) => (
            <Choice
              key={choice.value}
              selected={dueAt === choice.value}
              onClick={() => setDueAt(dueAt === choice.value ? "" : choice.value)}
              disabled={submitting}
            >
              {choice.label}
            </Choice>
          ))}
        </div>
        <Input
          id="task-due"
          type="date"
          value={dueAt}
          onChange={(e) => setDueAt(e.target.value)}
          disabled={submitting}
          className="h-10 w-full sm:w-56"
        />
        {dueAt ? (
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2">
              <Switch
                id="task-due-has-time"
                checked={hasDueTime}
                onCheckedChange={setHasDueTime}
                disabled={submitting}
              />
              <Label htmlFor="task-due-has-time" className="font-normal">
                {t("dueAtTime")}
              </Label>
            </div>
            {hasDueTime ? (
              <Input
                id="task-due-time"
                type="time"
                aria-label={t("dueTime")}
                value={dueTime}
                onChange={(e) => setDueTime(e.target.value)}
                disabled={submitting}
                className="h-10 w-32"
              />
            ) : null}
          </div>
        ) : null}
      </div>

      <div className="flex flex-col gap-2">
        <Label>{t("priority")}</Label>
        <div
          role="radiogroup"
          aria-label={t("priority")}
          className="grid grid-cols-4 gap-1 rounded-lg bg-muted p-1"
        >
          {TASK_PRIORITIES.map((p) => (
            <button
              key={p}
              type="button"
              role="radio"
              aria-checked={priority === p}
              disabled={submitting}
              onClick={() => setPriority(p)}
              className={cn(
                "h-9 min-w-0 truncate rounded-md px-1 text-xs font-medium text-muted-foreground transition-colors sm:text-sm",
                priority === p && "bg-background text-foreground shadow-sm"
              )}
            >
              {priorityConfigs?.[p]?.label ?? t(p)}
            </button>
          ))}
        </div>
      </div>

      <div className="flex flex-col gap-2">
        <Label>{t("attachmentsField")}</Label>
        {staged.items.length > 0 ? (
          <ul className="divide-y rounded-md border">
            {staged.items.map((item) => (
              <li key={item.id} className="flex items-center gap-2.5 px-3 py-2">
                {item.previewUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={item.previewUrl}
                    alt=""
                    className="h-9 w-9 shrink-0 rounded object-cover"
                  />
                ) : (
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded bg-muted">
                    {item.isImage ? (
                      <Camera className="h-4 w-4 text-muted-foreground" />
                    ) : (
                      <FileText className="h-4 w-4 text-muted-foreground" />
                    )}
                  </span>
                )}
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-sm">{item.name}</span>
                  {item.status === "uploading" ? (
                    <span className="flex items-center gap-2 text-xs text-muted-foreground">
                      <Loader2 className="h-3 w-3 shrink-0 animate-spin" />
                      {t("fileUploading")}
                      <span className="h-1 max-w-24 flex-1 overflow-hidden rounded-full bg-muted">
                        <span
                          className="block h-full bg-primary transition-[width]"
                          style={{ width: `${Math.round(item.progress * 100)}%` }}
                        />
                      </span>
                    </span>
                  ) : item.status === "failed" ? (
                    <span className="flex items-center gap-1 text-xs text-destructive">
                      <TriangleAlert className="h-3 w-3 shrink-0" />
                      {t("fileFailed")}
                    </span>
                  ) : (
                    <span className="text-xs text-muted-foreground">
                      {formatFileSize(item.payload?.size ?? item.size)}
                    </span>
                  )}
                </span>
                {item.status === "failed" ? (
                  <button
                    type="button"
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
                    aria-label={t("retryFile", { name: item.name })}
                    onClick={() => {
                      setFileError(null);
                      staged.retry(item.id);
                    }}
                    disabled={submitting}
                  >
                    <RotateCw className="h-4 w-4" />
                  </button>
                ) : null}
                <button
                  type="button"
                  className="-mr-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-destructive"
                  aria-label={t("removeFile", { name: item.name })}
                  onClick={() => staged.remove(item.id)}
                  disabled={submitting}
                >
                  <X className="h-4 w-4" />
                </button>
              </li>
            ))}
          </ul>
        ) : null}
        {/*
          Labels wrapping the inputs instead of hidden inputs clicked from code:
          Android browsers often ignore a click() on a display:none file input
          (nothing opens), while tapping a label opens the camera or the picker
          everywhere. The inputs stay in the layout, only visually hidden.
        */}
        <div className="grid grid-cols-2 gap-2">
          <label
            className={cn(
              buttonVariants({ variant: "outline" }),
              OUTLINE_BUTTON,
              "relative cursor-pointer",
              submitting && "pointer-events-none opacity-50"
            )}
          >
            <Camera className="h-4 w-4" />
            {t("addPhoto")}
            <input
              type="file"
              accept="image/*"
              capture="environment"
              className="sr-only"
              disabled={submitting}
              onChange={(event) => void addFiles(event.currentTarget)}
            />
          </label>
          <label
            className={cn(
              buttonVariants({ variant: "outline" }),
              OUTLINE_BUTTON,
              "relative cursor-pointer",
              submitting && "pointer-events-none opacity-50"
            )}
          >
            <Paperclip className="h-4 w-4" />
            {t("addFiles")}
            <input
              type="file"
              multiple
              accept={ATTACHMENT_INPUT_ACCEPT}
              className="sr-only"
              disabled={submitting}
              onChange={(event) => void addFiles(event.currentTarget)}
            />
          </label>
        </div>
        {fileError ? <p className="text-xs text-destructive">{fileError}</p> : null}
      </div>

      {can(QR_ASSIGN) && !qrFromScan && (
        <div className="flex flex-col gap-1.5">
          <Label>{t("qrCode")}</Label>
          <QrCodeStagingField
            value={stagedQr}
            onChange={setStagedQr}
            canGenerate={can(QR_CREATE)}
            disabled={submitting}
          />
        </div>
      )}
    </div>
  );

  const submitLabel = (
    <>
      {submitting && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
      {waitingForFiles ? t("waitingForFiles", { count: staged.uploading }) : t("createTask")}
    </>
  );

  const memberIds = members.map((member) => member.user_id);

  const actionButtons = (
    <>
      <Button
        variant="outline"
        className={cn(OUTLINE_BUTTON, "h-11 shrink-0 sm:h-10")}
        onClick={onCancel}
        disabled={submitting}
      >
        {t("cancel")}
      </Button>
      <Button
        className="h-11 flex-1 sm:h-10 sm:flex-none"
        onClick={() => void handleSubmit()}
        disabled={submitting}
      >
        {submitLabel}
      </Button>
    </>
  );

  if (isPage) {
    // On a phone the buttons are pinned to the bottom of the screen (above the
    // home indicator); the fields leave room for them.
    return (
      <MemberProfilesProvider userIds={memberIds}>
        <div className="pb-24 sm:pb-0">{fields}</div>
        <div className="fixed inset-x-0 bottom-0 z-40 flex gap-2 border-t bg-background px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:static sm:z-auto sm:justify-end sm:border-0 sm:px-0 sm:pb-0">
          {actionButtons}
        </div>
      </MemberProfilesProvider>
    );
  }

  // In the dialog the fields scroll and the buttons stay at the bottom.
  return (
    <MemberProfilesProvider userIds={memberIds}>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 sm:px-6">{fields}</div>
      <div className="flex shrink-0 gap-2 border-t bg-background px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:justify-end sm:px-6 sm:pb-3">
        {actionButtons}
      </div>
    </MemberProfilesProvider>
  );
}
