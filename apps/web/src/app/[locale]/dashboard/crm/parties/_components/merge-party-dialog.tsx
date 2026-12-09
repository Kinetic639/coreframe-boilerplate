"use client";

import { useEffect, useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { Check, Loader2 } from "lucide-react";
import { toast } from "react-toastify";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { listCrmPartiesForDataViewAction, mergeCrmPartiesAction } from "@/app/actions/crm";
import type { CrmPartyDetail, CrmPartyListRow } from "@/server/services/crm-parties.service";
import { cn } from "@/lib/utils";

type Candidate = Pick<
  CrmPartyListRow,
  "id" | "display_name" | "counterparty_number" | "tax_id" | "legal_name"
>;

/**
 * Merges a duplicate into a counterparty: its people, addresses, accounts
 * and documents move over and the duplicate is archived. Either `target`
 * (the card's party; the duplicate is searched for) or `pair` (two ticked
 * rows; the person picks which one stays).
 */
export function MergePartyDialog({
  orgId,
  target,
  pair,
  onClose,
  onMerged,
}: {
  orgId: string;
  target?: Candidate;
  pair?: [Candidate, Candidate];
  onClose: () => void;
  onMerged: (party: CrmPartyDetail) => void;
}) {
  const t = useTranslations("modules.crm.ui");
  const [pending, startTransition] = useTransition();
  const [query, setQuery] = useState("");
  const [rows, setRows] = useState<Candidate[]>([]);
  const [source, setSource] = useState<string | null>(null);
  const [keep, setKeep] = useState<string | null>(pair?.[0].id ?? null);

  useEffect(() => {
    if (pair || !target) return;
    let live = true;
    const timer = setTimeout(async () => {
      const result = await listCrmPartiesForDataViewAction(
        {
          search: query.trim().slice(0, 100),
          page: 1,
          pageSize: 10,
          sort: { field: "display_name", direction: "asc" },
          filters: { status: ["active", "inactive"] },
        },
        orgId
      );
      if (live)
        setRows(result.success ? result.data.rows.filter((row) => row.id !== target.id) : []);
    }, 200);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [query, orgId, pair, target]);

  const ids = pair
    ? { target: keep, source: pair.find((item) => item.id !== keep)?.id ?? null }
    : { target: target?.id ?? null, source };

  const merge = () =>
    startTransition(async () => {
      if (!ids.target || !ids.source) return;
      const result = await mergeCrmPartiesAction({ target_id: ids.target, source_id: ids.source });
      if (!result.success) {
        toast.error("error" in result ? result.error : t("card.saveError"));
        return;
      }
      toast.success(t("merge.done", { name: result.data.display_name }));
      onMerged(result.data);
      onClose();
    });

  const option = (row: Candidate, picked: boolean, pick: () => void) => (
    <button
      key={row.id}
      type="button"
      onClick={pick}
      className={cn(
        "flex w-full items-center gap-3 rounded-md border px-3 py-2 text-left text-sm hover:bg-muted",
        picked && "border-primary bg-primary/5"
      )}
    >
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">{row.display_name}</span>
        <span className="block truncate text-xs text-muted-foreground">
          #{row.counterparty_number}
          {row.tax_id ? ` · ${row.tax_id}` : ""}
          {row.legal_name && row.legal_name !== row.display_name ? ` · ${row.legal_name}` : ""}
        </span>
      </span>
      {picked ? <Check className="size-4 text-primary" /> : null}
    </button>
  );

  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("merge.title")}</DialogTitle>
          <DialogDescription>
            {pair
              ? t("merge.pickKeep")
              : t("merge.pickDuplicate", { name: target?.display_name ?? "" })}
          </DialogDescription>
        </DialogHeader>
        {pair ? (
          <div className="grid gap-2">
            {pair.map((row) => option(row, keep === row.id, () => setKeep(row.id)))}
          </div>
        ) : (
          <>
            <Input
              autoFocus
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t("merge.search")}
              aria-label={t("merge.search")}
            />
            <div className="grid max-h-64 gap-1.5 overflow-y-auto">
              {rows.length ? (
                rows.map((row) => option(row, source === row.id, () => setSource(row.id)))
              ) : (
                <p className="py-4 text-center text-sm text-muted-foreground">
                  {t("card.noResults")}
                </p>
              )}
            </div>
          </>
        )}
        <p className="rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
          {t("merge.warning")}
        </p>
        <DialogFooter>
          <Button variant="ghost" disabled={pending} onClick={onClose}>
            {t("form.cancel")}
          </Button>
          <Button disabled={pending || !ids.target || !ids.source} onClick={merge}>
            {pending ? <Loader2 className="mr-2 size-4 animate-spin" /> : null}
            {t("merge.confirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
