"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { Archive, Merge, Tag, UserRound } from "lucide-react";
import { toast } from "react-toastify";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { archiveCrmPartyAction, updateCrmPartyAction } from "@/app/actions/crm";
import type { CrmPartyListRow } from "@/server/services/crm-parties.service";
import type { CrmFormOptions } from "../../_components/crm-ui";
import type { PartyCardPermissions } from "./party-card";
import { MergePartyDialog } from "./merge-party-dialog";

/** At most this many saves run at once (a long selection stays polite). */
const PARALLEL = 4;

async function eachRow<T>(rows: T[], run: (row: T) => Promise<{ success: boolean }>) {
  let ok = 0;
  let failed = 0;
  for (let at = 0; at < rows.length; at += PARALLEL) {
    const results = await Promise.all(rows.slice(at, at + PARALLEL).map(run));
    for (const result of results) {
      if (result.success) ok += 1;
      else failed += 1;
    }
  }
  return { ok, failed };
}

/**
 * The actions on the ticked counterparties, in the list's bulk bar (after
 * its CSV export): add a tag, set the account manager, archive, and merge
 * when exactly two are ticked.
 */
export function PartiesBulkActions({
  orgId,
  rows,
  options,
  can,
  labels,
  onDone,
}: {
  orgId: string;
  rows: CrmPartyListRow[];
  options: CrmFormOptions;
  can: PartyCardPermissions;
  labels: Record<string, string>;
  onDone: () => void;
}) {
  const t = useTranslations("modules.crm.ui");
  const [pending, startTransition] = useTransition();
  const [tag, setTag] = useState("");
  const [tagOpen, setTagOpen] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [merging, setMerging] = useState(false);
  const active = rows.filter((row) => row.status !== "archived");

  const run = (
    work: (row: CrmPartyListRow) => Promise<{ success: boolean }>,
    targets: CrmPartyListRow[],
    done: string
  ) =>
    startTransition(async () => {
      const { ok, failed } = await eachRow(targets, work);
      if (ok) toast.success(`${done}: ${ok}`);
      if (failed) toast.error(t("bulk.failed", { count: failed }));
      onDone();
    });

  const addTag = () => {
    const value = tag.trim().slice(0, 40);
    setTagOpen(false);
    setTag("");
    if (!value) return;
    const targets = active.filter((row) => !row.tags.includes(value));
    run(
      (row) => updateCrmPartyAction({ id: row.id, tags: [...row.tags, value] }),
      targets,
      t("bulk.tagged")
    );
  };

  if (!can.update && !can.archive) return null;

  return (
    <>
      {can.update ? (
        <Popover open={tagOpen} onOpenChange={setTagOpen}>
          <PopoverTrigger asChild>
            <Button size="sm" variant="outline" className="h-7" disabled={pending}>
              <Tag className="mr-1.5 size-3.5" />
              {t("bulk.addTag")}
            </Button>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-64 p-3">
            <form
              className="grid gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                addTag();
              }}
            >
              <Input
                autoFocus
                list="bulk-tag-suggestions"
                value={tag}
                maxLength={40}
                onChange={(event) => setTag(event.target.value)}
                placeholder={t("form.tagsPlaceholder")}
                aria-label={t("form.tags")}
              />
              <datalist id="bulk-tag-suggestions">
                {options.tags.map((item) => (
                  <option key={item} value={item} />
                ))}
              </datalist>
              <Button type="submit" size="sm" disabled={!tag.trim()}>
                {t("bulk.addTagTo", { count: active.length })}
              </Button>
            </form>
          </PopoverContent>
        </Popover>
      ) : null}
      {can.update && options.members.length ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="sm" variant="outline" className="h-7" disabled={pending}>
              <UserRound className="mr-1.5 size-3.5" />
              {t("form.manager")}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="max-h-72 overflow-y-auto">
            <DropdownMenuLabel className="text-xs">{t("bulk.setManager")}</DropdownMenuLabel>
            <DropdownMenuSeparator />
            {options.members.map((member) => (
              <DropdownMenuItem
                key={member.user_id}
                onSelect={() =>
                  run(
                    (row) =>
                      updateCrmPartyAction({ id: row.id, account_manager_user_id: member.user_id }),
                    active,
                    t("bulk.managerSet")
                  )
                }
              >
                {member.display_name}
              </DropdownMenuItem>
            ))}
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onSelect={() =>
                run(
                  (row) => updateCrmPartyAction({ id: row.id, account_manager_user_id: null }),
                  active,
                  t("bulk.managerSet")
                )
              }
            >
              {t("form.noManager")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
      {can.update && can.archive && rows.length === 2 ? (
        <Button
          size="sm"
          variant="outline"
          className="h-7"
          disabled={pending}
          onClick={() => setMerging(true)}
        >
          <Merge className="mr-1.5 size-3.5" />
          {t("bulk.merge")}
        </Button>
      ) : null}
      {can.archive && active.length ? (
        <Button
          size="sm"
          variant="outline"
          className="h-7 text-destructive hover:text-destructive"
          disabled={pending}
          onClick={() => setConfirm(true)}
        >
          <Archive className="mr-1.5 size-3.5" />
          {t("card.archive")}
        </Button>
      ) : null}

      <AlertDialog open={confirm} onOpenChange={(open) => !pending && setConfirm(open)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("bulk.archiveTitle", { count: active.length })}</AlertDialogTitle>
            <AlertDialogDescription>{t("bulk.archiveHint")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={pending}>{t("form.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              disabled={pending}
              onClick={(event) => {
                event.preventDefault();
                setConfirm(false);
                run((row) => archiveCrmPartyAction(row.id), active, t("card.archived"));
              }}
            >
              {t("card.archive")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {merging && rows.length === 2 ? (
        <MergePartyDialog
          orgId={orgId}
          pair={[rows[0], rows[1]]}
          onClose={() => setMerging(false)}
          onMerged={() => onDone()}
        />
      ) : null}
      <span className="sr-only" aria-live="polite">
        {pending ? labels.loading : ""}
      </span>
    </>
  );
}
