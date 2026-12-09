"use client";

import { useMemo, useRef, useState, useTransition, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { ChevronLeft, Loader2, Plus, Trash2 } from "lucide-react";
import { toast } from "react-toastify";
import { Link, useRouter } from "@/i18n/navigation";
import { toUnsafeI18nHref } from "@/lib/i18n/unsafe-href";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  FormCard,
  FormField,
  Segmented,
  SectionNav,
  type SectionStatus,
} from "@/components/forms/record-form-parts";
import {
  createCrmContactAction,
  linkCrmContactToPartyAction,
  listCrmContactsForDataViewAction,
  updateCrmContactAction,
} from "@/app/actions/crm";
import type { CrmContactDetail, CrmContactListRow } from "@/server/services/crm-contacts.service";
import type { CrmContactVisibility } from "@/lib/validations/crm";
import {
  CRM_PERSON_ROLES,
  initials,
  joinPersonName,
  personNameParts,
  type CrmFormOptions,
} from "../../_components/crm-ui";
import { PartyPicker, type PickedParty } from "../../_components/party-picker";
import { TagInput } from "../../_components/tag-input";

type SectionId = "basic" | "contact" | "parties" | "visibility" | "notes";

interface PartyRow {
  key: number;
  party: PickedParty | null;
  role: string;
  primary: boolean;
}

const LIST = "/dashboard/crm/contacts";
const VISIBILITIES: CrmContactVisibility[] = ["private", "branch", "organization"];

/**
 * An external contact's form, in the product form's layout: new (with the
 * counterparties to link at once) or edit (the person's own fields; links
 * are changed on the card).
 */
