"use client";

import { useMemo, useState, useTransition, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import {
  Archive,
  Camera,
  Download,
  Loader2,
  Mail,
  MoreHorizontal,
  Pencil,
  Phone,
  Plus,
  Star,
} from "lucide-react";
import { toast } from "react-toastify";
import { Link } from "@/i18n/navigation";
import { toUnsafeI18nHref } from "@/lib/i18n/unsafe-href";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Segmented } from "@/components/forms/record-form-parts";
import { AvatarCropDialog } from "@/components/v2/media/avatar-crop-dialog";
import {
  deleteCrmContactAction,
  getCrmContactAvatarSignedUrlAction,
  getCrmContactVCardAction,
  linkCrmContactToPartyAction,
  unlinkCrmContactFromPartyAction,
  updateCrmContactAction,
  updateCrmPartyContactLinkAction,
  uploadCrmContactAvatarAction,
} from "@/app/actions/crm";
import type { CrmContactDetail } from "@/server/services/crm-contacts.service";
import type { ContactDirectoryRow } from "@/lib/contacts/types";
import type { CrmContactVisibility } from "@/lib/validations/crm";
import { cn } from "@/lib/utils";
import { CrmRecordHistory } from "../../_components/crm-history";
import { CRM_PERSON_ROLES, initials, type CrmFormOptions } from "../../_components/crm-ui";
import { PartyPicker, type PickedParty } from "../../_components/party-picker";
import { contactKeys } from "./contacts-query";

export interface ContactCardPermissions {
  update: boolean;
  archive: boolean;
  /** Linking to counterparties changes the counterparty. */
  linkParties: boolean;
  history: boolean;
}

const VISIBILITIES: CrmContactVisibility[] = ["private", "branch", "organization"];

