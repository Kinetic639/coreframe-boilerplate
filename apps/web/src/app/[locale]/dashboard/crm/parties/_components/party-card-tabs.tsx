"use client";

import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Check, ExternalLink, Pencil, Plus, Search, Star, Trash2 } from "lucide-react";
import { Link } from "@/i18n/navigation";
import { toUnsafeI18nHref } from "@/lib/i18n/unsafe-href";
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
import { FormField } from "@/components/forms/record-form-parts";
import {
  addCrmPartyAddressAction,
  addCrmPartyBankAccountAction,
  createCrmPartyContactAction,
  deleteCrmPartyAddressAction,
  deleteCrmPartyBankAccountAction,
  linkCrmPartyContactAction,
  listCrmContactsForDataViewAction,
  unlinkCrmPartyContactAction,
  updateCrmPartyAddressAction,
  updateCrmPartyContactLinkAction,
} from "@/app/actions/crm";
import type {
  CrmPartyAddress,
  CrmPartyDetail,
  CrmPartyDocument,
} from "@/server/services/crm-parties.service";
import type { CrmContactListRow } from "@/server/services/crm-contacts.service";
import { formatDateTime } from "@/lib/date-time/format";
import { cn } from "@/lib/utils";
import {
  CRM_PERSON_ROLES,
  initials,
  joinPersonName,
  type CrmFormOptions,
} from "../../_components/crm-ui";
import { Panel, roleLabel, type CardMutation } from "./party-card";

const ADDRESS_TYPES = ["registered", "billing", "shipping", "correspondence", "other"] as const;
type AddressType = (typeof ADDRESS_TYPES)[number];

const selectClass =
  "h-9 w-full rounded-md border border-input bg-background px-2.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring";

/** A warehouse document's page (its route key, else its id). */
export function documentHref(doc: Pick<CrmPartyDocument, "id" | "route_key">) {
  return {
    pathname: "/dashboard/warehouse/inventory/movements/[movementId]" as const,
    params: { movementId: doc.route_key ?? doc.id },
  };
}

function useDate() {
  const locale = useLocale();
  return (value: string | null) =>
    value ? formatDateTime(value, locale, { dateStyle: "short" }) : "—";
}

function money(value: number | null, currency: string | null, locale: string) {
  if (value == null) return "—";
  try {
    return new Intl.NumberFormat(locale, {
      style: "currency",
      currency: currency || "PLN",
    }).format(value);
  } catch {
    return `${value} ${currency ?? ""}`;
  }
}