export function ContactForm({
  mode,
  contact,
  options,
  orgId,
  defaultVisibility,
  presetParty,
}: {
  mode: "create" | "edit";
  contact?: CrmContactDetail;
  options: CrmFormOptions;
  orgId: string;
  defaultVisibility: CrmContactVisibility;
  /** Opened from a counterparty: it is the first one to link. */
  presetParty?: PickedParty | null;
}) {
  const t = useTranslations("modules.crm.ui");
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const [pending, startTransition] = useTransition();
  const creating = mode === "create";

  const initialName = contact ? personNameParts(contact) : { first: "", last: "" };
  const [firstName, setFirstName] = useState(initialName.first);
  const [lastName, setLastName] = useState(initialName.last);
  const name = joinPersonName(firstName, lastName);
  const [jobTitle, setJobTitle] = useState(contact?.job_title ?? "");
  const [tags, setTags] = useState<string[]>(contact?.tags ?? []);
  const [email, setEmail] = useState(contact?.email ?? "");
  const [phone, setPhone] = useState(contact?.phone ?? "");
  const [mobile, setMobile] = useState(contact?.mobile ?? "");
  const [visibility, setVisibility] = useState<CrmContactVisibility>(
    contact?.visibility_scope ?? defaultVisibility
  );
  const [linkedUser, setLinkedUser] = useState(contact?.linked_user_id ?? "");
  const [notes, setNotes] = useState(contact?.notes ?? "");
  const [parties, setParties] = useState<PartyRow[]>(
    creating ? [{ key: 1, party: presetParty ?? null, role: "primary", primary: true }] : []
  );
  const [addAnother, setAddAnother] = useState(false);
  const [emailTaken, setEmailTaken] = useState<CrmContactListRow | null>(null);
  const [errors, setErrors] = useState<Partial<Record<string, string>>>({});
  const rowKey = useRef(1);

  const roles = useMemo(
    () => [
      ...CRM_PERSON_ROLES.map((value) => ({ value, label: t(`personRoles.${value}`) })),
      ...options.contactRoles.map((item) => ({ value: item.key, label: item.label })),
    ],
    [options.contactRoles, t]
  );
  const roleName = (key: string) => roles.find((item) => item.value === key)?.label ?? key;

  const checkEmail = async () => {
    const value = email.trim().toLowerCase();
    if (!value.includes("@")) return setEmailTaken(null);
    const result = await listCrmContactsForDataViewAction(
      { search: value, page: 1, pageSize: 5, sort: null, filters: {} },
      orgId
    );
    setEmailTaken(
      result.success
        ? (result.data.rows.find(
            (row) => row.email?.toLowerCase() === value && row.id !== contact?.id
          ) ?? null)
        : null
    );
  };

  const status = (id: SectionId, done: boolean): SectionStatus =>
    id === "basic" && errors.name ? "error" : done ? "done" : "empty";
  const chosen = parties.filter((row) => row.party);
  const sections: Array<{
    id: SectionId;
    label: string;
    status: SectionStatus;
    optional?: boolean;
  }> = [
    { id: "basic", label: t("form.sections.basic"), status: status("basic", Boolean(name.trim())) },
    {
      id: "contact",
      label: t("form.sections.contact"),
      status: status("contact", Boolean(email || phone || mobile)),
    },
    ...(creating
      ? [
          {
            id: "parties" as const,
            label: t("parties"),
            status: status("parties", chosen.length > 0),
            optional: true,
          },
        ]
      : []),
    {
      id: "visibility",
      label: t("contact.whoSees"),
      status: status("visibility", true),
      optional: true,
    },
    {
      id: "notes",
      label: t("form.sections.notes"),
      status: status("notes", Boolean(notes.trim())),
      optional: true,
    },
  ];
  const goTo = (id: string) => {
    const element = document.getElementById(`section-${id}`);
    element?.scrollIntoView({ behavior: "smooth", block: "start" });
    element?.focus({ preventScroll: true });
  };

  const reset = () => {
    setFirstName("");
    setLastName("");
    setJobTitle("");
    setEmail("");
    setPhone("");
    setMobile("");
    setNotes("");
    setLinkedUser("");
    setEmailTaken(null);
    setParties([{ key: ++rowKey.current, party: null, role: "primary", primary: true }]);
    window.scrollTo({ top: 0 });
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim()) {
      setErrors({ name: t("contact.nameRequired") });
      goTo("basic");
      return;
    }
    setErrors({});
    const fields = {
      display_name: name,
      first_name: firstName.trim() || null,
      last_name: lastName.trim() || null,
      job_title: jobTitle.trim() || null,
      tags,
      email: email.trim() || null,
      phone: phone.trim() || null,
      mobile: mobile.trim() || null,
      visibility_scope: visibility,
      linked_user_id: linkedUser || null,
      notes: notes.trim() || null,
    };
    startTransition(async () => {
      if (!creating && contact) {
        const result = await updateCrmContactAction({ id: contact.id, ...fields });
        if (!result.success) {
          toast.error("error" in result ? result.error : t("card.saveError"));
          return;
        }
        toast.success(t("form.saved"));
        router.push(toUnsafeI18nHref(`${LIST}?selected=${contact.id}`));
        router.refresh();
        return;
      }
      const created = await createCrmContactAction(fields);
      if (!created.success) {
        toast.error("error" in created ? created.error : t("card.saveError"));
        return;
      }
      const id = created.data.id;
      // The links one by one: a refused one does not undo the person.
      let failed = 0;
      for (const row of chosen) {
        const linked = await linkCrmContactToPartyAction({
          party_id: row.party!.id,
          contact_id: id,
          relationship_type: row.role as "primary",
          is_primary: row.primary,
        });
        if (!linked.success) failed += 1;
      }
      if (failed) toast.error(t("contact.linkFailed", { count: failed }));
      toast.success(t("contact.created", { name: created.data.display_name }));
      if (addAnother) {
        reset();
        return;
      }
      router.push(toUnsafeI18nHref(`${LIST}?selected=${id}`));
      router.refresh();
    });
  };

  const saveLabel = creating ? t("contact.save") : t("form.saveChanges");
  const saveBox = (
    <div className="grid gap-2">
      <p className="text-xs text-muted-foreground">
        {t("form.requiredCount", { done: name.trim() ? 1 : 0, total: 1 })}
      </p>
      <Button type="submit" disabled={pending} className="w-full">
        {pending ? <Loader2 className="mr-2 size-4 animate-spin" /> : null}
        {saveLabel}
      </Button>
      {creating ? (
        <label className="flex items-center gap-2 text-xs text-muted-foreground">
          <input
            type="checkbox"
            checked={addAnother}
            onChange={(event) => setAddAnother(event.target.checked)}
            className="size-3.5 accent-primary"
          />
          {t("contact.addAnother")}
        </label>
      ) : null}
      <Button asChild type="button" variant="ghost" size="sm" className="w-full">
        <Link href={toUnsafeI18nHref(contact ? `${LIST}?selected=${contact.id}` : LIST)}>
          {t("form.cancel")}
        </Link>
      </Button>
      <p className="text-[11px] text-muted-foreground">
        <kbd className="rounded border px-1">Ctrl</kbd> +{" "}
        <kbd className="rounded border px-1">Enter</kbd> {t("form.shortcut")}
      </p>
    </div>
  );

  const firstParty = chosen[0]?.party?.display_name ?? contact?.parties[0]?.party_display_name;

  return (
    <form
      ref={formRef}
      onSubmit={submit}
      noValidate
      onKeyDown={(event) => {
        if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
          event.preventDefault();
          formRef.current?.requestSubmit();
        }
      }}
      className="flex min-h-[calc(100vh-4rem)] flex-col bg-muted/30 text-foreground"
    >
      <nav
        aria-label={t("form.breadcrumb")}
        className="flex h-12 items-center gap-1.5 border-b bg-background px-4 text-sm sm:px-6"
      >
        <Link
          href={toUnsafeI18nHref(LIST)}
          className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground"
        >
          <ChevronLeft className="size-4" aria-hidden />
          {t("contacts")}
        </Link>
        <span className="text-muted-foreground" aria-hidden>
          /
        </span>
        <span className="truncate font-medium">
          {creating ? t("contact.new") : contact?.display_name}
        </span>
      </nav>

      <div className="mx-auto grid w-full max-w-[1280px] flex-1 gap-6 px-4 py-6 sm:px-6 lg:grid-cols-[200px_minmax(0,1fr)] xl:grid-cols-[200px_minmax(0,1fr)_280px]">
        <aside className="hidden lg:block">
          <div className="sticky top-6 grid grid-cols-[minmax(0,1fr)] gap-4">
            <SectionNav
              title={creating ? t("contact.new") : t("contact.edit")}
              optionalLabel={t("form.optional")}
              sections={sections}
              statusLabels={{
                done: t("form.status.done"),
                error: t("form.status.error"),
                empty: t("form.status.empty"),
              }}
              onSelect={goTo}
            />
            <div className="rounded-xl border bg-background p-3 shadow-sm">{saveBox}</div>
          </div>
        </aside>

        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-4">
          <header className="grid gap-1">
            <h1 className="text-2xl font-semibold">
              {creating ? t("contact.new") : t("contact.edit")}
            </h1>
            <p className="text-sm text-muted-foreground">
              {creating ? t("contact.introCreate") : t("contact.introEdit")}
            </p>
          </header>

          <FormCard id="basic" title={t("form.sections.basic")}>
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField
                id="contact-first-name"
                label={t("form.firstName")}
                required
                error={errors.name}
              >
                <Input
                  id="contact-first-name"
                  autoFocus={creating}
                  autoComplete="off"
                  value={firstName}
                  aria-invalid={Boolean(errors.name)}
                  onChange={(event) => {
                    setFirstName(event.target.value);
                    if (errors.name) setErrors({});
                  }}
                />
              </FormField>
              <FormField id="contact-last-name" label={t("form.lastName")}>
                <Input
                  id="contact-last-name"
                  autoComplete="off"
                  value={lastName}
                  onChange={(event) => {
                    setLastName(event.target.value);
                    if (errors.name) setErrors({});
                  }}
                />
              </FormField>
              <FormField id="contact-job" label={t("card.jobTitle")}>
                <Input
                  id="contact-job"
                  value={jobTitle}
                  onChange={(event) => setJobTitle(event.target.value)}
                />
              </FormField>
              <div className="sm:col-span-2">
                <FormField id="contact-tags" label={t("form.tags")}>
                  <TagInput
                    id="contact-tags"
                    value={tags}
                    onChange={setTags}
                    suggestions={options.tags}
                    placeholder={t("form.tagsPlaceholder")}
                    removeLabel={(tag) => t("form.removeTag", { tag })}
                  />
                </FormField>
              </div>
            </div>
          </FormCard>

          <FormCard id="contact" title={t("form.sections.contact")}>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <FormField
                  id="contact-email"
                  label={t("form.email")}
                  hint={
                    emailTaken ? (
                      <span className="text-amber-700 dark:text-amber-400">
                        {t("contact.emailTaken", { name: emailTaken.display_name })}{" "}
                        <Link
                          href={toUnsafeI18nHref(`${LIST}?selected=${emailTaken.id}`)}
                          className="font-medium underline"
                        >
                          {t("card.open")}
                        </Link>
                      </span>
                    ) : undefined
                  }
                >
                  <Input
                    id="contact-email"
                    type="email"
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                    onBlur={() => void checkEmail()}
                  />
                </FormField>
              </div>
              <FormField id="contact-phone" label={t("form.phone")}>
                <Input
                  id="contact-phone"
                  type="tel"
                  value={phone}
                  onChange={(event) => setPhone(event.target.value)}
                />
              </FormField>
              <FormField id="contact-mobile" label={t("contact.mobile")}>
                <Input
                  id="contact-mobile"
                  type="tel"
                  value={mobile}
                  onChange={(event) => setMobile(event.target.value)}
                />
              </FormField>
            </div>
          </FormCard>

          {creating ? (
            <FormCard id="parties" title={t("parties")} hint={t("contact.partiesHint")}>
              <div className="grid gap-3">
                {parties.map((row, index) => (
                  <div
                    key={row.key}
                    className="relative grid gap-2 rounded-lg border bg-muted/20 p-3 pr-11 sm:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]"
                  >
                    <FormField id={`party-${row.key}`} label={t("contact.party")}>
                      <PartyPicker
                        id={`party-${row.key}`}
                        orgId={orgId}
                        value={row.party}
                        exclude={chosen.map((item) => item.party!.id)}
                        onChange={(party) => update(index, { party })}
                      />
                    </FormField>
                    <FormField id={`party-${row.key}-role`} label={t("form.personRole")}>
                      <select
                        id={`party-${row.key}-role`}
                        value={row.role}
                        onChange={(event) => update(index, { role: event.target.value })}
                        className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm shadow-sm"
                      >
                        {roles.map((role) => (
                          <option key={role.value} value={role.value}>
                            {role.label}
                          </option>
                        ))}
                      </select>
                    </FormField>
                    <label className="flex items-center gap-2 text-xs text-muted-foreground sm:col-span-2">
                      <input
                        type="checkbox"
                        className="size-3.5 accent-primary"
                        checked={row.primary}
                        onChange={(event) => update(index, { primary: event.target.checked })}
                      />
                      {t("contact.primaryPerson")}
                    </label>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="absolute top-2 right-2"
                      aria-label={t("contact.removeParty")}
                      onClick={() =>
                        setParties((current) => current.filter((_, at) => at !== index))
                      }
                    >
                      <Trash2 className="size-4" />
                    </Button>
                  </div>
                ))}
                <button
                  type="button"
                  className="inline-flex w-fit items-center gap-1.5 text-sm text-primary hover:underline"
                  onClick={() =>
                    setParties((current) => [
                      ...current,
                      {
                        key: ++rowKey.current,
                        party: null,
                        role: "primary",
                        primary: !current.length,
                      },
                    ])
                  }
                >
                  <Plus className="size-4" />
                  {parties.length ? t("contact.linkAnother") : t("contact.linkParty")}
                </button>
              </div>
            </FormCard>
          ) : null}

          <FormCard id="visibility" title={t("contact.whoSees")}>
            <div className="grid gap-4">
              <div className="grid gap-1.5">
                <Segmented
                  label={t("contact.whoSees")}
                  value={visibility}
                  onChange={(value) => setVisibility(value as CrmContactVisibility)}
                  options={VISIBILITIES.map((value) => ({
                    value,
                    label: t(`contact.visibility.${value}`),
                  }))}
                />
                <p className="text-xs text-muted-foreground">
                  {t(`contact.visibilityHint.${visibility}`)}
                  {creating && visibility === defaultVisibility
                    ? ` ${t("contact.fromSettings")}`
                    : ""}
                </p>
              </div>
              {options.members.length ? (
                <FormField
                  id="contact-member"
                  label={t("contact.linkedMember")}
                  hint={t("contact.linkedMemberHint")}
                >
                  <select
                    id="contact-member"
                    value={linkedUser}
                    onChange={(event) => setLinkedUser(event.target.value)}
                    className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm shadow-sm sm:w-72"
                  >
                    <option value="">{t("contact.noMember")}</option>
                    {options.members.map((member) => (
                      <option key={member.user_id} value={member.user_id}>
                        {member.display_name}
                      </option>
                    ))}
                  </select>
                </FormField>
              ) : null}
            </div>
          </FormCard>

          <FormCard id="notes" title={t("form.sections.notes")}>
            <Textarea
              aria-label={t("form.sections.notes")}
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
              rows={4}
            />
          </FormCard>

          <div className="sticky bottom-0 -mx-4 border-t bg-background/95 px-4 py-3 backdrop-blur lg:hidden">
            <Button type="submit" disabled={pending} className="w-full">
              {pending ? <Loader2 className="mr-2 size-4 animate-spin" /> : null}
              {saveLabel}
            </Button>
          </div>
        </div>

        <aside className="hidden min-w-0 xl:block">
          <div className="sticky top-6 grid grid-cols-[minmax(0,1fr)] gap-4">
            <div className="rounded-xl border bg-background p-3 shadow-sm">
              <p className="mb-2 text-xs text-muted-foreground">{t("contact.previewTitle")}</p>
              <div className="flex items-center gap-3">
                <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-primary/10 text-xs font-semibold text-primary">
                  {initials(name || "?")}
                </span>
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{name.trim() || t("form.noName")}</p>
                  <p className="truncate text-xs text-muted-foreground">
                    {[jobTitle.trim(), firstParty].filter(Boolean).join(" · ") || "—"}
                  </p>
                </div>
              </div>
            </div>
            <div className="rounded-xl border bg-background p-3 text-sm shadow-sm">
              <p className="font-medium">{t("form.summary")}</p>
              <dl className="mt-2 grid gap-1.5">
                <Summary
                  label={t("parties")}
                  value={String(creating ? chosen.length : (contact?.parties.length ?? 0))}
                />
                <Summary
                  label={t("form.personRole")}
                  value={chosen[0] ? roleName(chosen[0].role) : "—"}
                />
                <Summary
                  label={t("contact.whoSees")}
                  value={t(`contact.visibility.${visibility}`)}
                />
                <Summary label="vCard" value={t("contact.afterSave")} />
              </dl>
            </div>
          </div>
        </aside>
      </div>
    </form>
  );

  function update(index: number, patch: Partial<PartyRow>) {
    setParties((current) =>
      current.map((row, at) => {
        if (at === index) return { ...row, ...patch };
        // One primary person per form row set is enough: ticking one leaves the rest.
        return row;
      })
    );
  }
}

function Summary({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className="min-w-0 truncate text-right">{value}</dd>
    </div>
  );
}
