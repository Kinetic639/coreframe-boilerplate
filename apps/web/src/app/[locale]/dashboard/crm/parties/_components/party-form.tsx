"use client";

import { useMemo, useRef, useState, useTransition, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { ChevronLeft, Check, Loader2, Plus, Trash2 } from "lucide-react";
import { toast } from "react-toastify";
import { Link, useRouter } from "@/i18n/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  FieldError,
  FormCard,
  FormField,
  Segmented,
  SectionNav,
  type SectionStatus,
} from "@/components/forms/record-form-parts";
import {
  createCrmPartyAction,
  findCrmPartyDuplicatesAction,
  lookupCrmRegistryAction,
  restoreCrmPartyAction,
  updateCrmPartyAction,
  getCrmPartyDetailAction,
} from "@/app/actions/crm";
import type { CrmPartyDetail, CrmPartyDuplicate } from "@/server/services/crm-parties.service";
import type { CrmPartyRole } from "@/lib/validations/crm";
import { cn } from "@/lib/utils";
import { taxIdProblem } from "@/lib/crm/tax-id";
import { toUnsafeI18nHref } from "@/lib/i18n/unsafe-href";
import { TagInput } from "../../_components/tag-input";
import { PartyPicker, type PickedParty } from "../../_components/party-picker";
import {
  CRM_PARTY_ROLES,
  CRM_PERSON_ROLES,
  joinPersonName,
  type CrmFormOptions,
} from "../../_components/crm-ui";

type Kind = "organization" | "individual";
type Vat = CrmPartyDetail["vat_status"];
type SectionId =
  | "basic"
  | "structure"
  | "contact"
  | "address"
  | "payment"
  | "people"
  | "manager"
  | "notes";

interface PersonRow {
  key: number;
  firstName: string;
  lastName: string;
  role: string;
  phone: string;
  email: string;
}

interface Registry {
  vat_status: Vat;
  checked_at: string;
  source: "whitelist" | "vies";
  /** The fields the registry filled, with what was there before ("Cofnij"). */
  filled: Record<string, string>;
}

const PAYMENT_PRESETS = ["7", "14", "30"] as const;
const CURRENCIES = ["PLN", "EUR", "USD", "GBP", "CZK", "CHF"];

/**
 * A counterparty's form: new (all sections, people and the bank account
 * included, saved in one transaction) or edit (the party's own fields; its
 * addresses, people and accounts are edited on its card).
 */
