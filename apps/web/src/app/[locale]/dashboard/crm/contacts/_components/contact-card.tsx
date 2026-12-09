"use client";

import { useMemo, useState, useTransition } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import {
  Archive,
  Building2,
  Camera,
  Lock,
  Users,
  Download,
  Link2,
  Mail,
  Pencil,
  Phone,
  Plus,
  Star,
} from "lucide-react";
import { toast } from "react-toastify";
import { Link } from "@/i18n/navigation";
import { toUnsafeI18nHref } from "@/lib/i18n/unsafe-href";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { AvatarCropDialog } from "@/components/v2/media/avatar-crop-dialog";
import {
  deleteCrmContactAction,
  getCrmContactAvatarSignedUrlAction,
  getCrmContactVCardAction,
  linkCrmContactToPartyAction,
  unlinkCrmContactFromPartyAction,
  updateCrmPartyContactLinkAction,
  updateCrmContactAction,
  uploadCrmContactAvatarAction,
} from "@/app/actions/crm";
import { CommentsThread } from "@/components/features/comments";
import type { CrmContactDetail } from "@/server/services/crm-contacts.service";
import type { ContactDirectoryRow } from "@/lib/contacts/types";
import type { CrmContactVisibility } from "@/lib/validations/crm";
import { cn } from "@/lib/utils";
import { CrmRecordHistory } from "../../_components/crm-history";
import {
  CardAvatar,
  CardHeader,
  CardMenuTrigger,
  CardTabs,
  InlineTags,
  Panel,
  PersonLine,
  ReachValue,
  Row,
  Rows,
} from "../../_components/crm-card";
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

