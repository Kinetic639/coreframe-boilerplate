"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useFormatter, useTranslations } from "next-intl";
import { CirclePlus, History, Loader2, Pencil, Pin } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { RichTextRenderer } from "@/components/primitives/rich-text/rich-text-renderer";
import type { PersonOption } from "@/components/people";
import type { NoteRevision, PlanningNote } from "@/lib/types/planning-notes";
import { noteRevisionsQuery } from "./note-queries";

type Item = {
  id: string;
  icon: "created" | "edited" | "pinned";
  text: string;
  at: string;
  revision?: NoteRevision;
};

/**
 * The note's history: who created it, every saved edit (each opens the text
 * as it was, with Restore) and the pin for the Start screen.
 */
export function NoteActivity({
  orgId,
  note,
  people,
  canRestore,
  onRestore,
}: {
  orgId: string;
  note: PlanningNote;
  people: PersonOption[];
  canRestore: boolean;
  onRestore: (revision: NoteRevision) => Promise<boolean>;
}) {
  const t = useTranslations("modules.planning.notes");
  const format = useFormatter();
  const revisions = useQuery(noteRevisionsQuery(orgId, note.id));
  const [open, setOpen] = useState<NoteRevision | null>(null);
  const [restoring, setRestoring] = useState(false);

  const nameOf = (userId: string | null) => {
    const person = userId ? people.find((candidate) => candidate.user_id === userId) : null;
    return person?.name || person?.email || t("formerMember");
  };
  const when = (value: string) =>
    format.dateTime(new Date(value), { dateStyle: "medium", timeStyle: "short" });

  if (revisions.isPending) {
    return (
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" />
        {t("activity.loading")}
      </div>
    );
  }

  // A revision keeps the text as it was before an edit; the edit is the next version's.
  const list = revisions.data ?? [];
  const items: Item[] = [];
  if (note.version > 1) {
    items.push({
      id: "current",
      icon: "edited",
      text: t("activity.edited", { name: nameOf(note.updatedBy), version: note.version }),
      at: note.contentUpdatedAt,
    });
  }
  list.forEach((revision) => {
    if (revision.version === 1) return;
    items.push({
      id: `r${revision.version}`,
      icon: "edited",
      text: t("activity.edited", { name: nameOf(revision.editedBy), version: revision.version }),
      at: revision.editedAt,
      revision,
    });
  });
  if (note.pinnedForAudience && note.pinnedAt) {
    items.push({
      id: "pinned",
      icon: "pinned",
      text: t("activity.pinned", { name: nameOf(note.pinnedBy) }),
      at: note.pinnedAt,
    });
  }
  const first = list.find((revision) => revision.version === 1);
  items.push({
    id: "created",
    icon: "created",
    text: t("activity.created", { name: nameOf(note.createdBy) }),
    at: note.createdAt,
    revision: first,
  });
  items.sort((a, b) => b.at.localeCompare(a.at));

  return (
    <section className="space-y-3" aria-label={t("tabs.activity")}>
      <ol className="space-y-2.5">
        {items.map((item) => {
          const Icon = item.icon === "pinned" ? Pin : item.icon === "created" ? CirclePlus : Pencil;
          return (
            <li key={item.id} className="flex gap-2.5">
              <Icon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
              <div className="min-w-0 flex-1">
                <p className="text-sm">{item.text}</p>
                <p className="text-xs text-muted-foreground">{when(item.at)}</p>
                {item.revision ? (
                  <button
                    type="button"
                    onClick={() => setOpen(item.revision ?? null)}
                    className="mt-0.5 inline-flex items-center gap-1 text-xs text-primary hover:underline"
                  >
                    <History className="h-3 w-3" />
                    {t("activity.showVersion", { version: item.revision.version })}
                  </button>
                ) : null}
              </div>
            </li>
          );
        })}
      </ol>
      {revisions.isError ? (
        <p className="text-xs text-destructive">{revisions.error.message}</p>
      ) : null}

      <Dialog open={open !== null} onOpenChange={(value) => !value && setOpen(null)}>
        <DialogContent className="sm:max-w-2xl">
          {open ? (
            <>
              <DialogHeader>
                <DialogTitle>{t("activity.versionTitle", { version: open.version })}</DialogTitle>
                <DialogDescription>
                  {t("activity.versionHint", {
                    name: nameOf(open.editedBy),
                    date: when(open.editedAt),
                  })}
                </DialogDescription>
              </DialogHeader>
              <div className="max-h-[60vh] space-y-2 overflow-y-auto rounded-md border p-3">
                <p className="text-base font-semibold">{open.title}</p>
                <RichTextRenderer value={open.content} emptyText={t("emptyContent")} />
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={() => setOpen(null)} disabled={restoring}>
                  {t("close")}
                </Button>
                {canRestore ? (
                  <Button
                    disabled={restoring}
                    onClick={async () => {
                      setRestoring(true);
                      const ok = await onRestore(open);
                      setRestoring(false);
                      if (ok) setOpen(null);
                    }}
                  >
                    {restoring ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : null}
                    {t("activity.restore")}
                  </Button>
                ) : null}
              </DialogFooter>
            </>
          ) : null}
        </DialogContent>
      </Dialog>
    </section>
  );
}
