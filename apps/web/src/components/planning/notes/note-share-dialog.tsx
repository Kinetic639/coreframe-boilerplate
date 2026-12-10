"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Loader2, X } from "lucide-react";
import { toast } from "react-toastify";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { PeopleField, PersonBadge, type PersonOption } from "@/components/people";
import { setNoteSharesAction, updateNoteSettingsAction } from "@/app/actions/planning/notes";
import type { NoteShare, PlanningNote } from "@/lib/types/planning-notes";

/**
 * Who the note is shared with, and whether each person may edit it. Only the
 * author opens it. Sharing never pins the note on anyone's Start: each person
 * pins it for themselves.
 */
export function NoteShareDialog({
  open,
  onOpenChange,
  note,
  shares,
  people,
  currentUserId,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  note: PlanningNote;
  shares: NoteShare[];
  people: PersonOption[];
  currentUserId: string;
  onSaved: () => void;
}) {
  const t = useTranslations("modules.planning.notes");
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        {open ? (
          <ShareForm
            note={note}
            shares={shares}
            people={people}
            currentUserId={currentUserId}
            onDone={(saved) => {
              if (saved) onSaved();
              onOpenChange(false);
            }}
            title={t("share.title", { title: note.title })}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function ShareForm({
  note,
  shares,
  people,
  currentUserId,
  onDone,
  title,
}: {
  note: PlanningNote;
  shares: NoteShare[];
  people: PersonOption[];
  currentUserId: string;
  onDone: (saved: boolean) => void;
  title: string;
}) {
  const t = useTranslations("modules.planning.notes");
  const [list, setList] = useState<NoteShare[]>(shares);
  const [saving, setSaving] = useState(false);
  const others = people.filter((person) => person.user_id !== currentUserId);
  const personOf = (userId: string) => people.find((person) => person.user_id === userId);

  const save = async () => {
    setSaving(true);
    const result = await setNoteSharesAction({ id: note.id, shares: list });
    // A private note shared with someone becomes a note for chosen people.
    if (result.success && note.scope === "private" && list.length > 0) {
      const scope = await updateNoteSettingsAction({ id: note.id, scope: "people" });
      if ("error" in scope) toast.error(scope.error);
    }
    setSaving(false);
    if ("error" in result) {
      toast.error(
        result.error === "Insufficient permissions" ? t("errors.forbidden") : result.error
      );
      return;
    }
    toast.success(t("toasts.shared"));
    onDone(true);
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>
          {note.scope === "branch" ? t("share.branchHint") : t("share.hint")}
        </DialogDescription>
      </DialogHeader>
      <div className="space-y-3">
        <PeopleField
          people={others}
          value={list.map((share) => share.userId)}
          currentUserId={currentUserId}
          placeholder={t("share.addPeople")}
          title={t("share.addPeople")}
          max={200}
          onChange={(ids) =>
            setList(
              ids.map(
                (userId) =>
                  list.find((share) => share.userId === userId) ?? { userId, canEdit: false }
              )
            )
          }
        />
        {list.length === 0 ? (
          <p className="rounded-md bg-muted/60 px-3 py-3 text-sm text-muted-foreground">
            {t("share.empty")}
          </p>
        ) : (
          <ul className="max-h-72 space-y-1 overflow-y-auto">
            {list.map((share) => {
              const person = personOf(share.userId);
              return (
                <li key={share.userId} className="flex items-center gap-2 py-1 text-sm">
                  <PersonBadge
                    userId={share.userId}
                    name={person?.name}
                    email={person?.email}
                    avatarUrl={person?.avatar_url}
                    className="min-w-0 flex-1"
                  />
                  <Select
                    value={share.canEdit ? "edit" : "read"}
                    onValueChange={(value) =>
                      setList(
                        list.map((item) =>
                          item.userId === share.userId
                            ? { ...item, canEdit: value === "edit" }
                            : item
                        )
                      )
                    }
                  >
                    <SelectTrigger className="h-8 w-[9.5rem]" aria-label={t("share.rights")}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="read">{t("share.canRead")}</SelectItem>
                      <SelectItem value="edit">{t("share.canEdit")}</SelectItem>
                    </SelectContent>
                  </Select>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-8 w-8"
                    aria-label={t("share.remove")}
                    onClick={() => setList(list.filter((item) => item.userId !== share.userId))}
                  >
                    <X className="h-3.5 w-3.5" />
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      <DialogFooter>
        <Button variant="outline" onClick={() => onDone(false)} disabled={saving}>
          {t("cancel")}
        </Button>
        <Button onClick={() => void save()} disabled={saving}>
          {saving ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : null}
          {t("share.save")}
        </Button>
      </DialogFooter>
    </>
  );
}