type ContactCardTab = "przeglad" | "kontrahenci" | "komentarze" | "historia";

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
  const [tab, setTab] = useState<ContactCardTab>("przeglad");
  const tc = useTranslations("modules.crm");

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

  const primary = contact.parties.find((item) => item.is_primary) ?? contact.parties[0];
  const others = contact.parties.length - (primary ? 1 : 0);
  const tabs = [
    { id: "przeglad" as const, label: t("card.tabs.overview") },
    { id: "kontrahenci" as const, label: t("parties"), count: contact.parties.length },
    { id: "komentarze" as const, label: t("card.tabs.comments") },
    ...(can.history ? [{ id: "historia" as const, label: t("card.tabs.history") }] : []),
  ];
  const active = tabs.some((item) => item.id === tab) ? tab : "przeglad";
  const startLinking = () => {
    setTab("kontrahenci");
    setLinking(true);
  };

  return (
    <div className="min-h-0 flex-1 overflow-y-auto" aria-busy={pending}>
      <CardHeader
        avatar={
          <label
            className={cn("group relative shrink-0", can.update && "cursor-pointer")}
            title={can.update ? t("contact.changePhoto") : undefined}
          >
            <CardAvatar initials={initials(contact.display_name)} src={avatar.data}>
              {can.update ? (
                <span className="absolute inset-0 hidden place-items-center rounded-lg bg-black/40 text-white group-hover:grid">
                  <Camera className="size-4" />
                </span>
              ) : null}
            </CardAvatar>
            {can.update ? (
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
            ) : null}
          </label>
        }
        title={contact.display_name}
        badges={
          <>
            <Badge variant="outline" className="font-normal">
              {contact.parties.length ? t("contact.kindParty") : tc("directory.kinds.external")}
            </Badge>
            <VisibilityBadge scope={contact.visibility_scope} />
          </>
        }
        subtitle={
          primary ? (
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
            contact.job_title || null
          )
        }
        menu={
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <CardMenuTrigger label={t("card.more")} pending={pending} />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {can.update ? (
                <DropdownMenuItem asChild>
                  <Link href={toUnsafeI18nHref(`/dashboard/crm/contacts/${contact.id}/edit`)}>
                    <Pencil className="mr-2 size-4" />
                    {t("card.edit")}
                  </Link>
                </DropdownMenuItem>
              ) : null}
              {can.linkParties ? (
                <DropdownMenuItem onSelect={startLinking}>
                  <Link2 className="mr-2 size-4" />
                  {t("contact.linkParty")}
                </DropdownMenuItem>
              ) : null}
              <DropdownMenuItem disabled={pending} onSelect={vcard}>
                <Download className="mr-2 size-4" />
                {t("contact.vcard")}
              </DropdownMenuItem>
              {can.archive ? (
                <>
                  <DropdownMenuSeparator />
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
                </>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
        }
      >
        <InlineTags
          tags={contact.tags}
          suggestions={options.tags}
          editable={can.update}
          onSave={(tags) => save(() => updateCrmContactAction({ id: contact.id, tags }))}
        />
      </CardHeader>

      <CardTabs label={contact.display_name} tabs={tabs} active={active} onTab={setTab} />

      <div role="tabpanel" className="p-4 sm:p-5">
        {active === "przeglad" ? (
          <div className="grid gap-4 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
            <div className="grid min-w-0 content-start gap-4">
              <ContactDetailsPanel
                email={contact.email}
                phone={contact.phone}
                mobile={contact.mobile}
                jobTitle={contact.job_title}
                branch={row?.branch_name ?? null}
              />
            </div>
            <div className="grid min-w-0 content-start gap-4">
              <Panel
                title={t("parties")}
                action={
                  contact.parties.length || can.linkParties ? (
                    <button
                      type="button"
                      className="text-xs text-primary hover:underline"
                      onClick={() =>
                        contact.parties.length ? setTab("kontrahenci") : startLinking()
                      }
                    >
                      {contact.parties.length ? t("card.manage") : t("contact.linkParty")}
                    </button>
                  ) : null
                }
              >
                {contact.parties.length ? (
                  <ul className="grid gap-2.5">
                    {contact.parties.slice(0, 5).map((link) => (
                      <li key={link.id}>
                        <PersonLine
                          initials={initials(link.party_display_name)}
                          name={
                            <Link
                              href={toUnsafeI18nHref(
                                `/dashboard/crm/parties?selected=${link.party_id}`
                              )}
                              className="hover:underline"
                            >
                              {link.party_display_name}
                            </Link>
                          }
                          detail={`${roleName(link.relationship_type)} · #${link.counterparty_number}`}
                          trailing={
                            link.is_primary ? (
                              <Star
                                className="size-4 shrink-0 fill-amber-400 text-amber-500"
                                aria-label={t("contact.primaryHere")}
                              />
                            ) : null
                          }
                        />
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-sm text-muted-foreground">{t("contact.noParties")}</p>
                )}
              </Panel>
              {contact.notes ? (
                <Panel title={t("form.sections.notes")}>
                  <p className="text-sm whitespace-pre-line">{contact.notes}</p>
                </Panel>
              ) : null}
            </div>
          </div>
        ) : active === "kontrahenci" ? (
          <Panel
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
          </Panel>
        ) : active === "komentarze" ? (
          <CommentsThread
            targetType="crm.contact"
            targetId={contact.id}
            density="compact"
            composer="top"
            showTitle={false}
            labels={{
              title: t("card.comments.title"),
              empty: t("card.comments.empty"),
              placeholder: t("card.comments.placeholder"),
              submit: t("card.comments.submit"),
            }}
          />
        ) : (
          <CrmRecordHistory tableName="crm_contacts" recordId={contact.id} />
        )}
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

/** E-mail and phones (with "write" / "call" buttons), job title and branch. */
export function ContactDetailsPanel({
  email,
  phone,
  mobile,
  jobTitle,
  branch,
}: {
  email: string | null;
  phone: string | null;
  mobile: string | null;
  jobTitle: string | null;
  branch: string | null;
}) {
  const t = useTranslations("modules.crm.ui");
  const call = (number: string) => (
    <ReachValue
      value={number}
      href={`tel:${number}`}
      actions={[{ href: `tel:${number}`, icon: Phone, label: t("contact.call") }]}
    />
  );
  return (
    <Panel title={t("form.sections.contact")}>
      <Rows>
        <Row label={t("form.email")}>
          {email ? (
            <ReachValue
              value={email}
              href={`mailto:${email}`}
              actions={[{ href: `mailto:${email}`, icon: Mail, label: t("contact.writeEmail") }]}
            />
          ) : null}
        </Row>
        <Row label={t("form.phone")}>{phone ? call(phone) : null}</Row>
        <Row label={t("contact.mobile")}>{mobile ? call(mobile) : null}</Row>
        <Row label={t("card.jobTitle")}>{jobTitle}</Row>
        <Row label={t("contact.branch")}>{branch}</Row>
      </Rows>
    </Panel>
  );
}

const VISIBILITY_ICONS = { private: Lock, branch: Users, organization: Building2 } as const;

/** Who sees the contact, compact; it is changed in the contact's edit form. */
function VisibilityBadge({ scope }: { scope: CrmContactVisibility }) {
  const t = useTranslations("modules.crm.ui");
  const Icon = VISIBILITY_ICONS[scope];
  const hint = `${t("contact.whoSeesShort")}: ${t(`contact.visibility.${scope}`)}. ${t(`contact.visibilityHint.${scope}`)}`;
  return (
    <Badge
      variant="outline"
      className="gap-1 font-normal text-muted-foreground"
      title={hint}
      aria-label={hint}
    >
      <Icon className="size-3" aria-hidden />
      {t(`contact.visibility.${scope}`)}
    </Badge>
  );
}
