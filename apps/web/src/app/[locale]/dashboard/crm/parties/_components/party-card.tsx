"use client";

import { useState, useTransition, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import {
  Archive,
  ArchiveRestore,
  Check,
  Loader2,
  GitBranch,
  Pencil,
  Plus,
  RefreshCw,
  Merge,
  X,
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
import {
  archiveCrmPartyAction,
  lookupCrmRegistryAction,
  restoreCrmPartyAction,
  updateCrmPartyAction,
} from "@/app/actions/crm";
import type { CrmPartyDetail, CrmPartyListRow } from "@/server/services/crm-parties.service";
import { formatDateTime } from "@/lib/date-time/format";
import { cn } from "@/lib/utils";
import { CrmRecordHistory } from "../../_components/crm-history";
import {
  CardAvatar,
  CardHeader,
  CardMenuTrigger,
  CardTabs,
  Panel,
  PersonLine,
  Row,
} from "../../_components/crm-card";
import { initials, vatTone, type CrmFormOptions } from "../../_components/crm-ui";
import { partyDetailQuery, partyKeys } from "./parties-query";
import type { PartyCardTab } from "./parties-state";
import {
  PartyAddressesTab,
  PartyBranchesTab,
  PartyDocumentsTab,
  PartyFinanceTab,
  PartyPeopleTab,
  PartyProductsTab,
  documentHref,
} from "./party-card-tabs";
import { MergePartyDialog } from "./merge-party-dialog";

export interface PartyCardPermissions {
  update: boolean;
  archive: boolean;
  /** Seeing the change trail (audit events). */
  history: boolean;
}

export type CardMutation = (
  run: () => Promise<{ success: boolean; data?: unknown; error?: string } | unknown>,
  done?: string
) => void;

const PARTIES_PATH = "/dashboard/crm/parties";

/**
 * A counterparty's card, by its id: the header with its roles, VAT status
 * and tags, the summary strip and the tabs (the open one is in the
 * address). Everything it changes goes straight into the card's cache.
 */
export function PartyCard({
  orgId,
  id,
  row,
  options,
  can,
  tab,
  onTab,
  onChanged,
}: {
  orgId: string;
  id: string;
  /** The list's row of this counterparty, shown while its card comes. */
  row: CrmPartyListRow | null;
  options: CrmFormOptions;
  can: PartyCardPermissions;
  tab: PartyCardTab;
  onTab: (tab: PartyCardTab) => void;
  /** Something changed: the list's pages are stale. */
  onChanged: () => void;
}) {
  const t = useTranslations("modules.crm.ui");
  const query = useQuery(partyDetailQuery(orgId, id));

  if (query.isPending) {
    return (
      <div className="space-y-4 p-5" aria-busy="true" aria-label={t("card.loading")}>
        <div className="flex items-center gap-3">
          <div className="size-11 animate-pulse rounded-lg bg-muted" />
          <div className="grid flex-1 gap-2">
            {row ? (
              <h2 className="text-lg font-semibold">{row.display_name}</h2>
            ) : (
              <div className="h-5 w-1/2 animate-pulse rounded bg-muted" />
            )}
            <div className="h-3 w-1/3 animate-pulse rounded bg-muted" />
          </div>
        </div>
        <div className="h-14 animate-pulse rounded-lg bg-muted" />
        {[0, 1, 2, 3].map((key) => (
          <div key={key} className="h-4 animate-pulse rounded bg-muted" />
        ))}
      </div>
    );
  }
  if (query.isError) {
    return (
      <div className="grid flex-1 place-items-center p-8 text-center text-sm">
        <div>
          <p className="text-destructive">{t("card.loadError")}</p>
          <button className="mt-3 underline" type="button" onClick={() => void query.refetch()}>
            {t("card.retry")}
          </button>
        </div>
      </div>
    );
  }
  return (
    <PartyCardBody
      orgId={orgId}
      party={query.data}
      options={options}
      can={can}
      tab={tab}
      onTab={onTab}
      onChanged={onChanged}
    />
  );
}

function PartyCardBody({
  orgId,
  party,
  options,
  can,
  tab,
  onTab,
  onChanged,
}: {
  orgId: string;
  party: CrmPartyDetail;
  options: CrmFormOptions;
  can: PartyCardPermissions;
  tab: PartyCardTab;
  onTab: (tab: PartyCardTab) => void;
  onChanged: () => void;
}) {
  const t = useTranslations("modules.crm.ui");
  const queryClient = useQueryClient();
  const [pending, startTransition] = useTransition();
  const [mergeOpen, setMergeOpen] = useState(false);

  /** Runs a change; its answer (the new card) replaces the cached one. */
  const mutate: CardMutation = (run, done) =>
    startTransition(async () => {
      const result = (await run()) as
        | { success: true; data: CrmPartyDetail }
        | { success: false; error: string };
      if (!result.success) {
        toast.error(("error" in result && result.error) || t("card.saveError"));
        return;
      }
      if (result.data && "id" in result.data) {
        queryClient.setQueryData(partyKeys.detail(orgId, party.id), result.data);
      }
      void queryClient.invalidateQueries({ queryKey: ["record-history", "crm_parties", party.id] });
      onChanged();
      if (done) toast.success(done);
    });

  const refreshRegistry = () =>
    mutate(async () => {
      const found = await lookupCrmRegistryAction({ tax_id: party.tax_id ?? "" });
      if (!found.success) return found;
      if (!found.data.found) return { success: false, error: t("form.notInRegistry") };
      return updateCrmPartyAction({
        id: party.id,
        vat_status: found.data.vat_status,
        vat_status_checked_at: found.data.checked_at,
      });
    }, t("card.registryRefreshed"));

  const saveTags = (tags: string[]) => mutate(() => updateCrmPartyAction({ id: party.id, tags }));

  const showProducts = party.roles.includes("supplier") || party.supplied_items.length > 0;
  const tabs: Array<{ id: PartyCardTab; label: string; count?: number }> = [
    { id: "przeglad", label: t("card.tabs.overview") },
    { id: "osoby", label: t("card.tabs.people"), count: party.contacts.length },
    ...(party.branches.length
      ? [{ id: "oddzialy" as const, label: t("card.tabs.branches"), count: party.branches.length }]
      : []),
    { id: "adresy", label: t("card.tabs.addresses"), count: party.addresses.length },
    { id: "finanse", label: t("card.tabs.finance") },
    {
      id: "dokumenty",
      label: t("card.tabs.documents"),
      count: party.counts.documents + party.counts.repair_orders + party.counts.internal_orders,
    },
    ...(showProducts
      ? [
          {
            id: "produkty" as const,
            label: t("card.tabs.products"),
            count: party.counts.supplied_items,
          },
        ]
      : []),
    ...(can.history ? [{ id: "historia" as const, label: t("card.tabs.history") }] : []),
  ];
  const active = tabs.some((item) => item.id === tab) ? tab : "przeglad";
  const hasLegalName = Boolean(party.legal_name && party.legal_name !== party.display_name);
  const archived = party.status === "archived";

  return (
    <div className="min-h-0 flex-1 overflow-y-auto" aria-busy={pending}>
      {/* --- header ------------------------------------------------------ */}
      <CardHeader
        avatar={<CardAvatar initials={initials(party.display_name)} />}
        title={party.display_name}
        badges={
          <>
            {party.roles.map((role) => (
              <Badge key={role} variant="secondary" className="font-normal">
                {t(`partyRoles.${role}`)}
              </Badge>
            ))}
            {party.parent ? (
              <Badge variant="outline" className="font-normal">
                {t("card.branchBadge")}
              </Badge>
            ) : party.branches.length ? (
              <Badge variant="outline" className="font-normal">
                {t("card.headOfficeBadge")}
              </Badge>
            ) : null}
            {party.status !== "active" ? (
              <Badge variant="outline" className="font-normal text-muted-foreground">
                {t(`card.status.${party.status}`)}
              </Badge>
            ) : null}
          </>
        }
        subtitle={
          party.parent ? (
            <>
              {t("card.branchOf")}{" "}
              <Link
                href={toUnsafeI18nHref(`${PARTIES_PATH}?selected=${party.parent.id}`)}
                className="font-medium text-foreground hover:underline"
              >
                {party.parent.display_name}
              </Link>{" "}
              · #{party.parent.counterparty_number}
            </>
          ) : hasLegalName ? (
            party.legal_name
          ) : null
        }
        menu={
          can.update || can.archive ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <CardMenuTrigger label={t("card.more")} pending={pending} />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {can.update && !archived ? (
                  <DropdownMenuItem asChild>
                    <Link href={toUnsafeI18nHref(`${PARTIES_PATH}/${party.id}/edit`)}>
                      <Pencil className="mr-2 size-4" />
                      {t("card.edit")}
                    </Link>
                  </DropdownMenuItem>
                ) : null}
                {can.update && !archived && !party.parent ? (
                  <DropdownMenuItem asChild>
                    <Link href={toUnsafeI18nHref(`${PARTIES_PATH}/new?parent=${party.id}`)}>
                      <GitBranch className="mr-2 size-4" />
                      {t("card.addBranch")}
                    </Link>
                  </DropdownMenuItem>
                ) : null}
                {can.update && party.tax_id && !archived ? (
                  <DropdownMenuItem disabled={pending} onSelect={refreshRegistry}>
                    <RefreshCw className="mr-2 size-4" />
                    {t("card.refreshRegistry")}
                  </DropdownMenuItem>
                ) : null}
                {can.update && !archived ? (
                  <DropdownMenuItem onSelect={() => setMergeOpen(true)}>
                    <Merge className="mr-2 size-4" />
                    {t("card.mergeWith")}
                  </DropdownMenuItem>
                ) : null}
                {can.archive ? (
                  <>
                    <DropdownMenuSeparator />
                    {archived ? (
                      <DropdownMenuItem
                        onSelect={() =>
                          mutate(() => restoreCrmPartyAction(party.id), t("form.restored"))
                        }
                      >
                        <ArchiveRestore className="mr-2 size-4" />
                        {t("card.restore")}
                      </DropdownMenuItem>
                    ) : (
                      <DropdownMenuItem
                        className="text-destructive focus:text-destructive"
                        onSelect={() =>
                          mutate(() => archiveCrmPartyAction(party.id), t("card.archived"))
                        }
                      >
                        <Archive className="mr-2 size-4" />
                        {t("card.archive")}
                      </DropdownMenuItem>
                    )}
                  </>
                ) : null}
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null
        }
        footer={
          party.merged_from.length ? (
            <p className="mt-2 text-xs text-muted-foreground">
              {t("card.mergedFrom", {
                names: party.merged_from.map((item) => item.display_name).join(", "),
              })}
            </p>
          ) : null
        }
      >
        <InlineTags
          tags={party.tags}
          suggestions={options.tags}
          editable={can.update && !archived}
          onSave={saveTags}
        />
      </CardHeader>

      {/* --- tabs -------------------------------------------------------- */}
      <CardTabs label={party.display_name} tabs={tabs} active={active} onTab={onTab} />

      <div role="tabpanel" className="p-4 sm:p-5">
        {active === "przeglad" ? (
          <PartyOverview
            party={party}
            onTab={onTab}
            vat={
              <VatStatus
                party={party}
                canRefresh={can.update && Boolean(party.tax_id) && !archived}
                pending={pending}
                onRefresh={refreshRegistry}
              />
            }
          />
        ) : active === "osoby" ? (
          <PartyPeopleTab party={party} options={options} canUpdate={can.update} mutate={mutate} />
        ) : active === "oddzialy" ? (
          <PartyBranchesTab party={party} canAdd={can.update && !archived} />
        ) : active === "adresy" ? (
          <PartyAddressesTab party={party} canUpdate={can.update} mutate={mutate} />
        ) : active === "finanse" ? (
          <PartyFinanceTab
            party={party}
            canUpdate={can.update}
            mutate={mutate}
            vat={
              <VatStatus
                party={party}
                canRefresh={can.update && Boolean(party.tax_id) && !archived}
                pending={pending}
                onRefresh={refreshRegistry}
              />
            }
          />
        ) : active === "dokumenty" ? (
          <PartyDocumentsTab party={party} />
        ) : active === "produkty" ? (
          <PartyProductsTab party={party} />
        ) : (
          <CrmRecordHistory tableName="crm_parties" recordId={party.id} />
        )}
      </div>

      {mergeOpen ? (
        <MergePartyDialog
          orgId={orgId}
          target={party}
          onClose={() => setMergeOpen(false)}
          onMerged={(merged) => {
            queryClient.setQueryData(partyKeys.detail(orgId, merged.id), merged);
            onChanged();
          }}
        />
      ) : null}
    </div>
  );
}

/** Tags shown as chips; "+ tag" opens a field in place, Enter saves. */
function InlineTags({
  tags,
  suggestions,
  editable,
  onSave,
}: {
  tags: string[];
  suggestions: string[];
  editable: boolean;
  onSave: (tags: string[]) => void;
}) {
  const t = useTranslations("modules.crm.ui");
  const [adding, setAdding] = useState(false);
  const [text, setText] = useState("");
  const listId = "party-card-tag-suggestions";
  if (!tags.length && !editable) return null;
  const add = () => {
    const value = text.trim().slice(0, 40);
    setText("");
    setAdding(false);
    if (value && !tags.includes(value)) onSave([...tags, value]);
  };
  return (
    <div className="mt-2 flex flex-wrap items-center gap-1">
      {tags.map((tag) => (
        <span
          key={tag}
          className="inline-flex items-center gap-1 rounded-full border bg-muted/50 px-2 py-0.5 text-[11px]"
        >
          {tag}
          {editable ? (
            <button
              type="button"
              aria-label={t("form.removeTag", { tag })}
              className="text-muted-foreground hover:text-foreground"
              onClick={() => onSave(tags.filter((item) => item !== tag))}
            >
              <X className="size-3" />
            </button>
          ) : null}
        </span>
      ))}
      {editable ? (
        adding ? (
          <span className="inline-flex items-center gap-1">
            <input
              autoFocus
              list={listId}
              value={text}
              maxLength={40}
              aria-label={t("form.tags")}
              onChange={(event) => setText(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  add();
                }
                if (event.key === "Escape") {
                  event.stopPropagation();
                  setAdding(false);
                }
              }}
              onBlur={add}
              className="h-6 w-28 rounded-full border bg-background px-2 text-[11px] outline-none focus:ring-2 focus:ring-ring"
            />
            <datalist id={listId}>
              {suggestions
                .filter((item) => !tags.includes(item))
                .map((item) => (
                  <option key={item} value={item} />
                ))}
            </datalist>
            <Check className="size-3 text-muted-foreground" aria-hidden />
          </span>
        ) : (
          <button
            type="button"
            onClick={() => setAdding(true)}
            className="inline-flex items-center gap-0.5 rounded-full border border-dashed px-2 py-0.5 text-[11px] text-muted-foreground hover:border-solid hover:text-foreground"
          >
            <Plus className="size-3" />
            {t("card.tag")}
          </button>
        )
      ) : null}
    </div>
  );
}

/** The first tab: the company's data and latest documents, people and note. */
function PartyOverview({
  party,
  onTab,
  vat,
}: {
  party: CrmPartyDetail;
  onTab: (tab: PartyCardTab) => void;
  vat: ReactNode;
}) {
  const t = useTranslations("modules.crm.ui");
  const locale = useLocale();
  const address = party.addresses.find((item) => item.is_default) ?? party.addresses[0];
  const others = party.addresses.filter((item) => item.id !== address?.id);
  const line = (item: CrmPartyDetail["addresses"][number]) =>
    [
      [item.street, [item.building_number, item.unit_number].filter(Boolean).join("/")]
        .filter(Boolean)
        .join(" "),
      [item.postal_code, item.city].filter(Boolean).join(" "),
      item.country,
    ]
      .filter(Boolean)
      .join(", ");
  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
      <div className="grid content-start gap-4">
        <Panel title={t("card.companyData")}>
          <dl className="grid gap-x-4 gap-y-2 text-sm sm:grid-cols-[140px_minmax(0,1fr)]">
            <Row label={t("form.legalName")}>{party.legal_name}</Row>
            <Row label={t("card.taxIdRegon")}>
              {[party.tax_id, party.regon].filter(Boolean).join(" · ") || null}
            </Row>
            <Row label="KRS">{party.krs}</Row>
            <Row label={t("card.vatStatus")}>{vat}</Row>
            {party.parent ? (
              <Row label={t("form.parent")}>
                <Link
                  href={toUnsafeI18nHref(`${PARTIES_PATH}?selected=${party.parent.id}`)}
                  className="hover:underline"
                >
                  {party.parent.display_name}
                </Link>{" "}
                <span className="text-xs text-muted-foreground">
                  #{party.parent.counterparty_number}
                </span>
              </Row>
            ) : null}
            {party.own_branch ? (
              <Row label={t("form.ownBranch")}>{party.own_branch.name}</Row>
            ) : null}
            <Row label={t("card.defaultAddress")}>{address ? line(address) : null}</Row>
            <Row label={t("form.email")}>
              {party.email ? (
                <a href={`mailto:${party.email}`} className="hover:underline">
                  {party.email}
                </a>
              ) : null}
            </Row>
            <Row label={t("form.phone")}>
              {party.phone ? (
                <a href={`tel:${party.phone}`} className="hover:underline">
                  {party.phone}
                </a>
              ) : null}
            </Row>
            <Row label={t("form.website")}>
              {party.website ? (
                <a
                  href={
                    /^https?:\/\//.test(party.website) ? party.website : `https://${party.website}`
                  }
                  target="_blank"
                  rel="noreferrer"
                  className="hover:underline"
                >
                  {party.website}
                </a>
              ) : null}
            </Row>
            {others.map((item) => (
              <Row key={item.id} label={t(`card.addressTypes.${item.address_type}`)}>
                {line(item)}
              </Row>
            ))}
          </dl>
        </Panel>
        <Panel
          title={t("card.recentDocuments")}
          action={
            party.counts.documents ? (
              <button
                type="button"
                className="text-xs text-primary hover:underline"
                onClick={() => onTab("dokumenty")}
              >
                {t("card.allCount", { count: party.counts.documents })}
              </button>
            ) : null
          }
        >
          {party.recent_documents.length ? (
            <ul className="divide-y text-sm">
              {party.recent_documents.slice(0, 5).map((doc) => (
                <li key={doc.id} className="flex items-center gap-3 py-1.5">
                  <Link
                    href={documentHref(doc)}
                    className="min-w-0 flex-1 truncate font-medium hover:underline"
                  >
                    {doc.document_number ?? doc.draft_number ?? "—"}
                  </Link>
                  <span className="shrink-0 text-xs text-muted-foreground">
                    {doc.document_date
                      ? formatDateTime(doc.document_date, locale, { dateStyle: "short" })
                      : ""}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">{t("card.noDocuments")}</p>
          )}
        </Panel>
      </div>
      <div className="grid content-start gap-4">
        <Panel
          title={t("card.tabs.people")}
          action={
            <button
              type="button"
              className="text-xs text-primary hover:underline"
              onClick={() => onTab("osoby")}
            >
              {party.contacts.length ? t("card.manage") : t("card.addPerson")}
            </button>
          }
        >
          {party.contacts.length ? (
            <ul className="grid gap-2.5">
              {party.contacts.slice(0, 5).map((person) => (
                <li key={person.id} className="flex items-center gap-2.5">
                  <span
                    aria-hidden
                    className="grid size-8 shrink-0 place-items-center rounded-md bg-muted text-[11px] font-medium"
                  >
                    {initials(person.contact_display_name)}
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium">
                      {person.contact_display_name}
                    </span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {[
                        roleLabel(t, person.relationship_type),
                        person.contact_phone ?? person.contact_mobile ?? person.contact_email,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">{t("card.noPeople")}</p>
          )}
          <div className="mt-3 flex items-center gap-2.5 border-t pt-3">
            <span
              aria-hidden
              className="grid size-8 shrink-0 place-items-center rounded-md bg-primary/10 text-[11px] font-medium text-primary"
            >
              {party.account_manager ? initials(party.account_manager.display_name) : "—"}
            </span>
            <span className="min-w-0">
              <span className="block truncate text-sm font-medium">
                {party.account_manager?.display_name ?? (
                  <span className="font-normal text-muted-foreground">{t("form.noManager")}</span>
                )}
              </span>
              <span className="block text-xs text-muted-foreground">{t("form.manager")}</span>
            </span>
          </div>
        </Panel>
        {party.branches.length ? (
          <Panel
            title={t("card.tabs.branches")}
            action={
              <button
                type="button"
                className="text-xs text-primary hover:underline"
                onClick={() => onTab("oddzialy")}
              >
                {t("card.manage")}
              </button>
            }
          >
            <ul className="grid gap-2.5">
              {party.branches.slice(0, 5).map((branch) => (
                <li key={branch.id}>
                  <PersonLine
                    initials={initials(branch.display_name)}
                    name={
                      <Link
                        href={toUnsafeI18nHref(`${PARTIES_PATH}?selected=${branch.id}`)}
                        className="hover:underline"
                      >
                        {branch.display_name}
                      </Link>
                    }
                    detail={[`#${branch.counterparty_number}`, branch.city]
                      .filter(Boolean)
                      .join(" · ")}
                  />
                </li>
              ))}
            </ul>
          </Panel>
        ) : null}
        {party.notes ? (
          <Panel title={t("form.sections.notes")}>
            <p className="text-sm whitespace-pre-line">{party.notes}</p>
          </Panel>
        ) : null}
      </div>
    </div>
  );
}

/** A person role's label: built-in roles are translated, custom ones are kept. */
export function roleLabel(
  t: ReturnType<typeof useTranslations<"modules.crm.ui">>,
  role: string,
  custom: Array<{ key: string; label: string }> = []
) {
  const own = custom.find((item) => item.key === role);
  if (own) return own.label;
  return t.has(`personRoles.${role}`) ? t(`personRoles.${role}`) : role;
}

export { Panel };

/** VAT status from the registry, when it was checked, and a button to check again. */
function VatStatus({
  party,
  canRefresh,
  pending,
  onRefresh,
}: {
  party: CrmPartyDetail;
  canRefresh: boolean;
  pending: boolean;
  onRefresh: () => void;
}) {
  const t = useTranslations("modules.crm.ui");
  const locale = useLocale();
  return (
    <span className="inline-flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
      <span aria-hidden className={cn("size-2 rounded-full", vatTone(party.vat_status))} />
      <span>{t(`vat.${party.vat_status ?? "unknown"}`)}</span>
      {party.vat_status_checked_at ? (
        <span className="text-xs text-muted-foreground">
          {t("card.checkedAt", {
            date: formatDateTime(party.vat_status_checked_at, locale, { dateStyle: "short" }),
          })}
        </span>
      ) : null}
      {canRefresh ? (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-7 text-muted-foreground"
          disabled={pending}
          aria-label={t("card.refreshRegistry")}
          title={t("card.refreshRegistry")}
          onClick={onRefresh}
        >
          {pending ? (
            <Loader2 className="size-3.5 animate-spin" />
          ) : (
            <RefreshCw className="size-3.5" />
          )}
        </Button>
      ) : null}
    </span>
  );
}
