"use client";

import { useMemo, useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { Download, Eye, Link2 } from "lucide-react";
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
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { FormField } from "@/components/forms/record-form-parts";
import {
  getCrmContactVCardAction,
  linkCrmContactToPartyAction,
  updateCrmContactAction,
} from "@/app/actions/crm";
import type { ContactDirectoryRow } from "@/lib/contacts/types";
import type { CrmContactVisibility } from "@/lib/validations/crm";
import { CRM_PERSON_ROLES, type CrmFormOptions } from "../../_components/crm-ui";
import { PartyPicker, type PickedParty } from "../../_components/party-picker";
import { downloadText } from "./contact-card";

const PARALLEL = 4;

async function eachRow<T, R extends { success: boolean }>(rows: T[], run: (row: T) => Promise<R>) {
  const results: R[] = [];
  for (let at = 0; at < rows.length; at += PARALLEL) {
    results.push(...(await Promise.all(rows.slice(at, at + PARALLEL).map(run))));
  }
  return results;
}

/**
 * The actions on the ticked contacts (external ones; employees are kept in
 * their profiles): one vCard file, who sees them, linking to a counterparty.
 */
export function ContactsBulkActions({
  orgId,
  rows,
  options,
  canUpdate,
  canLinkParties,
  onDone,
}: {
  orgId: string;
  rows: ContactDirectoryRow[];
  options: CrmFormOptions;
  canUpdate: boolean;
  canLinkParties: boolean;
  onDone: () => void;
}) {
  const t = useTranslations("modules.crm.ui");
  const [pending, startTransition] = useTransition();
  const [linking, setLinking] = useState(false);
  const [party, setParty] = useState<PickedParty | null>(null);
  const [role, setRole] = useState("primary");
  const external = rows.filter((row) => row.kind === "external" && row.contact_id);
  const roles = useMemo(
    () => [
      ...CRM_PERSON_ROLES.map((value) => ({ value, label: t(`personRoles.${value}`) })),
      ...options.contactRoles.map((item) => ({ value: item.key, label: item.label })),
    ],
    [options.contactRoles, t]
  );

  if (!external.length) return null;

  const report = (results: Array<{ success: boolean }>, done: string) => {
    const ok = results.filter((result) => result.success).length;
    const failed = results.length - ok;
    if (ok) toast.success(`${done}: ${ok}`);
    if (failed) toast.error(t("bulk.failed", { count: failed }));
  };

  const vcards = () =>
    startTransition(async () => {
      const results = await eachRow(external, (row) => getCrmContactVCardAction(row.contact_id!));
      const cards = results.flatMap((result) => (result.success ? [result.data.vcard.trim()] : []));
      if (cards.length) downloadText("kontakty.vcf", `${cards.join("\r\n")}\r\n`);
      if (cards.length < results.length) {
        toast.error(t("bulk.failed", { count: results.length - cards.length }));
      }
    });

  const setVisibility = (visibility: CrmContactVisibility) =>
    startTransition(async () => {
      const results = await eachRow(external, (row) =>
        updateCrmContactAction({ id: row.contact_id!, visibility_scope: visibility })
      );
      report(results, t("bulk.visibilitySet"));
      onDone();
    });

  const link = () =>
    startTransition(async () => {
      if (!party) return;
      const target = party;
      setLinking(false);
      setParty(null);
      const results = await eachRow(
        external.filter((row) => !row.parties?.some((item) => item.party_id === target.id)),
        (row) =>
          linkCrmContactToPartyAction({
            party_id: target.id,
            contact_id: row.contact_id!,
            relationship_type: role as "primary",
            is_primary: false,
          })
      );
      report(results, t("bulk.linked", { name: target.display_name }));
      onDone();
    });

  return (
    <>
      <Button size="sm" variant="outline" className="h-7" disabled={pending} onClick={vcards}>
        <Download className="mr-1.5 size-3.5" />
        {t("contact.vcard")}
      </Button>
      {canUpdate ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="sm" variant="outline" className="h-7" disabled={pending}>
              <Eye className="mr-1.5 size-3.5" />
              {t("contact.whoSeesShort")}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            {(["private", "branch", "organization"] as const).map((value) => (
              <DropdownMenuItem key={value} onSelect={() => setVisibility(value)}>
                {t(`contact.visibility.${value}`)}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
      {canLinkParties ? (
        <Button
          size="sm"
          variant="outline"
          className="h-7"
          disabled={pending}
          onClick={() => setLinking(true)}
        >
          <Link2 className="mr-1.5 size-3.5" />
          {t("contact.linkParty")}
        </Button>
      ) : null}
      <Dialog open={linking} onOpenChange={(open) => !pending && setLinking(open)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t("contact.linkParty")}</DialogTitle>
            <DialogDescription>{t("bulk.linkHint", { count: external.length })}</DialogDescription>
          </DialogHeader>
          <FormField id="bulk-party" label={t("contact.party")}>
            <PartyPicker
              id="bulk-party"
              orgId={orgId}
              value={party}
              onChange={setParty}
              autoFocus
            />
          </FormField>
          <FormField id="bulk-role" label={t("form.personRole")}>
            <select
              id="bulk-role"
              value={role}
              onChange={(event) => setRole(event.target.value)}
              className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
            >
              {roles.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.label}
                </option>
              ))}
            </select>
          </FormField>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setLinking(false)}>
              {t("form.cancel")}
            </Button>
            <Button disabled={!party || pending} onClick={link}>
              {t("card.link")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