/** Saves a text file the browser downloads (a vCard here). */
export function downloadText(name: string, text: string, type = "text/vcard") {
  const url = URL.createObjectURL(new Blob([text], { type: `${type};charset=utf-8` }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * An external contact's card: how to reach them, who sees them, the
 * counterparties they are a person of (with their role there) and the
 * change history. Every change goes straight into the card's cache.
 */
export function ContactCard({
  orgId,
  contact,
  row,
  options,
  can,
  onChanged,
  onArchived,
}: {
  orgId: string;
  contact: CrmContactDetail;
  row: ContactDirectoryRow | null;
  options: CrmFormOptions;
  can: ContactCardPermissions;
  onChanged: () => void;
  onArchived: () => void;
}) {
  const t = useTranslations("modules.crm.ui");
  const queryClient = useQueryClient();
  const [pending, startTransition] = useTransition();
  const [cropFile, setCropFile] = useState<File | null>(null);
  const [linking, setLinking] = useState(false);
  const [picked, setPicked] = useState<PickedParty | null>(null);
  const [role, setRole] = useState("primary");

  const avatar = useQuery({
    queryKey: ["crm-contact-avatar", contact.id, contact.avatar_storage_path],
    queryFn: async () => {
      const result = await getCrmContactAvatarSignedUrlAction(contact.id);
      return result.success ? result.data.signedUrl : null;
    },
    enabled: Boolean(contact.avatar_storage_path),
    staleTime: 10 * 60 * 1000,
  });

  const roles = useMemo(
    () => [
      ...CRM_PERSON_ROLES.map((value) => ({ value, label: t(`personRoles.${value}`) })),
      ...options.contactRoles.map((item) => ({ value: item.key, label: item.label })),
    ],
    [options.contactRoles, t]
  );
  const roleName = (key: string) => roles.find((item) => item.value === key)?.label ?? key;

  const save = (
    run: () => Promise<{ success: boolean; data?: unknown; error?: string } | unknown>,
    done?: string,
    refetch = false
  ) =>
    startTransition(async () => {
      const result = (await run()) as
        | { success: true; data: CrmContactDetail }
        | { success: false; error: string };
      if (!result.success) {
        toast.error(("error" in result && result.error) || t("card.saveError"));
        return;
      }
      if (!refetch && result.data && "parties" in result.data) {
        queryClient.setQueryData(contactKeys.detail(orgId, contact.id), result.data);
      } else {
        await queryClient.invalidateQueries({ queryKey: contactKeys.detail(orgId, contact.id) });
      }
      void queryClient.invalidateQueries({
        queryKey: ["record-history", "crm_contacts", contact.id],
      });
      // The counterparties' cards show this person too.
      void queryClient.invalidateQueries({ queryKey: ["crm-parties", orgId] });
      onChanged();
      if (done) toast.success(done);
    });

  const vcard = () =>
    startTransition(async () => {
      const result = await getCrmContactVCardAction(contact.id);
      if (!result.success) {
        toast.error("error" in result ? result.error : t("card.saveError"));
        return;
      }
      downloadText(result.data.filename, result.data.vcard);
    });

  const uploadAvatar = (file: File) =>
    startTransition(async () => {
      const form = new FormData();
      form.set("contact_id", contact.id);
      form.set("file", file);
      const result = await uploadCrmContactAvatarAction(form);
      if (!result.success) {
        toast.error("error" in result ? result.error : t("card.saveError"));
        return;
      }
      queryClient.setQueryData<CrmContactDetail>(contactKeys.detail(orgId, contact.id), (old) =>
        old ? { ...old, avatar_storage_path: result.data.avatarStoragePath } : old
      );
      queryClient.setQueryData(
        ["crm-contact-avatar", contact.id, result.data.avatarStoragePath],
        result.data.signedUrl
      );
      onChanged();
    });

  const phone = contact.phone || contact.mobile;
  const primary = contact.parties.find((item) => item.is_primary) ?? contact.parties[0];
  const others = contact.parties.length - (primary ? 1 : 0);

  return (
    <div className="min-h-0 flex-1 overflow-y-auto" aria-busy={pending}>
      <div className="border-b px-4 pt-4 pb-4 sm:px-5">
        <div className="flex flex-wrap items-start gap-3">
          <label
            className={cn(
              "group relative grid size-12 shrink-0 place-items-center overflow-hidden rounded-full bg-primary/10 text-sm font-semibold text-primary",
              can.update && "cursor-pointer"
            )}
            title={can.update ? t("contact.changePhoto") : undefined}
          >
            {avatar.data ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={avatar.data} alt="" className="size-full object-cover" />
            ) : (
              initials(contact.display_name)
            )}
            {can.update ? (
              <>
                <span className="absolute inset-0 hidden place-items-center bg-black/40 text-white group-hover:grid">
                  <Camera className="size-4" />
                </span>
                <input
                  type="file"
                  accept="image/*"
                  className="sr-only"
                  aria-label={t("contact.changePhoto")}
                  onChange={(event) => {
                    setCropFile(event.target.files?.[0] ?? null);
                    event.currentTarget.value = "";
                  }}
                />
              </>
            ) : null}
          </label>
          <div className="min-w-0 flex-1">
            <h2 className="text-lg leading-tight font-semibold [overflow-wrap:anywhere]">
              {contact.display_name}
            </h2>
            <p className="mt-0.5 text-sm text-muted-foreground">
              {primary ? (
                <>
                  {contact.job_title || roleName(primary.relationship_type)} {t("contact.at")}{" "}
                  <Link
                    href={toUnsafeI18nHref(`/dashboard/crm/parties?selected=${primary.party_id}`)}
                    className="font-medium text-foreground hover:underline"
                  >
                    {primary.party_display_name}
                  </Link>
                  {others > 0 ? ` ${t("contact.andOthers", { count: others })}` : ""}
                </>
              ) : (
                contact.job_title || t("contact.noParty")
              )}
            </p>
          </div>
        </div>
        <div className="mt-3 flex flex-wrap gap-1.5">
          {phone ? (
            <Button asChild size="sm" variant="outline" className="h-8">
              <a href={`tel:${phone}`}>
                <Phone className="mr-1.5 size-3.5" />
                {t("contact.call")}
              </a>
            </Button>
          ) : null}
          {contact.email ? (
            <Button asChild size="sm" variant="outline" className="h-8">
              <a href={`mailto:${contact.email}`}>
                <Mail className="mr-1.5 size-3.5" />
                {t("form.email")}
              </a>
            </Button>
          ) : null}
          <Button size="sm" variant="outline" className="h-8" disabled={pending} onClick={vcard}>
            <Download className="mr-1.5 size-3.5" />
            {t("contact.vcard")}
          </Button>
          {can.update ? (
            <Button asChild size="sm" variant="outline" className="h-8">
              <Link href={toUnsafeI18nHref(`/dashboard/crm/contacts/${contact.id}/edit`)}>
                <Pencil className="mr-1.5 size-3.5" />
                {t("card.edit")}
              </Link>
            </Button>
          ) : null}
          {can.archive ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  size="sm"
                  variant="outline"
                  className="size-8 p-0"
                  aria-label={t("card.more")}
                >
                  <MoreHorizontal className="size-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem
                  className="text-destructive focus:text-destructive"
                  onSelect={() =>
                    startTransition(async () => {
                      const result = await deleteCrmContactAction(contact.id);
                      if (!result.success) {
                        toast.error("error" in result ? result.error : t("card.saveError"));
                        return;
                      }
                      toast.success(t("contact.archived"));
                      onArchived();
                    })
                  }
                >
                  <Archive className="mr-2 size-4" />
                  {t("card.archive")}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
          {pending ? (
            <Loader2 className="my-auto size-4 animate-spin text-muted-foreground" />
          ) : null}
        </div>
      </div>

      <div className="grid gap-4 p-4 sm:p-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
        <div className="grid content-start gap-4">
          <Section title={t("form.sections.contact")}>
            <dl className="grid grid-cols-[110px_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm">
              <Item label={t("form.email")}>
                {contact.email ? (
                  <a href={`mailto:${contact.email}`} className="hover:underline">
                    {contact.email}
                  </a>
                ) : null}
              </Item>
              <Item label={t("form.phone")}>
                {contact.phone ? (
                  <a href={`tel:${contact.phone}`} className="hover:underline">
                    {contact.phone}
                  </a>
                ) : null}
              </Item>
              <Item label={t("contact.mobile")}>
                {contact.mobile ? (
                  <a href={`tel:${contact.mobile}`} className="hover:underline">
                    {contact.mobile}
                  </a>
                ) : null}
              </Item>
              <Item label={t("card.jobTitle")}>{contact.job_title}</Item>
              <Item label={t("contact.branch")}>{row?.branch_name ?? null}</Item>
              {contact.notes ? (
                <Item label={t("form.sections.notes")}>
                  <span className="whitespace-pre-line">{contact.notes}</span>
                </Item>
              ) : null}
            </dl>
          </Section>
          <Section title={t("contact.whoSees")}>
            {can.update ? (
              <Segmented
                label={t("contact.whoSees")}
                value={contact.visibility_scope}
                options={VISIBILITIES.map((value) => ({
                  value,
                  label: t(`contact.visibility.${value}`),
                }))}
                onChange={(value) =>
                  save(
                    () => updateCrmContactAction({ id: contact.id, visibility_scope: value }),
                    t("form.saved")
                  )
                }
              />
            ) : (
              <p className="text-sm">{t(`contact.visibility.${contact.visibility_scope}`)}</p>
            )}
            <p className="mt-2 text-xs text-muted-foreground">
              {t(`contact.visibilityHint.${contact.visibility_scope}`)}
            </p>
          </Section>
        </div>

        <div className="grid content-start gap-4">
          <Section
            title={t("parties")}
            action={
              can.linkParties && !linking ? (
                <button
                  type="button"
                  className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
                  onClick={() => setLinking(true)}
                >
                  <Plus className="size-3" />
                  {t("contact.linkParty")}
                </button>
              ) : null
            }
          >
            {contact.parties.length ? (
              <ul className="divide-y">
                {contact.parties.map((link) => (
                  <li key={link.id} className="flex flex-wrap items-center gap-2 py-2 first:pt-0">
                    <span className="min-w-0 flex-1">
                      <Link
                        href={toUnsafeI18nHref(`/dashboard/crm/parties?selected=${link.party_id}`)}
                        className="block truncate text-sm font-medium hover:underline"
                      >
                        {link.party_display_name}
                      </Link>
                      <span className="block text-[11px] text-muted-foreground">
                        #{link.counterparty_number}
                        {link.is_primary ? ` · ${t("contact.primaryHere")}` : ""}
                      </span>
                    </span>
                    {can.linkParties ? (
                      <>
                        <select
                          aria-label={t("form.personRole")}
                          className="h-8 w-36 rounded-md border border-input bg-background px-2 text-xs"
                          value={link.relationship_type}
                          onChange={(event) =>
                            save(
                              () =>
                                updateCrmPartyContactLinkAction({
                                  party_id: link.party_id,
                                  link_id: link.id,
                                  relationship_type: event.target.value as "primary",
                                }),
                              undefined,
                              true
                            )
                          }
                        >
                          {roles.some((item) => item.value === link.relationship_type) ? null : (
                            <option value={link.relationship_type}>{link.relationship_type}</option>
                          )}
                          {roles.map((item) => (
                            <option key={item.value} value={item.value}>
                              {item.label}
                            </option>
                          ))}
                        </select>
                        {!link.is_primary ? (
                          <button
                            type="button"
                            className="text-muted-foreground/50 hover:text-amber-500"
                            title={t("card.makePrimary")}
                            aria-label={t("card.makePrimary")}
                            onClick={() =>
                              save(
                                () =>
                                  updateCrmPartyContactLinkAction({
                                    party_id: link.party_id,
                                    link_id: link.id,
                                    is_primary: true,
                                  }),
                                undefined,
                                true
                              )
                            }
                          >
                            <Star className="size-4" />
                          </button>
                        ) : (
                          <Star className="size-4 fill-amber-400 text-amber-500" aria-hidden />
                        )}
                        <button
                          type="button"
                          className="text-xs text-muted-foreground hover:text-destructive"
                          onClick={() =>
                            save(
                              () =>
                                unlinkCrmContactFromPartyAction({
                                  party_id: link.party_id,
                                  link_id: link.id,
                                  contact_id: contact.id,
                                }),
                              t("card.unlinked")
                            )
                          }
                        >
                          {t("card.unlink")}
                        </button>
                      </>
                    ) : (
                      <span className="text-xs text-muted-foreground">
                        {roleName(link.relationship_type)}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            ) : !linking ? (
              <p className="text-sm text-muted-foreground">{t("contact.noParties")}</p>
            ) : null}
            {linking ? (
              <div className="mt-3 grid gap-2 rounded-md border bg-muted/30 p-3">
                <PartyPicker
                  orgId={orgId}
                  value={picked}
                  onChange={setPicked}
                  exclude={contact.parties.map((item) => item.party_id)}
                  autoFocus
                />
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    aria-label={t("form.personRole")}
                    className="h-8 flex-1 rounded-md border border-input bg-background px-2 text-xs"
                    value={role}
                    onChange={(event) => setRole(event.target.value)}
                  >
                    {roles.map((item) => (
                      <option key={item.value} value={item.value}>
                        {item.label}
                      </option>
                    ))}
                  </select>
                  <Button
                    size="sm"
                    className="h-8"
                    disabled={!picked || pending}
                    onClick={() => {
                      if (!picked) return;
                      const party = picked;
                      setPicked(null);
                      setLinking(false);
                      save(
                        () =>
                          linkCrmContactToPartyAction({
                            party_id: party.id,
                            contact_id: contact.id,
                            relationship_type: role as "primary",
                            is_primary: false,
                          }),
                        t("card.linked")
                      );
                    }}
                  >
                    {t("card.link")}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-8"
                    onClick={() => {
                      setLinking(false);
                      setPicked(null);
                    }}
                  >
                    {t("form.cancel")}
                  </Button>
                </div>
              </div>
            ) : null}
          </Section>
          {can.history ? (
            <Section title={t("card.tabs.history")}>
              <CrmRecordHistory tableName="crm_contacts" recordId={contact.id} />
            </Section>
          ) : null}
        </div>
      </div>

      <AvatarCropDialog
        file={cropFile}
        onCancel={() => setCropFile(null)}
        onConfirm={async (file) => {
          setCropFile(null);
          uploadAvatar(file);
        }}
      />
    </div>
  );
}

function Section({
  title,
  action,
  children,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="rounded-lg border bg-background">
      <header className="flex items-center justify-between gap-2 border-b px-3.5 py-2">
        <h3 className="text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
          {title}
        </h3>
        {action}
      </header>
      <div className="p-3.5">{children}</div>
    </section>
  );
}

function Item({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-xs text-muted-foreground sm:pt-0.5">{label}</dt>
      <dd className="min-w-0 break-words">{children || "—"}</dd>
    </>
  );
}