export function PartyForm({
  mode,
  party,
  options,
  orgId,
  parentParty,
}: {
  mode: "create" | "edit";
  party?: CrmPartyDetail;
  options: CrmFormOptions;
  orgId: string;
  /** A new branch of this head office: its data fills the form. */
  parentParty?: CrmPartyDetail | null;
}) {
  const t = useTranslations("modules.crm.ui");
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const [pending, startTransition] = useTransition();
  const creating = mode === "create";
  const listHref = "/dashboard/crm/parties";

  const address = party?.addresses.find((item) => item.is_default) ?? party?.addresses[0];
  // A new branch starts with its head office's company data.
  const head = creating ? parentParty : null;
  const [kind, setKind] = useState<Kind>(party?.party_kind ?? "organization");
  const [country, setCountry] = useState(party?.country_code ?? "PL");
  const [taxId, setTaxId] = useState(party?.tax_id ?? head?.tax_id ?? "");
  const [name, setName] = useState(party?.display_name ?? "");
  const [legalName, setLegalName] = useState(party?.legal_name ?? head?.legal_name ?? "");
  const [regon, setRegon] = useState(party?.regon ?? head?.regon ?? "");
  const [krs, setKrs] = useState(party?.krs ?? head?.krs ?? "");
  const [roles, setRoles] = useState<CrmPartyRole[]>(
    party?.roles ??
      (head?.roles.length
        ? head.roles
        : options.defaultRoles.length
          ? options.defaultRoles
          : ["client"])
  );
  const [tags, setTags] = useState<string[]>(party?.tags ?? head?.tags ?? []);
  const [email, setEmail] = useState(party?.email ?? "");
  const [phone, setPhone] = useState(party?.phone ?? "");
  const [website, setWebsite] = useState(party?.website ?? "");
  const [street, setStreet] = useState(
    [address?.street, address?.building_number].filter(Boolean).join(" ")
  );
  const [postalCode, setPostalCode] = useState(address?.postal_code ?? "");
  const [city, setCity] = useState(address?.city ?? "");
  const [paymentDays, setPaymentDays] = useState(() => {
    const days = party ? party.default_payment_days : head?.default_payment_days;
    return days != null ? String(days) : "";
  });
  const [currency, setCurrency] = useState(
    party?.default_currency ?? head?.default_currency ?? "PLN"
  );
  const [iban, setIban] = useState("");
  const [ibanVerified, setIbanVerified] = useState(false);
  const [people, setPeople] = useState<PersonRow[]>([]);
  const [manager, setManager] = useState(
    party?.account_manager_user_id ?? head?.account_manager_user_id ?? ""
  );
  const [notes, setNotes] = useState(party?.notes ?? "");
  const [addAnother, setAddAnother] = useState(false);
  const [registry, setRegistry] = useState<Registry | null>(null);
  const [looking, setLooking] = useState(false);
  const [duplicates, setDuplicates] = useState<CrmPartyDuplicate[]>([]);
  const [errors, setErrors] = useState<Partial<Record<string, string>>>({});
  const [parent, setParent] = useState<PickedParty | null>(() => {
    const head = party?.parent ?? parentParty ?? null;
    return head
      ? {
          id: head.id,
          display_name: head.display_name,
          counterparty_number: head.counterparty_number,
          tax_id: party?.parent ? null : (parentParty?.tax_id ?? null),
        }
      : null;
  });
  const [ownBranch, setOwnBranch] = useState(party?.own_branch_id ?? "");
  const hasBranches = (party?.branches.length ?? 0) > 0;
  const personKey = useRef(0);

  const customPaymentDays = paymentDays !== "" && !PAYMENT_PRESETS.includes(paymentDays as "7");
  const [paymentChoice, setPaymentChoice] = useState<string>(
    paymentDays === "" ? "" : customPaymentDays ? "other" : paymentDays
  );

  const personRoles = useMemo(
    () => [
      ...CRM_PERSON_ROLES.map((value) => ({ value, label: t(`personRoles.${value}`) })),
      ...options.contactRoles.map((role) => ({ value: role.key, label: role.label })),
    ],
    [options.contactRoles, t]
  );

  // --- head office ------------------------------------------------------------
  /** Picks the head office; on a new counterparty its company data fills the empty fields. */
  const chooseParent = (picked: PickedParty | null) => {
    setParent(picked);
    setErrors((current) => ({ ...current, parent: undefined }));
    if (!picked || !creating) return;
    startTransition(async () => {
      const result = await getCrmPartyDetailAction(picked.id, orgId);
      if (!result.success) return;
      const data = result.data;
      setTaxId((value) => value || data.tax_id || "");
      setLegalName((value) => value || data.legal_name || "");
      setRegon((value) => value || data.regon || "");
      setKrs((value) => value || data.krs || "");
      setTags((value) => (value.length ? value : data.tags));
      setRoles((value) => (data.roles.length ? data.roles : value));
      setPaymentDays(
        (value) =>
          value || (data.default_payment_days != null ? String(data.default_payment_days) : "")
      );
      setCurrency((value) => (value && value !== "PLN" ? value : data.default_currency || value));
      setManager((value) => value || data.account_manager_user_id || "");
      setDuplicates((current) => current.filter((item) => item.id !== picked.id));
    });
  };

  // --- registry and duplicates ---------------------------------------------
  const checkDuplicates = async (next: { taxId?: string; name?: string }) => {
    const tax = (next.taxId ?? taxId).trim();
    const label = (next.name ?? name).trim();
    if (!tax && label.length < 3) return setDuplicates([]);
    const result = await findCrmPartyDuplicatesAction({
      tax_id: tax || null,
      name: label || null,
      exclude_id: party?.id ?? null,
    });
    setDuplicates(
      result.success
        ? result.data.filter((item) => item.reason === "tax_id" || item.similarity >= 0.6)
        : []
    );
  };

  const lookup = async () => {
    const value = (
      country !== "PL" && !/^[A-Z]{2}/i.test(taxId) ? `${country}${taxId}` : taxId
    ).trim();
    if (!value) {
      setErrors((current) => ({ ...current, taxId: t("form.taxIdFirst") }));
      return;
    }
    setLooking(true);
    const result = await lookupCrmRegistryAction({ tax_id: value });
    setLooking(false);
    if (!result.success) {
      setErrors((current) => ({ ...current, taxId: "error" in result ? result.error : "" }));
      return;
    }
    const data = result.data;
    if (!data.found) {
      setErrors((current) => ({ ...current, taxId: t("form.notInRegistry") }));
      return;
    }
    setErrors((current) => ({ ...current, taxId: undefined }));
    // Only empty fields are filled: what the person typed stays.
    const filled: Record<string, string> = {};
    const fill = (key: string, current: string, value: string | null, set: (v: string) => void) => {
      if (value && !current.trim()) {
        filled[key] = current;
        set(value);
      }
    };
    fill("legalName", legalName, data.name, setLegalName);
    fill("name", name, data.name ? shortName(data.name) : null, setName);
    fill("regon", regon, data.regon, setRegon);
    fill("krs", krs, data.krs, setKrs);
    if (data.address) {
      const line = [
        data.address.street,
        data.address.building_number &&
          `${data.address.building_number}${data.address.unit_number ? `/${data.address.unit_number}` : ""}`,
      ]
        .filter(Boolean)
        .join(" ");
      fill("street", street, line || null, setStreet);
      fill("postalCode", postalCode, data.address.postal_code, setPostalCode);
      fill("city", city, data.address.city, setCity);
    }
    if (creating && data.bank_accounts[0] && !iban.trim()) {
      filled.iban = iban;
      setIban(formatIban(data.bank_accounts[0]));
      setIbanVerified(true);
    }
    setRegistry({
      vat_status: data.vat_status,
      checked_at: data.checked_at,
      source: data.source,
      filled,
    });
    void checkDuplicates({ taxId: value, name: data.name ?? undefined });
  };

  const undoRegistry = () => {
    if (!registry) return;
    const back = registry.filled;
    if ("legalName" in back) setLegalName(back.legalName);
    if ("name" in back) setName(back.name);
    if ("regon" in back) setRegon(back.regon);
    if ("krs" in back) setKrs(back.krs);
    if ("street" in back) setStreet(back.street);
    if ("postalCode" in back) setPostalCode(back.postalCode);
    if ("city" in back) setCity(back.city);
    if ("iban" in back) {
      setIban(back.iban);
      setIbanVerified(false);
    }
    setRegistry(null);
  };

  const isFilled = (key: string) => Boolean(registry && key in registry.filled);
  const filledClass = (key: string) =>
    isFilled(key) ? "border-emerald-500/50 bg-emerald-50 dark:bg-emerald-950/30" : undefined;

  // --- sections -------------------------------------------------------------
  const status = (id: SectionId, done: boolean): SectionStatus =>
    Object.keys(errors).some((key) => errors[key] && SECTION_OF[key] === id)
      ? "error"
      : done
        ? "done"
        : "empty";
  const sections: Array<{
    id: SectionId;
    label: string;
    status: SectionStatus;
    optional?: boolean;
  }> = [
    { id: "basic", label: t("form.sections.basic"), status: status("basic", Boolean(name.trim())) },
    {
      id: "structure",
      label: t("form.sections.structure"),
      status: status("structure", Boolean(parent || ownBranch)),
      optional: true,
    },
    {
      id: "contact",
      label: t("form.sections.contact"),
      status: status("contact", Boolean(email || phone)),
    },
    {
      id: "address",
      label: t("form.sections.address"),
      status: status("address", Boolean(city || street)),
    },
    {
      id: "payment",
      label: t("form.sections.payment"),
      status: status("payment", Boolean(paymentDays || iban)),
      optional: true,
    },
    ...(creating
      ? [
          {
            id: "people" as const,
            label: t("form.sections.people"),
            status: status("people", people.length > 0),
            optional: true,
          },
        ]
      : []),
    {
      id: "manager",
      label: t("form.sections.manager"),
      status: status("manager", Boolean(manager)),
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

  // --- save -----------------------------------------------------------------
  const validate = () => {
    const next: Record<string, string> = {};
    if (!name.trim()) next.name = t("form.nameRequired");
    if (taxId.trim() && taxIdProblem(taxId)) next.taxId = t("form.taxIdInvalid");
    if (!roles.length) next.roles = t("form.roleRequired");
    if (paymentDays && !(Number(paymentDays) >= 0 && Number(paymentDays) <= 365))
      next.paymentDays = t("form.paymentDaysRange");
    setErrors(next);
    const first = Object.keys(next)[0];
    if (first) goTo(SECTION_OF[first] ?? "basic");
    return !first;
  };

  const reset = () => {
    setTaxId("");
    setName("");
    setLegalName("");
    setRegon("");
    setKrs("");
    setTags([]);
    setEmail("");
    setPhone("");
    setWebsite("");
    setStreet("");
    setPostalCode("");
    setCity("");
    setIban("");
    setIbanVerified(false);
    setPeople([]);
    setNotes("");
    setRegistry(null);
    setDuplicates([]);
    setOwnBranch("");
    window.scrollTo({ top: 0 });
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!validate()) return;
    const { streetName, building } = splitStreet(street);
    const common = {
      party_kind: kind,
      display_name: name.trim(),
      legal_name: legalName.trim() || null,
      tax_id: taxId.trim() || null,
      regon: regon.trim() || null,
      krs: krs.trim() || null,
      email: email.trim() || null,
      phone: phone.trim() || null,
      website: website.trim() || null,
      notes: notes.trim() || null,
      account_manager_user_id: manager || null,
      country_code: country,
      default_payment_days: paymentDays ? Number(paymentDays) : null,
      default_currency: currency || null,
      tags,
      roles,
      parent_party_id: hasBranches ? null : (parent?.id ?? null),
      own_branch_id: ownBranch || null,
      ...(registry
        ? { vat_status: registry.vat_status, vat_status_checked_at: registry.checked_at }
        : {}),
    };
    startTransition(async () => {
      if (!creating && party) {
        const result = await updateCrmPartyAction({ id: party.id, ...common });
        if (!result.success) {
          toast.error("error" in result ? result.error : "");
          return;
        }
        toast.success(t("form.saved"));
        router.push(toUnsafeI18nHref(`${listHref}?selected=${party.id}`));
        router.refresh();
        return;
      }
      const hasAddress = Boolean(streetName || postalCode.trim() || city.trim());
      const result = await createCrmPartyAction({
        ...common,
        status: "active",
        addresses: hasAddress
          ? [
              {
                address_type: "registered",
                is_default: true,
                country,
                street: streetName,
                building_number: building,
                postal_code: postalCode.trim() || null,
                city: city.trim() || null,
              },
            ]
          : [],
        bank_accounts: iban.trim()
          ? [
              {
                account_number: iban,
                currency: currency || null,
                is_default: true,
                whitelist_verified_at: ibanVerified ? (registry?.checked_at ?? null) : null,
              },
            ]
          : [],
        contacts: people
          .filter((person) => joinPersonName(person.firstName, person.lastName))
          .map((person, index) => ({
            contact: {
              first_name: person.firstName.trim() || null,
              last_name: person.lastName.trim() || null,
              display_name: joinPersonName(person.firstName, person.lastName),
              phone: person.phone.trim() || null,
              email: person.email.trim() || null,
            },
            relationship_type: person.role as "primary",
            is_primary: index === 0,
          })),
      });
      if (!result.success) {
        toast.error("error" in result ? result.error : "");
        return;
      }
      toast.success(t("form.created", { name: result.data.display_name }));
      if (addAnother) {
        reset();
        return;
      }
      router.push(toUnsafeI18nHref(`${listHref}?selected=${result.data.id}`));
      router.refresh();
    });
  };

  const restore = (id: string) =>
    startTransition(async () => {
      const result = await restoreCrmPartyAction(id);
      if (!result.success) {
        toast.error("error" in result ? result.error : "");
        return;
      }
      toast.success(t("form.restored"));
      router.push(toUnsafeI18nHref(`${listHref}?selected=${id}`));
    });

  const done = name.trim() ? 1 : 0;
  const saveBox = (
    <div className="grid gap-2">
      <p className="text-xs text-muted-foreground">{t("form.requiredCount", { done, total: 1 })}</p>
      <Button type="submit" disabled={pending} className="w-full">
        {pending ? <Loader2 className="mr-2 size-4 animate-spin" /> : null}
        {creating ? t("form.saveParty") : t("form.saveChanges")}
      </Button>
      {creating ? (
        <label className="flex items-center gap-2 text-xs text-muted-foreground">
          <input
            type="checkbox"
            checked={addAnother}
            onChange={(event) => setAddAnother(event.target.checked)}
            className="size-3.5 accent-primary"
          />
          {t("form.addAnother")}
        </label>
      ) : null}
      <Button asChild type="button" variant="ghost" size="sm" className="w-full">
        <Link href={toUnsafeI18nHref(party ? `${listHref}?selected=${party.id}` : listHref)}>
          {t("form.cancel")}
        </Link>
      </Button>
      <p className="text-[11px] text-muted-foreground">
        <kbd className="rounded border px-1">Ctrl</kbd> +{" "}
        <kbd className="rounded border px-1">Enter</kbd> {t("form.shortcut")}
      </p>
    </div>
  );

  const managerName = options.members.find((member) => member.user_id === manager)?.display_name;
  const initials = initialsOf(name || t("form.noName"));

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
          href={toUnsafeI18nHref(listHref)}
          className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground"
        >
          <ChevronLeft className="size-4" aria-hidden />
          {t("parties")}
        </Link>
        <span className="text-muted-foreground" aria-hidden>
          /
        </span>
        <span className="truncate font-medium">
          {creating ? t("form.newParty") : party?.display_name}
        </span>
      </nav>

      <div className="mx-auto grid w-full max-w-[1280px] flex-1 gap-6 px-4 py-6 sm:px-6 lg:grid-cols-[200px_minmax(0,1fr)] xl:grid-cols-[200px_minmax(0,1fr)_280px]">
        <aside className="hidden lg:block">
          <div className="sticky top-6 grid grid-cols-[minmax(0,1fr)] gap-4">
            <SectionNav
              title={creating ? t("form.newParty") : t("form.editParty")}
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
              {creating ? t("form.newParty") : t("form.editParty")}
            </h1>
            <p className="text-sm text-muted-foreground">
              {creating ? t("form.introCreate") : t("form.introEdit")}
            </p>
          </header>

          <FormCard id="basic" title={t("form.sections.basic")}>
            <div className="grid gap-1.5">
              <span className="text-sm font-medium">{t("form.kind")}</span>
              <Segmented
                label={t("form.kind")}
                value={kind}
                onChange={(value) => setKind(value as Kind)}
                options={[
                  { value: "organization", label: t("form.kindOrganization") },
                  { value: "individual", label: t("form.kindIndividual") },
                ]}
              />
            </div>
            <div className="grid items-start gap-3 sm:grid-cols-[110px_minmax(0,1fr)_auto]">
              <FormField id="party-country" label={t("form.country")}>
                <Input
                  id="party-country"
                  value={country}
                  maxLength={2}
                  onChange={(event) => setCountry(event.target.value.toUpperCase().slice(0, 2))}
                  className="uppercase"
                />
              </FormField>
              <FormField
                id="party-tax-id"
                label={kind === "individual" ? t("form.taxIdOptional") : t("form.taxId")}
                error={errors.taxId}
              >
                <Input
                  id="party-tax-id"
                  value={taxId}
                  inputMode="text"
                  autoComplete="off"
                  onChange={(event) => {
                    setTaxId(event.target.value);
                    setErrors((current) => ({ ...current, taxId: undefined }));
                  }}
                  onBlur={() => void checkDuplicates({})}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && !event.ctrlKey && !event.metaKey) {
                      event.preventDefault();
                      void lookup();
                    }
                  }}
                />
              </FormField>
              <Button
                type="button"
                variant="outline"
                className="sm:mt-[26px]"
                disabled={looking}
                onClick={() => void lookup()}
              >
                {looking ? <Loader2 className="mr-2 size-4 animate-spin" /> : null}
                {t("form.fetchRegistry")}
              </Button>
            </div>
            {registry ? (
              <p className="-mt-1 flex flex-wrap items-center gap-x-2 text-xs text-emerald-700 dark:text-emerald-400">
                <Check className="size-3.5" aria-hidden />
                {t(`vat.${registry.vat_status ?? "unknown"}`)}
                {Object.keys(registry.filled).length
                  ? ` · ${t("form.filledFromRegistry", { source: t(`registry.${registry.source}`) })}`
                  : ""}
                {Object.keys(registry.filled).length ? (
                  <button
                    type="button"
                    onClick={undoRegistry}
                    className="underline underline-offset-2"
                  >
                    {t("form.undo")}
                  </button>
                ) : null}
              </p>
            ) : null}
            {duplicates.length ? (
              <div className="grid gap-1 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm dark:border-amber-700 dark:bg-amber-950/30">
                {duplicates.slice(0, 3).map((item) => (
                  <p key={item.id} className="flex flex-wrap items-center gap-x-2">
                    <span>
                      {item.reason === "tax_id"
                        ? t("form.duplicateTaxId")
                        : t("form.duplicateName")}{" "}
                      <Link
                        href={toUnsafeI18nHref(`${listHref}?selected=${item.id}`)}
                        className="font-medium underline underline-offset-2"
                      >
                        {item.display_name}
                      </Link>
                      {item.status === "archived" ? ` (${t("form.inArchive")})` : ""}
                    </span>
                    {item.reason === "tax_id" &&
                    item.status !== "archived" &&
                    creating &&
                    parent?.id !== item.id ? (
                      <button
                        type="button"
                        className="text-primary underline underline-offset-2"
                        onClick={() =>
                          chooseParent({
                            id: item.id,
                            display_name: item.display_name,
                            counterparty_number: item.counterparty_number,
                            tax_id: item.tax_id,
                          })
                        }
                      >
                        {t("form.addAsBranch", { name: item.display_name })}
                      </button>
                    ) : null}
                    {item.status === "archived" && creating ? (
                      <button
                        type="button"
                        className="text-primary underline underline-offset-2"
                        onClick={() => restore(item.id)}
                      >
                        {t("form.restoreInstead")}
                      </button>
                    ) : null}
                  </p>
                ))}
              </div>
            ) : null}
            <FormField
              id="party-name"
              label={t("form.name")}
              required
              error={errors.name}
              hint={t("form.nameHint")}
            >
              <Input
                id="party-name"
                value={name}
                aria-invalid={Boolean(errors.name)}
                onChange={(event) => {
                  setName(event.target.value);
                  setErrors((current) => ({ ...current, name: undefined }));
                }}
                onBlur={() => void checkDuplicates({})}
                className={filledClass("name")}
              />
            </FormField>
            {kind === "organization" ? (
              <div className="grid gap-3 sm:grid-cols-3">
                <FormField id="party-legal" label={t("form.legalName")}>
                  <Input
                    id="party-legal"
                    value={legalName}
                    onChange={(event) => setLegalName(event.target.value)}
                    className={filledClass("legalName")}
                  />
                </FormField>
                <FormField id="party-regon" label="REGON">
                  <Input
                    id="party-regon"
                    value={regon}
                    onChange={(event) => setRegon(event.target.value)}
                    className={filledClass("regon")}
                  />
                </FormField>
                <FormField id="party-krs" label="KRS">
                  <Input
                    id="party-krs"
                    value={krs}
                    onChange={(event) => setKrs(event.target.value)}
                    className={filledClass("krs")}
                  />
                </FormField>
              </div>
            ) : null}
            <div className="grid gap-1.5">
              <span className="text-sm font-medium">{t("form.roles")}</span>
              <div
                role="group"
                aria-label={t("form.roles")}
                className="inline-flex max-w-full flex-wrap gap-0.5 justify-self-start rounded-lg bg-muted p-1"
              >
                {CRM_PARTY_ROLES.map((role) => {
                  const on = roles.includes(role);
                  return (
                    <button
                      key={role}
                      type="button"
                      aria-pressed={on}
                      onClick={() =>
                        setRoles((current) =>
                          on ? current.filter((item) => item !== role) : [...current, role]
                        )
                      }
                      className={cn(
                        "rounded-md px-3 py-1.5 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none",
                        on
                          ? "bg-background font-medium text-foreground shadow-sm"
                          : "text-muted-foreground hover:text-foreground"
                      )}
                    >
                      {t(`partyRoles.${role}`)}
                    </button>
                  );
                })}
              </div>
              {errors.roles ? (
                <FieldError>{errors.roles}</FieldError>
              ) : (
                <p className="text-xs text-muted-foreground">{t("form.rolesHint")}</p>
              )}
            </div>
            <FormField id="party-tags" label={t("form.tags")}>
              <TagInput
                id="party-tags"
                value={tags}
                onChange={setTags}
                suggestions={options.tags}
                placeholder={t("form.tagsPlaceholder")}
                removeLabel={(tag) => t("form.removeTag", { tag })}
              />
            </FormField>
          </FormCard>

          <FormCard
            id="structure"
            title={t("form.sections.structure")}
            hint={t("form.structureHint")}
          >
            {hasBranches ? (
              <p className="text-sm text-muted-foreground">
                {t("form.hasBranches", { count: party?.branches.length ?? 0 })}
              </p>
            ) : (
              <FormField id="party-parent" label={t("form.parent")} hint={t("form.parentHint")}>
                <PartyPicker
                  id="party-parent"
                  orgId={orgId}
                  value={parent}
                  onChange={chooseParent}
                  exclude={party ? [party.id] : []}
                  headsOnly
                />
              </FormField>
            )}
            {options.branches?.length ? (
              <FormField
                id="party-own-branch"
                label={t("form.ownBranch")}
                hint={t("form.ownBranchHint")}
              >
                <select
                  id="party-own-branch"
                  value={ownBranch}
                  onChange={(event) => setOwnBranch(event.target.value)}
                  className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm shadow-sm"
                >
                  <option value="">{t("form.noOwnBranch")}</option>
                  {options.branches.map((branch) => (
                    <option key={branch.id} value={branch.id}>
                      {branch.name}
                    </option>
                  ))}
                </select>
              </FormField>
            ) : null}
          </FormCard>

          <FormCard id="contact" title={t("form.sections.contact")}>
            <div className="grid gap-3 sm:grid-cols-2">
              <FormField id="party-email" label={t("form.email")}>
                <Input
                  id="party-email"
                  type="email"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                />
              </FormField>
              <FormField id="party-phone" label={t("form.phone")}>
                <Input
                  id="party-phone"
                  type="tel"
                  value={phone}
                  onChange={(event) => setPhone(event.target.value)}
                />
              </FormField>
            </div>
            <FormField id="party-www" label={t("form.website")}>
              <Input
                id="party-www"
                value={website}
                onChange={(event) => setWebsite(event.target.value)}
              />
            </FormField>
          </FormCard>

          <FormCard
            id="address"
            title={t("form.sections.address")}
            hint={creating ? undefined : t("form.addressOnCard")}
          >
            {creating ? (
              <>
                <FormField id="party-street" label={t("form.street")}>
                  <Input
                    id="party-street"
                    value={street}
                    onChange={(event) => setStreet(event.target.value)}
                    className={filledClass("street")}
                  />
                </FormField>
                <div className="grid gap-3 sm:grid-cols-[140px_minmax(0,1fr)]">
                  <FormField id="party-postal" label={t("form.postalCode")}>
                    <Input
                      id="party-postal"
                      value={postalCode}
                      onChange={(event) => setPostalCode(event.target.value)}
                      className={filledClass("postalCode")}
                    />
                  </FormField>
                  <FormField id="party-city" label={t("form.city")}>
                    <Input
                      id="party-city"
                      value={city}
                      onChange={(event) => setCity(event.target.value)}
                      className={filledClass("city")}
                    />
                  </FormField>
                </div>
                <p className="text-xs text-muted-foreground">{t("form.moreAddressesLater")}</p>
              </>
            ) : (
              <p className="text-sm text-muted-foreground">
                {address
                  ? [address.street, address.building_number, address.postal_code, address.city]
                      .filter(Boolean)
                      .join(" ")
                  : t("form.noAddress")}{" "}
                <Link
                  href={toUnsafeI18nHref(`${listHref}?selected=${party?.id}&karta=adresy`)}
                  className="text-primary underline underline-offset-2"
                >
                  {t("form.editAddresses")}
                </Link>
              </p>
            )}
          </FormCard>

          <FormCard id="payment" title={t("form.sections.payment")}>
            <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_160px]">
              <div className="grid gap-1.5">
                <span className="text-sm font-medium">{t("form.paymentDays")}</span>
                <div className="flex flex-wrap items-center gap-2">
                  <Segmented
                    label={t("form.paymentDays")}
                    value={paymentChoice}
                    onChange={(value) => {
                      setPaymentChoice(value);
                      if (value !== "other") setPaymentDays(value);
                    }}
                    options={[
                      { value: "", label: t("form.paymentNone") },
                      ...PAYMENT_PRESETS.map((days) => ({
                        value: days,
                        label: t("form.days", { days }),
                      })),
                      { value: "other", label: t("form.paymentOther") },
                    ]}
                  />
                  {paymentChoice === "other" ? (
                    <Input
                      aria-label={t("form.paymentDays")}
                      type="number"
                      min={0}
                      max={365}
                      value={paymentDays}
                      onChange={(event) => setPaymentDays(event.target.value)}
                      className="w-24"
                    />
                  ) : null}
                </div>
                {errors.paymentDays ? <FieldError>{errors.paymentDays}</FieldError> : null}
              </div>
              <FormField id="party-currency" label={t("form.currency")}>
                <select
                  id="party-currency"
                  value={currency}
                  onChange={(event) => setCurrency(event.target.value)}
                  className="h-9 rounded-md border border-input bg-background px-3 text-sm shadow-sm"
                >
                  {CURRENCIES.map((code) => (
                    <option key={code} value={code}>
                      {code}
                    </option>
                  ))}
                </select>
              </FormField>
            </div>
            {creating ? (
              <FormField
                id="party-iban"
                label={t("form.bankAccount")}
                hint={ibanVerified ? t("form.onWhitelist") : t("form.bankAccountHint")}
              >
                <Input
                  id="party-iban"
                  value={iban}
                  onChange={(event) => {
                    setIban(event.target.value);
                    setIbanVerified(false);
                  }}
                  className={cn("font-mono", filledClass("iban"))}
                />
              </FormField>
            ) : (
              <p className="text-sm text-muted-foreground">
                {t("form.bankAccountsOnCard", { count: party?.bank_accounts.length ?? 0 })}{" "}
                <Link
                  href={toUnsafeI18nHref(`${listHref}?selected=${party?.id}&karta=finanse`)}
                  className="text-primary underline underline-offset-2"
                >
                  {t("form.editBankAccounts")}
                </Link>
              </p>
            )}
          </FormCard>

          {creating ? (
            <FormCard id="people" title={t("form.sections.people")}>
              {people.map((person, index) => (
                <div
                  key={person.key}
                  className="relative grid gap-2 rounded-lg border bg-muted/20 p-3 pr-11 sm:grid-cols-2"
                >
                  <FormField id={`person-${person.key}-first`} label={t("form.firstName")}>
                    <Input
                      id={`person-${person.key}-first`}
                      autoComplete="off"
                      value={person.firstName}
                      onChange={(event) => updatePerson(index, { firstName: event.target.value })}
                    />
                  </FormField>
                  <FormField id={`person-${person.key}-last`} label={t("form.lastName")}>
                    <Input
                      id={`person-${person.key}-last`}
                      autoComplete="off"
                      value={person.lastName}
                      onChange={(event) => updatePerson(index, { lastName: event.target.value })}
                    />
                  </FormField>
                  <FormField id={`person-${person.key}-role`} label={t("form.personRole")}>
                    <select
                      id={`person-${person.key}-role`}
                      value={person.role}
                      onChange={(event) => updatePerson(index, { role: event.target.value })}
                      className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm shadow-sm"
                    >
                      {personRoles.map((role) => (
                        <option key={role.value} value={role.value}>
                          {role.label}
                        </option>
                      ))}
                    </select>
                  </FormField>
                  <FormField id={`person-${person.key}-phone`} label={t("form.phone")}>
                    <Input
                      id={`person-${person.key}-phone`}
                      type="tel"
                      value={person.phone}
                      onChange={(event) => updatePerson(index, { phone: event.target.value })}
                    />
                  </FormField>
                  <FormField id={`person-${person.key}-email`} label={t("form.email")}>
                    <Input
                      id={`person-${person.key}-email`}
                      type="email"
                      value={person.email}
                      onChange={(event) => updatePerson(index, { email: event.target.value })}
                    />
                  </FormField>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="absolute top-2 right-2"
                    aria-label={t("form.removePerson")}
                    onClick={() => setPeople((current) => current.filter((_, at) => at !== index))}
                  >
                    <Trash2 className="size-4" />
                  </Button>
                </div>
              ))}
              <button
                type="button"
                onClick={() =>
                  setPeople((current) => [
                    ...current,
                    {
                      key: ++personKey.current,
                      firstName: "",
                      lastName: "",
                      role: "primary",
                      phone: "",
                      email: "",
                    },
                  ])
                }
                className="inline-flex items-center gap-1 justify-self-start text-sm text-primary hover:underline"
              >
                <Plus className="size-4" aria-hidden />
                {people.length ? t("form.addAnotherPerson") : t("form.addPerson")}
              </button>
              {people.length ? (
                <p className="text-xs text-muted-foreground">{t("form.firstIsPrimary")}</p>
              ) : null}
            </FormCard>
          ) : null}

          <FormCard id="manager" title={t("form.sections.manager")}>
            <FormField id="party-manager" label={t("form.manager")} hint={t("form.managerHint")}>
              <select
                id="party-manager"
                value={manager}
                onChange={(event) => setManager(event.target.value)}
                className="h-9 rounded-md border border-input bg-background px-3 text-sm shadow-sm"
              >
                <option value="">{t("form.noManager")}</option>
                {options.members.map((member) => (
                  <option key={member.user_id} value={member.user_id}>
                    {member.display_name}
                  </option>
                ))}
              </select>
            </FormField>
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
              {creating ? t("form.saveParty") : t("form.saveChanges")}
            </Button>
          </div>
        </div>

        <aside className="hidden min-w-0 xl:block">
          <div className="sticky top-6 grid grid-cols-[minmax(0,1fr)] gap-4">
            <div className="rounded-xl border bg-background p-3 shadow-sm">
              <p className="mb-2 text-xs text-muted-foreground">{t("form.previewTitle")}</p>
              <div className="flex items-center gap-3">
                <span className="grid size-10 shrink-0 place-items-center rounded-md bg-muted text-xs font-semibold text-muted-foreground">
                  {initials}
                </span>
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{name.trim() || t("form.noName")}</p>
                  <p className="truncate text-xs text-muted-foreground">
                    {legalName.trim() || city.trim() || "—"}
                  </p>
                </div>
              </div>
            </div>
            <div className="rounded-xl border bg-background p-3 text-sm shadow-sm">
              <p className="font-medium">{t("form.summary")}</p>
              <dl className="mt-2 grid gap-1.5">
                <Summary
                  label={t("form.roles")}
                  value={roles.map((role) => t(`partyRoles.${role}`)).join(", ") || "—"}
                />
                <Summary label={t("form.taxId")} value={taxId.trim() || "—"} />
                {parent ? <Summary label={t("form.parent")} value={parent.display_name} /> : null}
                <Summary
                  label={t("form.vatStatus")}
                  value={
                    registry
                      ? t(`vatShort.${registry.vat_status ?? "unknown"}`)
                      : party?.vat_status
                        ? t(`vatShort.${party.vat_status}`)
                        : "—"
                  }
                />
                <Summary
                  label={t("form.paymentDays")}
                  value={paymentDays ? t("form.days", { days: paymentDays }) : "—"}
                />
                <Summary label={t("form.manager")} value={managerName ?? "—"} />
                {creating ? (
                  <Summary
                    label={t("form.sections.people")}
                    value={String(
                      people.filter((person) => joinPersonName(person.firstName, person.lastName))
                        .length
                    )}
                  />
                ) : null}
              </dl>
            </div>
          </div>
        </aside>
      </div>
    </form>
  );

  function updatePerson(index: number, patch: Partial<PersonRow>) {
    setPeople((current) =>
      current.map((person, at) => (at === index ? { ...person, ...patch } : person))
    );
  }
}