function Table({ head, children }: { head: ReactNode[]; children: ReactNode }) {
  return (
    <div className="overflow-x-auto rounded-lg border">
      <table className="w-full min-w-[560px] text-sm">
        <thead className="bg-muted/60 text-left text-[11px] text-muted-foreground">
          <tr>
            {head.map((cell, index) => (
              <th key={index} className="px-3 py-2 font-medium">
                {cell}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y">{children}</tbody>
      </table>
    </div>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return (
    <p className="rounded-lg border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">
      {children}
    </p>
  );
}

// --- people ------------------------------------------------------------------

export function PartyPeopleTab({
  party,
  options,
  canUpdate,
  mutate,
}: {
  party: CrmPartyDetail;
  options: CrmFormOptions;
  canUpdate: boolean;
  mutate: CardMutation;
}) {
  const t = useTranslations("modules.crm.ui");
  const [dialog, setDialog] = useState<"link" | "new" | null>(null);
  const roles = useMemo(
    () => [
      ...CRM_PERSON_ROLES.map((value) => ({ value, label: t(`personRoles.${value}`) })),
      ...options.contactRoles.map((role) => ({ value: role.key, label: role.label })),
    ],
    [options.contactRoles, t]
  );
  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">{t("card.peopleTitle")}</h3>
        {canUpdate ? (
          <div className="flex gap-1.5">
            <Button size="sm" variant="outline" className="h-8" onClick={() => setDialog("link")}>
              <Search className="mr-1.5 size-3.5" />
              {t("card.linkExisting")}
            </Button>
            <Button size="sm" className="h-8" onClick={() => setDialog("new")}>
              <Plus className="mr-1.5 size-3.5" />
              {t("card.newPerson")}
            </Button>
          </div>
        ) : null}
      </div>
      {party.contacts.length ? (
        <Table
          head={[
            t("card.person"),
            t("form.personRole"),
            t("form.email"),
            t("form.phone"),
            t("card.primary"),
            "",
          ]}
        >
          {party.contacts.map((link) => (
            <tr key={link.id} className="align-middle">
              <td className="px-3 py-2">
                <span className="flex items-center gap-2">
                  <span
                    aria-hidden
                    className="grid size-7 shrink-0 place-items-center rounded-md bg-muted text-[10px] font-medium"
                  >
                    {initials(link.contact_display_name)}
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{link.contact_display_name}</span>
                    <span className="block truncate text-[11px] text-muted-foreground">
                      {link.contact_linked_user_id
                        ? t("card.employee")
                        : (link.contact_job_title ?? t("card.external"))}
                    </span>
                  </span>
                </span>
              </td>
              <td className="px-3 py-2">
                {canUpdate ? (
                  <select
                    aria-label={t("form.personRole")}
                    className={cn(selectClass, "h-8 w-40 text-xs")}
                    value={link.relationship_type}
                    onChange={(event) =>
                      mutate(() =>
                        updateCrmPartyContactLinkAction({
                          party_id: party.id,
                          link_id: link.id,
                          relationship_type: event.target.value as "primary",
                        })
                      )
                    }
                  >
                    {roles.some((role) => role.value === link.relationship_type) ? null : (
                      <option value={link.relationship_type}>{link.relationship_type}</option>
                    )}
                    {roles.map((role) => (
                      <option key={role.value} value={role.value}>
                        {role.label}
                      </option>
                    ))}
                  </select>
                ) : (
                  roleLabel(t, link.relationship_type, options.contactRoles)
                )}
              </td>
              <td className="max-w-48 truncate px-3 py-2 text-muted-foreground">
                {link.contact_email ? (
                  <a href={`mailto:${link.contact_email}`} className="hover:underline">
                    {link.contact_email}
                  </a>
                ) : (
                  "—"
                )}
              </td>
              <td className="px-3 py-2 whitespace-nowrap text-muted-foreground">
                {link.contact_phone ?? link.contact_mobile ?? "—"}
              </td>
              <td className="px-3 py-2">
                {link.is_primary ? (
                  <Star
                    className="size-4 fill-amber-400 text-amber-500"
                    aria-label={t("card.primary")}
                  />
                ) : canUpdate ? (
                  <button
                    type="button"
                    className="text-muted-foreground/50 hover:text-amber-500"
                    aria-label={t("card.makePrimary")}
                    title={t("card.makePrimary")}
                    onClick={() =>
                      mutate(() =>
                        updateCrmPartyContactLinkAction({
                          party_id: party.id,
                          link_id: link.id,
                          is_primary: true,
                        })
                      )
                    }
                  >
                    <Star className="size-4" />
                  </button>
                ) : null}
              </td>
              <td className="px-3 py-2 text-right whitespace-nowrap">
                <Link
                  href={toUnsafeI18nHref(`/dashboard/crm/contacts?selected=${link.contact_id}`)}
                  className="mr-2 text-xs text-primary hover:underline"
                >
                  {t("card.open")}
                </Link>
                {canUpdate ? (
                  <button
                    type="button"
                    className="text-xs text-muted-foreground hover:text-destructive"
                    onClick={() =>
                      mutate(
                        () => unlinkCrmPartyContactAction({ party_id: party.id, link_id: link.id }),
                        t("card.unlinked")
                      )
                    }
                  >
                    {t("card.unlink")}
                  </button>
                ) : null}
              </td>
            </tr>
          ))}
        </Table>
      ) : (
        <Empty>{t("card.noPeople")}</Empty>
      )}
      <p className="text-xs text-muted-foreground">{t("card.peopleHint")}</p>

      {dialog === "link" ? (
        <LinkPersonDialog
          party={party}
          roles={roles}
          onClose={() => setDialog(null)}
          onLink={(contactId, role) => {
            setDialog(null);
            mutate(
              () =>
                linkCrmPartyContactAction({
                  party_id: party.id,
                  contact_id: contactId,
                  relationship_type: role as "primary",
                  is_primary: party.contacts.length === 0,
                }),
              t("card.linked")
            );
          }}
        />
      ) : null}
      {dialog === "new" ? (
        <NewPersonDialog
          roles={roles}
          onClose={() => setDialog(null)}
          onSave={(person) => {
            setDialog(null);
            mutate(
              () =>
                createCrmPartyContactAction({
                  party_id: party.id,
                  contact: {
                    first_name: person.firstName || null,
                    last_name: person.lastName || null,
                    display_name: joinPersonName(person.firstName, person.lastName),
                    email: person.email || null,
                    phone: person.phone || null,
                    job_title: person.jobTitle || null,
                  },
                  relationship_type: person.role as "primary",
                  is_primary: party.contacts.length === 0,
                }),
              t("card.personAdded")
            );
          }}
        />
      ) : null}
    </div>
  );
}

function LinkPersonDialog({
  party,
  roles,
  onClose,
  onLink,
}: {
  party: CrmPartyDetail;
  roles: Array<{ value: string; label: string }>;
  onClose: () => void;
  onLink: (contactId: string, role: string) => void;
}) {
  const t = useTranslations("modules.crm.ui");
  const [query, setQuery] = useState("");
  const [rows, setRows] = useState<CrmContactListRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const [role, setRole] = useState("primary");
  const linked = new Set(party.contacts.map((link) => link.contact_id));

  // Searches as the person types (after a short pause).
  useEffect(() => {
    let live = true;
    const timer = setTimeout(async () => {
      setLoading(true);
      const result = await listCrmContactsForDataViewAction(
        { search: query.trim(), page: 1, pageSize: 12, sort: null, filters: {} },
        party.organization_id
      );
      if (!live) return;
      setLoading(false);
      setRows(result.success ? result.data.rows : []);
    }, 200);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [query, party.organization_id]);

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("card.linkExisting")}</DialogTitle>
          <DialogDescription>{t("card.linkHint", { name: party.display_name })}</DialogDescription>
        </DialogHeader>
        <Input
          autoFocus
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t("card.searchPeople")}
          aria-label={t("card.searchPeople")}
        />
        <ul className="max-h-64 overflow-y-auto rounded-md border" aria-busy={loading}>
          {rows.length ? (
            rows.map((row) => (
              <li key={row.id}>
                <button
                  type="button"
                  disabled={linked.has(row.id)}
                  onClick={() => setPicked(row.id)}
                  className={cn(
                    "flex w-full items-center gap-2.5 px-3 py-2 text-left text-sm hover:bg-muted disabled:opacity-50",
                    picked === row.id && "bg-primary/10"
                  )}
                >
                  <span
                    aria-hidden
                    className="grid size-7 shrink-0 place-items-center rounded-md bg-muted text-[10px] font-medium"
                  >
                    {initials(row.display_name)}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{row.display_name}</span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {[row.job_title, row.email, row.phone ?? row.mobile]
                        .filter(Boolean)
                        .join(" · ") || "—"}
                    </span>
                  </span>
                  {linked.has(row.id) ? (
                    <span className="text-[11px] text-muted-foreground">
                      {t("card.alreadyLinked")}
                    </span>
                  ) : picked === row.id ? (
                    <Check className="size-4 text-primary" />
                  ) : null}
                </button>
              </li>
            ))
          ) : (
            <li className="px-3 py-6 text-center text-sm text-muted-foreground">
              {loading ? t("card.loading") : t("card.noResults")}
            </li>
          )}
        </ul>
        <FormField id="link-role" label={t("form.personRole")}>
          <select
            id="link-role"
            className={selectClass}
            value={role}
            onChange={(event) => setRole(event.target.value)}
          >
            {roles.map((item) => (
              <option key={item.value} value={item.value}>
                {item.label}
              </option>
            ))}
          </select>
        </FormField>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            {t("form.cancel")}
          </Button>
          <Button disabled={!picked} onClick={() => picked && onLink(picked, role)}>
            {t("card.link")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function NewPersonDialog({
  roles,
  onClose,
  onSave,
}: {
  roles: Array<{ value: string; label: string }>;
  onClose: () => void;
  onSave: (person: {
    firstName: string;
    lastName: string;
    role: string;
    email: string;
    phone: string;
    jobTitle: string;
  }) => void;
}) {
  const t = useTranslations("modules.crm.ui");
  const [person, setPerson] = useState({
    firstName: "",
    lastName: "",
    role: "primary",
    email: "",
    phone: "",
    jobTitle: "",
  });
  const [error, setError] = useState<string | undefined>();
  const set = (key: keyof typeof person) => (value: string) =>
    setPerson((current) => ({ ...current, [key]: value }));
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!joinPersonName(person.firstName, person.lastName))
      return setError(t("card.personNameRequired"));
    onSave({ ...person, firstName: person.firstName.trim(), lastName: person.lastName.trim() });
  };
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <form onSubmit={submit} noValidate className="grid gap-4">
          <DialogHeader>
            <DialogTitle>{t("card.newPerson")}</DialogTitle>
          </DialogHeader>
          <div className="grid gap-3 sm:grid-cols-2">
            <FormField id="np-first" label={t("form.firstName")} required error={error}>
              <Input
                id="np-first"
                autoFocus
                autoComplete="off"
                value={person.firstName}
                onChange={(event) => {
                  set("firstName")(event.target.value);
                  setError(undefined);
                }}
              />
            </FormField>
            <FormField id="np-last" label={t("form.lastName")}>
              <Input
                id="np-last"
                autoComplete="off"
                value={person.lastName}
                onChange={(event) => {
                  set("lastName")(event.target.value);
                  setError(undefined);
                }}
              />
            </FormField>
            <FormField id="np-role" label={t("form.personRole")}>
              <select
                id="np-role"
                className={selectClass}
                value={person.role}
                onChange={(event) => set("role")(event.target.value)}
              >
                {roles.map((item) => (
                  <option key={item.value} value={item.value}>
                    {item.label}
                  </option>
                ))}
              </select>
            </FormField>
            <FormField id="np-email" label={t("form.email")}>
              <Input
                id="np-email"
                type="email"
                value={person.email}
                onChange={(event) => set("email")(event.target.value)}
              />
            </FormField>
            <FormField id="np-phone" label={t("form.phone")}>
              <Input
                id="np-phone"
                type="tel"
                value={person.phone}
                onChange={(event) => set("phone")(event.target.value)}
              />
            </FormField>
            <FormField id="np-job" label={t("card.jobTitle")}>
              <Input
                id="np-job"
                value={person.jobTitle}
                onChange={(event) => set("jobTitle")(event.target.value)}
              />
            </FormField>
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              {t("form.cancel")}
            </Button>
            <Button type="submit">{t("card.addPerson")}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// --- addresses -----------------------------------------------------------------

export function PartyAddressesTab({
  party,
  canUpdate,
  mutate,
}: {
  party: CrmPartyDetail;
  canUpdate: boolean;
  mutate: CardMutation;
}) {
  const t = useTranslations("modules.crm.ui");
  const [editing, setEditing] = useState<CrmPartyAddress | "new" | null>(null);
  return (
    <div className="grid gap-3">
      <div className="grid gap-3 sm:grid-cols-2">
        {party.addresses.map((address) => (
          <div key={address.id} className="rounded-lg border p-3.5 text-sm">
            <p className="mb-1.5 flex items-center gap-2 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
              {t(`card.addressTypes.${address.address_type}`)}
              {address.is_default ? (
                <span className="rounded bg-primary/10 px-1.5 py-px text-[10px] text-primary normal-case">
                  {t("card.default")}
                </span>
              ) : null}
            </p>
            <p>
              {[
                address.street,
                [address.building_number, address.unit_number].filter(Boolean).join("/"),
              ]
                .filter(Boolean)
                .join(" ") || "—"}
            </p>
            <p>{[address.postal_code, address.city].filter(Boolean).join(" ")}</p>
            <p className="text-muted-foreground">{address.country}</p>
            {canUpdate ? (
              <div className="mt-2 flex gap-3 text-xs">
                <button
                  type="button"
                  className="inline-flex items-center gap-1 text-primary hover:underline"
                  onClick={() => setEditing(address)}
                >
                  <Pencil className="size-3" />
                  {t("card.edit")}
                </button>
                <button
                  type="button"
                  className="inline-flex items-center gap-1 text-muted-foreground hover:text-destructive"
                  onClick={() =>
                    mutate(
                      () =>
                        deleteCrmPartyAddressAction({ party_id: party.id, address_id: address.id }),
                      t("card.addressDeleted")
                    )
                  }
                >
                  <Trash2 className="size-3" />
                  {t("card.delete")}
                </button>
              </div>
            ) : null}
          </div>
        ))}
        {canUpdate ? (
          <button
            type="button"
            onClick={() => setEditing("new")}
            className="grid min-h-28 place-items-center rounded-lg border border-dashed text-sm text-muted-foreground hover:border-primary hover:text-primary"
          >
            <span className="inline-flex items-center gap-1.5">
              <Plus className="size-4" />
              {t("card.addAddress")}
            </span>
          </button>
        ) : null}
      </div>
      {!party.addresses.length && !canUpdate ? <Empty>{t("card.noAddresses")}</Empty> : null}
      {editing ? (
        <AddressDialog
          address={editing === "new" ? null : editing}
          first={!party.addresses.length}
          country={party.country_code}
          onClose={() => setEditing(null)}
          onSave={(fields) => {
            const current = editing;
            setEditing(null);
            mutate(
              () =>
                current === "new"
                  ? addCrmPartyAddressAction({ party_id: party.id, ...fields })
                  : updateCrmPartyAddressAction({
                      party_id: party.id,
                      address_id: current.id,
                      ...fields,
                    }),
              t("form.saved")
            );
          }}
        />
      ) : null}
    </div>
  );
}

interface AddressFields {
  address_type: AddressType;
  is_default: boolean;
  street: string | null;
  building_number: string | null;
  unit_number: string | null;
  postal_code: string | null;
  city: string | null;
  country: string | null;
}

function AddressDialog({
  address,
  first,
  country,
  onClose,
  onSave,
}: {
  address: CrmPartyAddress | null;
  first: boolean;
  country: string;
  onClose: () => void;
  onSave: (fields: AddressFields) => void;
}) {
  const t = useTranslations("modules.crm.ui");
  const [form, setForm] = useState({
    address_type: (address?.address_type ?? (first ? "registered" : "shipping")) as AddressType,
    is_default: address?.is_default ?? first,
    street: address?.street ?? "",
    building_number: address?.building_number ?? "",
    unit_number: address?.unit_number ?? "",
    postal_code: address?.postal_code ?? "",
    city: address?.city ?? "",
    country: address?.country ?? country,
  });
  const set = (key: keyof typeof form) => (value: string | boolean) =>
    setForm((current) => ({ ...current, [key]: value }));
  const text = (value: string) => value.trim() || null;
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <form
          noValidate
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            onSave({
              address_type: form.address_type,
              is_default: form.is_default,
              street: text(form.street),
              building_number: text(form.building_number),
              unit_number: text(form.unit_number),
              postal_code: text(form.postal_code),
              city: text(form.city),
              country: text(form.country),
            });
          }}
        >
          <DialogHeader>
            <DialogTitle>{address ? t("card.editAddress") : t("card.addAddress")}</DialogTitle>
          </DialogHeader>
          <div className="grid gap-3 sm:grid-cols-6">
            <div className="sm:col-span-3">
              <FormField id="ad-type" label={t("card.addressType")}>
                <select
                  id="ad-type"
                  className={selectClass}
                  value={form.address_type}
                  onChange={(event) => set("address_type")(event.target.value)}
                >
                  {ADDRESS_TYPES.map((type) => (
                    <option key={type} value={type}>
                      {t(`card.addressTypes.${type}`)}
                    </option>
                  ))}
                </select>
              </FormField>
            </div>
            <label className="flex items-end gap-2 pb-2 text-sm sm:col-span-3">
              <input
                type="checkbox"
                className="size-4 accent-primary"
                checked={form.is_default}
                onChange={(event) => set("is_default")(event.target.checked)}
              />
              {t("card.defaultAddress")}
            </label>
            <div className="sm:col-span-4">
              <FormField id="ad-street" label={t("card.streetOnly")}>
                <Input
                  id="ad-street"
                  autoFocus
                  value={form.street}
                  onChange={(event) => set("street")(event.target.value)}
                />
              </FormField>
            </div>
            <div className="sm:col-span-1">
              <FormField id="ad-no" label={t("card.buildingNo")}>
                <Input
                  id="ad-no"
                  value={form.building_number}
                  onChange={(event) => set("building_number")(event.target.value)}
                />
              </FormField>
            </div>
            <div className="sm:col-span-1">
              <FormField id="ad-unit" label={t("card.unitNo")}>
                <Input
                  id="ad-unit"
                  value={form.unit_number}
                  onChange={(event) => set("unit_number")(event.target.value)}
                />
              </FormField>
            </div>
            <div className="sm:col-span-2">
              <FormField id="ad-postal" label={t("form.postalCode")}>
                <Input
                  id="ad-postal"
                  value={form.postal_code}
                  onChange={(event) => set("postal_code")(event.target.value)}
                />
              </FormField>
            </div>
            <div className="sm:col-span-3">
              <FormField id="ad-city" label={t("form.city")}>
                <Input
                  id="ad-city"
                  value={form.city}
                  onChange={(event) => set("city")(event.target.value)}
                />
              </FormField>
            </div>
            <div className="sm:col-span-1">
              <FormField id="ad-country" label={t("form.country")}>
                <Input
                  id="ad-country"
                  value={form.country}
                  maxLength={56}
                  onChange={(event) => set("country")(event.target.value)}
                />
              </FormField>
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              {t("form.cancel")}
            </Button>
            <Button type="submit">{t("form.saveChanges")}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// --- finance -------------------------------------------------------------------

export function PartyFinanceTab({
  party,
  canUpdate,
  mutate,
  vat,
}: {
  party: CrmPartyDetail;
  canUpdate: boolean;
  mutate: CardMutation;
  /** VAT status with the registry refresh, from the card. */
  vat: ReactNode;
}) {
  const t = useTranslations("modules.crm.ui");
  const date = useDate();
  const [adding, setAdding] = useState(false);
  return (
    <div className="grid gap-4">
      <Panel title={t("card.vatStatus")}>
        <div className="text-sm">{vat}</div>
      </Panel>
      <Panel
        title={t("card.bankAccounts")}
        action={
          canUpdate ? (
            <button
              type="button"
              className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
              onClick={() => setAdding(true)}
            >
              <Plus className="size-3" />
              {t("card.addAccount")}
            </button>
          ) : null
        }
      >
        {party.bank_accounts.length ? (
          <Table
            head={[
              t("card.accountNumber"),
              t("card.bank"),
              t("form.currency"),
              t("card.whitelist"),
              "",
            ]}
          >
            {party.bank_accounts.map((account) => (
              <tr key={account.id}>
                <td className="px-3 py-2 font-mono text-xs whitespace-nowrap">
                  {formatAccount(account.account_number)}
                  {account.is_default ? (
                    <span className="ml-2 rounded bg-primary/10 px-1.5 py-px font-sans text-[10px] text-primary">
                      {t("card.default")}
                    </span>
                  ) : null}
                </td>
                <td className="px-3 py-2">{account.bank_name ?? "—"}</td>
                <td className="px-3 py-2">{account.currency ?? "—"}</td>
                <td className="px-3 py-2 text-xs">
                  {account.whitelist_verified_at ? (
                    <span className="text-emerald-700 dark:text-emerald-400">
                      ✓ {t("card.onWhitelist", { date: date(account.whitelist_verified_at) })}
                    </span>
                  ) : (
                    <span className="text-amber-700 dark:text-amber-400">
                      ! {t("card.notOnWhitelist")}
                    </span>
                  )}
                </td>
                <td className="px-3 py-2 text-right">
                  {canUpdate ? (
                    <button
                      type="button"
                      className="text-muted-foreground hover:text-destructive"
                      aria-label={t("card.delete")}
                      onClick={() =>
                        mutate(
                          () =>
                            deleteCrmPartyBankAccountAction({
                              party_id: party.id,
                              bank_account_id: account.id,
                            }),
                          t("card.accountDeleted")
                        )
                      }
                    >
                      <Trash2 className="size-4" />
                    </button>
                  ) : null}
                </td>
              </tr>
            ))}
          </Table>
        ) : (
          <p className="text-sm text-muted-foreground">{t("card.noAccounts")}</p>
        )}
      </Panel>
      <Panel title={t("card.terms")}>
        <dl className="grid grid-cols-[140px_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm">
          <dt className="text-xs text-muted-foreground">{t("form.paymentDays")}</dt>
          <dd>
            {party.default_payment_days != null
              ? t("form.days", { days: party.default_payment_days })
              : "—"}
          </dd>
          <dt className="text-xs text-muted-foreground">{t("form.currency")}</dt>
          <dd>{party.default_currency ?? "—"}</dd>
          <dt className="text-xs text-muted-foreground">{t("card.vatEu")}</dt>
          <dd>{party.vat_id ?? "—"}</dd>
        </dl>
        {canUpdate ? (
          <Link
            href={toUnsafeI18nHref(`/dashboard/crm/parties/${party.id}/edit#section-payment`)}
            className="mt-3 inline-block text-xs text-primary hover:underline"
          >
            {t("card.editTerms")}
          </Link>
        ) : null}
      </Panel>
      {adding ? (
        <BankAccountDialog
          first={!party.bank_accounts.length}
          currency={party.default_currency ?? "PLN"}
          onClose={() => setAdding(false)}
          onSave={(fields) => {
            setAdding(false);
            mutate(
              () => addCrmPartyBankAccountAction({ party_id: party.id, ...fields }),
              t("form.saved")
            );
          }}
        />
      ) : null}
    </div>
  );
}

function formatAccount(value: string) {
  return value.replace(/(.{4})(?=.)/g, "$1 ");
}

function BankAccountDialog({
  first,
  currency,
  onClose,
  onSave,
}: {
  first: boolean;
  currency: string;
  onClose: () => void;
  onSave: (fields: {
    account_number: string;
    bank_name: string | null;
    currency: string | null;
    is_default: boolean;
  }) => void;
}) {
  const t = useTranslations("modules.crm.ui");
  const [number, setNumber] = useState("");
  const [bank, setBank] = useState("");
  const [code, setCode] = useState(currency);
  const [isDefault, setIsDefault] = useState(first);
  const [error, setError] = useState<string | undefined>();
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form
          noValidate
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            const clean = number.replace(/[\s-]/g, "").toUpperCase();
            if (!/^[A-Z0-9]{8,34}$/.test(clean)) return setError(t("card.accountInvalid"));
            onSave({
              account_number: clean,
              bank_name: bank.trim() || null,
              currency: code || null,
              is_default: isDefault,
            });
          }}
        >
          <DialogHeader>
            <DialogTitle>{t("card.addAccount")}</DialogTitle>
          </DialogHeader>
          <FormField id="ba-number" label={t("card.accountNumber")} required error={error}>
            <Input
              id="ba-number"
              autoFocus
              className="font-mono"
              value={number}
              onChange={(event) => {
                setNumber(event.target.value);
                setError(undefined);
              }}
            />
          </FormField>
          <div className="grid grid-cols-[minmax(0,1fr)_110px] gap-3">
            <FormField id="ba-bank" label={t("card.bank")}>
              <Input id="ba-bank" value={bank} onChange={(event) => setBank(event.target.value)} />
            </FormField>
            <FormField id="ba-currency" label={t("form.currency")}>
              <Input
                id="ba-currency"
                maxLength={3}
                value={code}
                onChange={(event) => setCode(event.target.value.toUpperCase())}
              />
            </FormField>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="size-4 accent-primary"
              checked={isDefault}
              onChange={(event) => setIsDefault(event.target.checked)}
            />
            {t("card.defaultAccount")}
          </label>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              {t("form.cancel")}
            </Button>
            <Button type="submit">{t("card.addAccount")}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// --- documents -----------------------------------------------------------------

type DocFilter = "all" | "documents" | "repairs" | "orders";

export function PartyDocumentsTab({ party }: { party: CrmPartyDetail }) {
  const t = useTranslations("modules.crm.ui");
  const date = useDate();
  const locale = useLocale();
  const [filter, setFilter] = useState<DocFilter>("all");
  const rows = [
    ...(filter === "all" || filter === "documents"
      ? party.recent_documents.map((doc) => ({
          key: `d-${doc.id}`,
          number: doc.document_number ?? doc.draft_number ?? "—",
          kind: doc.document_type_code ?? t("card.document"),
          what: doc.total_value != null ? money(doc.total_value, doc.currency, locale) : doc.status,
          date: doc.document_date ?? doc.created_at,
          href: documentHref(doc) as Parameters<typeof Link>[0]["href"],
        }))
      : []),
    ...(filter === "all" || filter === "repairs"
      ? party.recent_repair_orders.map((order) => ({
          key: `r-${order.id}`,
          number: order.order_number ?? order.zl_number ?? "—",
          kind: t("card.repairOrder"),
          what: [order.vehicle_brand, order.vin].filter(Boolean).join(" · ") || order.status,
          date: order.created_at,
          href: {
            pathname: "/dashboard/workshop/[id]" as const,
            params: { id: order.id },
          } as Parameters<typeof Link>[0]["href"],
        }))
      : []),
    ...(filter === "all" || filter === "orders"
      ? party.recent_internal_orders.map((order) => ({
          key: `o-${order.id}`,
          number: order.order_number,
          kind: t("card.internalOrder"),
          what: order.external_number ?? order.status,
          date: order.created_at,
          href: {
            pathname: "/dashboard/warehouse/internal-orders/[id]" as const,
            params: { id: order.id },
          } as Parameters<typeof Link>[0]["href"],
        }))
      : []),
  ].sort((a, b) => b.date.localeCompare(a.date));
  const chips: Array<{ id: DocFilter; label: string; count: number }> = [
    {
      id: "all",
      label: t("card.all"),
      count: party.counts.documents + party.counts.repair_orders + party.counts.internal_orders,
    },
    { id: "documents", label: t("card.warehouseDocs"), count: party.counts.documents },
    { id: "repairs", label: t("card.repairOrders"), count: party.counts.repair_orders },
    { id: "orders", label: t("card.internalOrders"), count: party.counts.internal_orders },
  ];
  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap gap-1.5" role="group" aria-label={t("card.tabs.documents")}>
        {chips
          .filter((chip) => chip.id === "all" || chip.count > 0)
          .map((chip) => (
            <button
              key={chip.id}
              type="button"
              aria-pressed={filter === chip.id}
              onClick={() => setFilter(chip.id)}
              className={cn(
                "rounded-full border px-2.5 py-1 text-xs",
                filter === chip.id
                  ? "border-primary bg-primary/10 text-primary"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              {chip.label} <span className="tabular-nums">{chip.count}</span>
            </button>
          ))}
      </div>
      {rows.length ? (
        <Table head={[t("card.number"), t("card.kind"), t("card.description"), t("card.date")]}>
          {rows.map((row) => (
            <tr key={row.key}>
              <td className="px-3 py-2 font-medium whitespace-nowrap">
                <Link href={row.href} className="inline-flex items-center gap-1 hover:underline">
                  {row.number}
                  <ExternalLink className="size-3 text-muted-foreground" />
                </Link>
              </td>
              <td className="px-3 py-2 text-muted-foreground">{row.kind}</td>
              <td className="max-w-64 truncate px-3 py-2">{row.what}</td>
              <td className="px-3 py-2 whitespace-nowrap text-muted-foreground">
                {date(row.date)}
              </td>
            </tr>
          ))}
        </Table>
      ) : (
        <Empty>{t("card.noDocuments")}</Empty>
      )}
      <p className="text-xs text-muted-foreground">{t("card.recentOnly")}</p>
    </div>
  );
}

// --- supplier's products -------------------------------------------------------

export function PartyProductsTab({ party }: { party: CrmPartyDetail }) {
  const t = useTranslations("modules.crm.ui");
  const locale = useLocale();
  return (
    <div className="grid gap-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">{t("card.productsTitle")}</h3>
      </div>
      {party.supplied_items.length ? (
        <Table
          head={[
            t("card.product"),
            t("card.supplierSku"),
            t("card.purchasePrice"),
            t("card.leadTime"),
            t("card.primarySupplier"),
          ]}
        >
          {party.supplied_items.map((item) => (
            <tr key={item.id}>
              <td className="px-3 py-2">
                <Link
                  href={{
                    pathname: "/dashboard/warehouse/items/[productId]",
                    params: { productId: item.item_id },
                  }}
                  className="font-medium hover:underline"
                >
                  {item.item_name}
                </Link>
              </td>
              <td className="px-3 py-2 font-mono text-xs">{item.supplier_sku ?? "—"}</td>
              <td className="px-3 py-2 whitespace-nowrap">
                {money(item.purchase_price, item.currency_code, locale)}
              </td>
              <td className="px-3 py-2 whitespace-nowrap">
                {item.lead_time_days != null ? t("form.days", { days: item.lead_time_days }) : "—"}
              </td>
              <td className="px-3 py-2">{item.is_primary ? "✓" : "—"}</td>
            </tr>
          ))}
        </Table>
      ) : (
        <Empty>{t("card.noProducts")}</Empty>
      )}
      <p className="text-xs text-muted-foreground">{t("card.productsHint")}</p>
    </div>
  );
}

/** A head office's branches: each a counterparty with its own number. */
export function PartyBranchesTab({ party, canAdd }: { party: CrmPartyDetail; canAdd: boolean }) {
  const t = useTranslations("modules.crm.ui");
  return (
    <Panel
      title={t("card.tabs.branches")}
      action={
        canAdd ? (
          <Link
            href={toUnsafeI18nHref(`/dashboard/crm/parties/new?parent=${party.id}`)}
            className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
          >
            <Plus className="size-3" />
            {t("card.addBranch")}
          </Link>
        ) : null
      }
    >
      {party.branches.length ? (
        <>
          <ul className="divide-y">
            {party.branches.map((branch) => (
              <li key={branch.id} className="flex items-center gap-3 py-2 first:pt-0 last:pb-0">
                <span className="w-14 shrink-0 font-mono text-xs text-muted-foreground">
                  #{branch.counterparty_number}
                </span>
                <span className="min-w-0 flex-1">
                  <Link
                    href={toUnsafeI18nHref(`/dashboard/crm/parties?selected=${branch.id}`)}
                    className="block truncate text-sm font-medium hover:underline"
                  >
                    {branch.display_name}
                  </Link>
                  <span className="block truncate text-xs text-muted-foreground">
                    {[branch.city, branch.phone].filter(Boolean).join(" · ") || "—"}
                  </span>
                </span>
                {branch.status !== "active" ? (
                  <span className="shrink-0 rounded border px-1.5 text-[11px] text-muted-foreground">
                    {t(`card.status.${branch.status}`)}
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
          <Link
            href={toUnsafeI18nHref(`/dashboard/crm/parties?centrala=${party.id}`)}
            className="mt-3 inline-block text-xs text-primary hover:underline"
          >
            {t("card.branchesOnList")}
          </Link>
        </>
      ) : (
        <p className="text-sm text-muted-foreground">{t("card.noBranches")}</p>
      )}
    </Panel>
  );
}
