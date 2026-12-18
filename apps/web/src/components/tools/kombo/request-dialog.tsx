"use client";

import { useEffect, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "react-toastify";
import { AlertTriangle, CheckCircle2, Copy, Loader2, MailCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  buildRequestMail,
  groupRequestItems,
  mailtoHref,
  parseEmails,
  type RequestGroup,
  type RequestItem,
} from "@/lib/tools/kombo/requests";
import { useUserStoreV2 } from "@/lib/stores/v2/user-store";
import type { GroupStockBranchContact } from "@/server/services/group-stock.service";
import { useBranchCard, useCreateRequests } from "./use-kombo";

interface Draft {
  to: string | null;
  contactId: string | null;
  subject: string | null;
  body: string | null;
  saved: string | null;
}

const EMPTY: Draft = { to: null, contactId: null, subject: null, body: null, saved: null };
const REMIND_DAYS = 2;

/** The contact a request goes to: the primary one not reported out of date. */
export function requestContact(
  contacts: GroupStockBranchContact[]
): GroupStockBranchContact | null {
  const withMail = contacts.filter((c) => c.email);
  const usable = withMail.filter((c) => !c.reported_at);
  return usable.find((c) => c.is_primary) ?? usable[0] ?? withMail[0] ?? null;
}

/** Requests to branches (mockup 02): one e-mail per branch, saved before it opens. */
export function RequestDialog({
  orgId,
  items,
  ourLocation,
  open,
  onOpenChange,
}: {
  orgId: string;
  items: RequestItem[];
  ourLocation: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations("modules.tools.kombo.request");
  const user = useUserStoreV2((s) => s.user);
  const signature = [user?.first_name, user?.last_name].filter(Boolean).join(" ") || null;
  const groups = useMemo(() => groupRequestItems(items), [items]);
  const [active, setActive] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [orderRef, setOrderRef] = useState("");
  const [remind, setRemind] = useState(true);
  const create = useCreateRequests(orgId);

  // A new set of items starts over.
  useEffect(() => {
    setDrafts({});
    setActive(groups[0]?.key ?? null);
  }, [groups]);

  const group = groups.find((g) => g.key === active) ?? groups[0] ?? null;
  const patch = (key: string, p: Partial<Draft>) =>
    setDrafts((d) => ({ ...d, [key]: { ...EMPTY, ...d[key], ...p } }));

  function mailOf(g: RequestGroup) {
    const generated = buildRequestMail(g, {
      ourLocation,
      orderRef: orderRef.trim() || null,
      signature,
    });
    const d = drafts[g.key] ?? EMPTY;
    return {
      to: d.to ?? "",
      subject: d.subject ?? generated.subject,
      body: d.body ?? generated.body,
    };
  }

  function send(g: RequestGroup) {
    const mail = mailOf(g);
    const to = parseEmails(mail.to);
    create.mutate(
      [
        {
          party_id: g.partyId,
          location: g.location,
          party_contact_id: drafts[g.key]?.contactId ?? null,
          to,
          subject: mail.subject.slice(0, 300),
          order_ref: orderRef.trim().slice(0, 100) || null,
          remind_days: remind ? REMIND_DAYS : null,
          lines: g.items.map((i) => ({
            part_number: i.number,
            part_name: i.name,
            qty: i.qty,
            warehouse_id: i.lot.warehouse_id,
            warehouse: i.lot.warehouse,
            doc_number: i.lot.doc_number,
            doc_date: i.lot.doc_date,
            days: i.lot.days,
            value: i.lot.value,
            blocks: i.lot.blocks,
          })),
        },
      ],
      {
        onSuccess: (res) => {
          const number = res[0]?.number ?? "";
          patch(g.key, { saved: number });
          toast.success(t("saved", { number }));
          window.location.href = mailtoHref(to, `${mail.subject} [${number}]`, mail.body);
          const next = groups.find((x) => x.key !== g.key && !drafts[x.key]?.saved);
          if (next) setActive(next.key);
        },
        onError: (e) => {
          const code = e instanceof Error ? e.message : "";
          toast.error(
            ["unauthorized", "invalid_input", "not_found"].includes(code)
              ? t(`errors.${code}`)
              : t("errors.unexpected")
          );
        },
      }
    );
  }

  async function copy(g: RequestGroup) {
    const mail = mailOf(g);
    try {
      await navigator.clipboard.writeText(`${mail.subject}\n\n${mail.body}`);
      toast.success(t("copied"));
    } catch {
      toast.error(t("copyFailed"));
    }
  }

  const savedCount = groups.filter((g) => drafts[g.key]?.saved).length;
  const mail = group ? mailOf(group) : null;
  const saved = group ? drafts[group.key]?.saved : null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="dt-tokens flex max-h-[92dvh] max-w-4xl flex-col gap-0 overflow-hidden p-0">
        <DialogHeader className="border-b px-5 py-4 text-left">
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription>
            {t("summary", { items: items.length, branches: groups.length })}
          </DialogDescription>
        </DialogHeader>
        <div className="flex min-h-0 flex-1 flex-col md:flex-row">
          <ul className="flex shrink-0 gap-1 overflow-x-auto border-b bg-[var(--surface-subtle)] p-2 md:w-64 md:flex-col md:overflow-y-auto md:border-r md:border-b-0">
            {groups.map((g) => (
              <GroupItem
                key={g.key}
                orgId={orgId}
                group={g}
                active={g.key === group?.key}
                draft={drafts[g.key] ?? EMPTY}
                onSelect={() => setActive(g.key)}
                onContact={(c) => {
                  if (!drafts[g.key]?.to && c)
                    patch(g.key, { to: c.email ?? "", contactId: c.link_id });
                }}
              />
            ))}
          </ul>
          {group && mail && (
            <div className="flex min-w-0 flex-1 flex-col gap-3 overflow-auto p-4 md:p-5">
              <div className="grid grid-cols-[72px_1fr] items-center gap-2 text-sm">
                <Label htmlFor="kombo-req-to">{t("to")}</Label>
                <Input
                  id="kombo-req-to"
                  className="h-8"
                  value={mail.to}
                  placeholder={t("toPlaceholder")}
                  onChange={(e) => patch(group.key, { to: e.target.value, contactId: null })}
                />
                <Label htmlFor="kombo-req-subject">{t("subject")}</Label>
                <Input
                  id="kombo-req-subject"
                  className="h-8"
                  value={mail.subject}
                  maxLength={300}
                  onChange={(e) => patch(group.key, { subject: e.target.value })}
                />
                <Label htmlFor="kombo-req-ref">{t("orderRef")}</Label>
                <Input
                  id="kombo-req-ref"
                  className="h-8"
                  value={orderRef}
                  maxLength={100}
                  placeholder={t("orderRefPlaceholder")}
                  onChange={(e) => setOrderRef(e.target.value)}
                />
              </div>
              <Textarea
                aria-label={t("body")}
                rows={12}
                className="min-h-56 font-mono text-[13px]"
                value={mail.body}
                onChange={(e) => patch(group.key, { body: e.target.value })}
              />
              <label className="inline-flex items-center gap-2 text-xs text-muted-foreground">
                <Switch checked={remind} onCheckedChange={setRemind} />
                {t("remind", { days: REMIND_DAYS })}
              </label>
              {saved && (
                <p className="inline-flex items-center gap-1.5 text-sm text-emerald-700 dark:text-emerald-300">
                  <CheckCircle2 className="size-4" aria-hidden />
                  {t("savedAs", { number: saved })}
                </p>
              )}
            </div>
          )}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t px-5 py-3">
          <span className="text-xs text-muted-foreground">
            {savedCount ? t("progress", { done: savedCount, total: groups.length }) : t("hint")}
          </span>
          {group && (
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => void copy(group)}>
                <Copy className="mr-1.5 size-4" aria-hidden />
                {t("copy")}
              </Button>
              <Button disabled={create.isPending} onClick={() => send(group)}>
                {create.isPending ? (
                  <Loader2 className="mr-1.5 size-4 animate-spin" aria-hidden />
                ) : (
                  <MailCheck className="mr-1.5 size-4" aria-hidden />
                )}
                {saved ? t("sendAgain") : t("send")}
              </Button>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function GroupItem({
  orgId,
  group,
  active,
  draft,
  onSelect,
  onContact,
}: {
  orgId: string;
  group: RequestGroup;
  active: boolean;
  draft: Draft;
  onSelect: () => void;
  onContact: (c: GroupStockBranchContact | null) => void;
}) {
  const t = useTranslations("modules.tools.kombo.request");
  const card = useBranchCard(orgId, group.partyId ?? "", !!group.partyId);
  const contact = card.data ? requestContact(card.data.contacts) : null;
  const contactId = contact?.link_id;

  useEffect(() => {
    if (contactId) onContact(contact);
    // only when the contact is known
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contactId]);

  const to = draft.to ?? contact?.email ?? "";
  return (
    <li className="shrink-0 md:shrink">
      <button
        type="button"
        onClick={onSelect}
        aria-current={active}
        className={`w-56 rounded-md px-3 py-2 text-left text-sm md:w-full ${
          active ? "bg-background shadow-sm" : "hover:bg-background/60"
        }`}
      >
        <span className="flex items-center justify-between gap-2">
          <span className="truncate font-medium">{group.location}</span>
          {draft.saved ? (
            <CheckCircle2 className="size-4 shrink-0 text-emerald-600" aria-label={draft.saved} />
          ) : (
            <span className="text-xs tabular-nums text-muted-foreground">{group.items.length}</span>
          )}
        </span>
        {card.isLoading ? (
          <span className="block text-xs text-muted-foreground">…</span>
        ) : parseEmails(to).length ? (
          <span className="block truncate text-xs text-muted-foreground">
            {contact && !draft.to ? `${contact.display_name} · ` : ""}
            {to}
          </span>
        ) : (
          <span className="inline-flex items-center gap-1 text-xs text-[var(--danger)]">
            <AlertTriangle className="size-3" aria-hidden /> {t("noEmail")}
          </span>
        )}
      </button>
    </li>
  );
}