/** Which section each field's error sends the person to. */
const SECTION_OF: Record<string, SectionId> = {
  name: "basic",
  taxId: "basic",
  roles: "basic",
  paymentDays: "payment",
};

function Summary({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className="min-w-0 truncate text-right">{value}</dd>
    </div>
  );
}

function initialsOf(name: string) {
  return name
    .split(/\s+/)
    .filter((word) => /\p{L}/u.test(word[0] ?? ""))
    .slice(0, 2)
    .map((word) => word[0]!.toUpperCase())
    .join("");
}

/** "AUTOPART HURT SPÓŁKA Z OGRANICZONĄ…" → "Autopart Hurt": the name without the legal form. */
export function shortName(legal: string) {
  const cut = legal
    .replace(/\s+(SPÓŁKA|SP\.|S\.A\.|SPOLKA|SPÓŁDZIELNIA|SP\. Z O\.O\.|SP Z O ?O).*$/i, "")
    .trim();
  const base = cut || legal;
  return base === base.toUpperCase()
    ? base
        .toLowerCase()
        .replace(/(^|[\s-])(\p{L})/gu, (_, sep: string, ch: string) => sep + ch.toUpperCase())
    : base;
}

/** "ul. Składowa 12/3" → street "ul. Składowa", building "12/3". */
export function splitStreet(line: string): { streetName: string | null; building: string | null } {
  const trimmed = line.trim();
  if (!trimmed) return { streetName: null, building: null };
  const match = trimmed.match(/^(.*?)[\s,]+(\d+[A-Za-z]?(?:\s*\/\s*\d+[A-Za-z]?)?)$/);
  return match
    ? { streetName: match[1].trim(), building: match[2].replace(/\s+/g, "") }
    : { streetName: trimmed, building: null };
}

function formatIban(raw: string) {
  const value = raw.replace(/\s+/g, "").toUpperCase();
  const withCountry = /^\d{26}$/.test(value) ? `PL${value}` : value;
  return withCountry.replace(/(.{4})/g, "$1 ").trim();
}
