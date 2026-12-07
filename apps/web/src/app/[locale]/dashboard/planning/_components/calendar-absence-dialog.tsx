"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  ABSENCE_KINDS,
  type AbsenceKind,
  type PlanningAbsence,
} from "@/lib/types/planning-absences";
import type { SaveAbsenceInput } from "@/lib/validations/planning-absences";
import type { TeamMember } from "../_lib/team-workload";

/** A new absence (person and first day) or one that exists. */
export type AbsenceDraft =
  | { mode: "new"; userId: string; startDate: string }
  | { mode: "edit"; absence: PlanningAbsence };

interface CalendarAbsenceDialogProps {
  draft: AbsenceDraft | null;
  members: TeamMember[];
  currentUserId: string;
  canManage: boolean;
  pending: boolean;
  onOpenChange: (open: boolean) => void;
  onSave: (input: SaveAbsenceInput) => void;
  onApprove: (id: string) => void;
  onDelete: (id: string) => void;
}

export function CalendarAbsenceDialog({
  draft,
  members,
  currentUserId,
  canManage,
  pending,
  onOpenChange,
  onSave,
  onApprove,
  onDelete,
}: CalendarAbsenceDialogProps) {
  const t = useTranslations("modules.planning.calendar.absences");
  const [userId, setUserId] = useState(currentUserId);
  const [kind, setKind] = useState<AbsenceKind>("vacation");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [note, setNote] = useState("");

  useEffect(() => {
    if (!draft) return;
    if (draft.mode === "new") {
      setUserId(draft.userId);
      setKind("vacation");
      setStartDate(draft.startDate);
      setEndDate(draft.startDate);
      setNote("");
    } else {
      setUserId(draft.absence.userId);
      setKind(draft.absence.kind);
      setStartDate(draft.absence.startDate);
      setEndDate(draft.absence.endDate);
      setNote(draft.absence.note ?? "");
    }
  }, [draft]);

  const existing = draft?.mode === "edit" ? draft.absence : null;
  // Others' absences and approved ones are changed only by a manager.
  const editable =
    canManage ||
    !existing ||
    (existing.userId === currentUserId && existing.status === "requested");
  const datesValid = Boolean(startDate) && Boolean(endDate) && endDate >= startDate;

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!datesValid || !editable) return;
    onSave({
      id: existing?.id,
      userId: canManage ? userId : currentUserId,
      kind,
      startDate,
      endDate,
      note: note.trim() || null,
    });
  };

  return (
    <Dialog open={Boolean(draft)} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[460px]">
        <form onSubmit={submit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>{existing ? t("editTitle") : t("newTitle")}</DialogTitle>
            <DialogDescription>
              {existing
                ? existing.status === "approved"
                  ? t("statusApproved")
                  : t("statusRequested")
                : canManage
                  ? t("newHintManager")
                  : t("newHint")}
            </DialogDescription>
          </DialogHeader>

          {canManage && (
            <div className="space-y-1.5">
              <Label htmlFor="absence-person">{t("person")}</Label>
              <Select value={userId} onValueChange={setUserId} disabled={!editable}>
                <SelectTrigger id="absence-person">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {members.map((member) => (
                    <SelectItem key={member.user_id} value={member.user_id}>
                      {member.name || member.email}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="absence-kind">{t("kind")}</Label>
            <Select
              value={kind}
              onValueChange={(value) => setKind(value as AbsenceKind)}
              disabled={!editable}
            >
              <SelectTrigger id="absence-kind">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {ABSENCE_KINDS.map((value) => (
                  <SelectItem key={value} value={value}>
                    {t(`kinds.${value}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="absence-from">{t("from")}</Label>
              <Input
                id="absence-from"
                type="date"
                value={startDate}
                disabled={!editable}
                onChange={(event) => {
                  setStartDate(event.target.value);
                  if (endDate && event.target.value > endDate) setEndDate(event.target.value);
                }}
                required
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="absence-to">{t("to")}</Label>
              <Input
                id="absence-to"
                type="date"
                value={endDate}
                min={startDate || undefined}
                disabled={!editable}
                onChange={(event) => setEndDate(event.target.value)}
                required
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="absence-note">{t("note")}</Label>
            <Textarea
              id="absence-note"
              value={note}
              maxLength={500}
              rows={2}
              disabled={!editable}
              onChange={(event) => setNote(event.target.value)}
            />
          </div>

          <DialogFooter className="gap-2 sm:justify-between">
            <div className="flex gap-2">
              {existing && editable && (
                <Button
                  type="button"
                  variant="ghost"
                  className="text-destructive"
                  disabled={pending}
                  onClick={() => onDelete(existing.id)}
                >
                  {t("delete")}
                </Button>
              )}
            </div>
            <div className="flex gap-2">
              {existing && canManage && existing.status === "requested" && (
                <Button
                  type="button"
                  variant="outline"
                  disabled={pending}
                  onClick={() => onApprove(existing.id)}
                >
                  {t("approve")}
                </Button>
              )}
              {editable && (
                <Button type="submit" disabled={pending || !datesValid}>
                  {existing ? t("save") : t("add")}
                </Button>
              )}
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
