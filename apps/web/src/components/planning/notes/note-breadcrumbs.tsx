"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { ChevronDown, ChevronRight, StickyNote } from "lucide-react";
import { Link, useRouter } from "@/i18n/navigation";
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import type { PlanningNote } from "@/lib/types/planning-notes";
import { noteLook } from "@/lib/planning/note-look";
import { NoteLookIcon } from "./note-look";
import { cn } from "@/utils";
import { noteListQuery } from "./note-queries";

const crumbClass =
  "shrink-0 rounded px-1.5 py-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/**
 * Where the note sits, in the editor's top bar: the notes list, the list
 * narrowed to the note's audience, and the note itself, which opens a
 * search over the other notes to jump between them.
 */
export function NoteBreadcrumbs({
  orgId,
  note,
  scopeLabel,
  onOpenNote,
}: {
  orgId: string;
  note: PlanningNote;
  scopeLabel: string;
  /** Opens another note by its number; without it the note's own page opens. */
  onOpenNote?: (noteNumber: string) => void;
}) {
  const t = useTranslations("modules.planning.notes");
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const list = useQuery({ ...noteListQuery(orgId, note.branchId), enabled: open });

  const openNote = (noteNumber: string) => {
    setOpen(false);
    if (noteNumber === note.noteNumber) return;
    if (onOpenNote) onOpenNote(noteNumber);
    else
      router.push({
        pathname: "/dashboard/planning/notes/[noteId]",
        params: { noteId: noteNumber },
      });
  };

  return (
    <nav aria-label={t("breadcrumbs")} className="flex min-w-0 items-center text-sm">
      <Link href="/dashboard/planning/notes" className={crumbClass}>
        {t("title")}
      </Link>
      <ChevronRight aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground/60" />
      <Link
        href={{ pathname: "/dashboard/planning/notes", query: { zasieg: note.scope } }}
        className={cn(crumbClass, "hidden max-w-[14rem] truncate sm:block")}
      >
        {scopeLabel}
      </Link>
      <ChevronRight
        aria-hidden="true"
        className="hidden size-3.5 shrink-0 text-muted-foreground/60 sm:block"
      />
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            className="flex min-w-0 items-center gap-1 rounded px-1.5 py-1 font-medium transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            aria-label={t("switchNote")}
          >
            <span className="shrink-0 font-mono text-xs font-normal text-muted-foreground">
              {note.noteNumber}
            </span>
            <span className="truncate">{note.title}</span>
            <ChevronDown aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
          </button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-80 p-0">
          <Command>
            <CommandInput placeholder={t("switchNotePlaceholder")} />
            <CommandList className="max-h-72">
              <CommandEmpty>{list.isPending ? t("loading") : t("emptyFiltered")}</CommandEmpty>
              {(list.data ?? []).map((item) => (
                <CommandItem
                  key={item.id}
                  value={`${item.noteNumber} ${item.title} ${item.id}`}
                  onSelect={() => openNote(item.noteNumber)}
                  className={cn("gap-2", item.id === note.id && "font-medium")}
                >
                  {noteLook(item) ? (
                    <NoteLookIcon look={noteLook(item)!} className="size-3.5" />
                  ) : (
                    <StickyNote className="size-3.5 shrink-0 text-muted-foreground" />
                  )}
                  <span className="truncate">{item.title}</span>
                  <span className="ml-auto shrink-0 font-mono text-[11px] text-muted-foreground">
                    {item.noteNumber}
                  </span>
                </CommandItem>
              ))}
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
    </nav>
  );
}
