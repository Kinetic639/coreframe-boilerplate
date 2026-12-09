"use client";

import { useState, useTransition, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { toast } from "react-toastify";
import { Loader2, Plus, Trash2 } from "lucide-react";
import { updateCrmSettingsAction } from "@/app/actions/crm";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Segmented } from "@/components/forms/record-form-parts";
import { cn } from "@/lib/utils";
import type { CrmSettings } from "@/server/services/crm-settings.service";
import { CRM_PARTY_ROLES } from "../../_components/crm-ui";
import { TagInput } from "../../_components/tag-input";
import { CRM_SETTINGS_TABS, type CrmSettingsTab } from "../settings-tabs";
import { CrmImportPanel } from "./crm-import-panel";

export type CrmSettingsPermissions = {
  manage: boolean;
  exportParties: boolean;
  exportContacts: boolean;
  importParties: boolean;
  importContacts: boolean;
  updateParties: boolean;
  updateContacts: boolean;
};

type Draft = Omit<CrmSettings, "updated_at">;

const VISIBILITIES = ["organization", "branch", "private"] as const;

/** A role key from its name: "Kierowca dostaw" -> "x_kierowca_dostaw". */
function roleKey(label: string, taken: ReadonlySet<string>) {
  const base =
    label
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/ł/g, "l")
      .replace(/Ł/g, "L")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 34) || "rola";
  let key = `x_${base}`;
  for (let n = 2; taken.has(key); n += 1) key = `x_${base}_${n}`;
  return key;
}

function Section({
  title,
  description,
  children,
  footer,
}: {
  title: string;
  description: string;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <section className="grid gap-4 rounded-md border border-border bg-card p-4">
      <div>
        <h2 className="text-base font-semibold">{title}</h2>
        <p className="text-sm text-muted-foreground">{description}</p>
      </div>
      {children}
      {footer}
    </section>
  );
}

/**
 * CRM settings in tabs: defaults for new records, who sees people, the
 * organization's tags and person roles, and CSV import and export. The
 * settings are one record, so each "Zapisz" saves all of them.
 */
export function CrmSettingsClient({
  initialSettings,
  initialTab,
  can,
}: {
  initialSettings: CrmSettings;
  initialTab: CrmSettingsTab;
  can: CrmSettingsPermissions;
}) {
  const t = useTranslations("modules.crm.ui");
  const [tab, setTab] = useState<CrmSettingsTab>(initialTab);
  const [saved, setSaved] = useState<Draft>(() => toDraft(initialSettings));
  const [draft, setDraft] = useState<Draft>(() => toDraft(initialSettings));
  const [newRole, setNewRole] = useState("");
  const [isPending, startTransition] = useTransition();
  const dirty = JSON.stringify(saved) !== JSON.stringify(draft);
  const readOnly = !can.manage;

  const changeTab = (value: string) => {
    const next = value as CrmSettingsTab;
    setTab(next);
    const url = new URL(window.location.href);
    if (next === "general") url.searchParams.delete("tab");
    else url.searchParams.set("tab", next);
    window.history.replaceState(window.history.state, "", url);
  };

  const patch = (value: Partial<Draft>) => setDraft((current) => ({ ...current, ...value }));

  const save = () =>
    startTransition(async () => {
      const result = await updateCrmSettingsAction(draft);
      if (!result.success) {
        toast.error("error" in result && result.error ? result.error : t("settings.saveError"));
        return;
      }
      const next = toDraft(result.data);
      setSaved(next);
      setDraft(next);
      toast.success(t("settings.saved"));
    });

  const addRole = () => {
    const label = newRole.trim().slice(0, 60);
    if (!label) return;
    if (draft.contact_roles.some((role) => role.label.toLowerCase() === label.toLowerCase())) {
      toast.error(t("settings.roleExists"));
      return;
    }
    const key = roleKey(label, new Set(draft.contact_roles.map((role) => role.key)));
    patch({ contact_roles: [...draft.contact_roles, { key, label }] });
    setNewRole("");
  };

  const footer = can.manage ? (
    <div className="flex flex-wrap items-center justify-end gap-3 border-t pt-3">
      {dirty ? (
        <span className="text-xs text-muted-foreground">{t("settings.unsaved")}</span>
      ) : null}
      {dirty ? (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={isPending}
          onClick={() => setDraft(saved)}
        >
          {t("settings.discard")}
        </Button>
      ) : null}
      <Button type="button" size="sm" disabled={!dirty || isPending} onClick={save}>
        {isPending ? <Loader2 className="mr-2 size-4 animate-spin" /> : null}
        {t("settings.save")}
      </Button>
    </div>
  ) : null;

  return (
    <div className="mx-auto grid w-full max-w-5xl gap-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">{t("settings.title")}</h1>
        <p className="mt-0.5 text-sm text-muted-foreground">{t("settings.description")}</p>
      </header>

      {readOnly ? (
        <p role="status" className="rounded-md border bg-muted/40 px-3 py-2 text-sm">
          {t("settings.readOnly")}
        </p>
      ) : null}

      <Tabs value={tab} onValueChange={changeTab} className="grid gap-4">
        <div className="-mx-4 overflow-x-auto overflow-y-hidden px-4 md:mx-0 md:px-0">
          <TabsList className="w-max justify-start">
            {CRM_SETTINGS_TABS.map((key) => (
              <TabsTrigger key={key} value={key}>
                {t(`settings.tabs.${key}`)}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>

        <TabsContent value="general" className="mt-0 grid gap-4">
          <Section
            title={t("settings.defaultRolesTitle")}
            description={t("settings.defaultRolesDescription")}
            footer={footer}
          >
            <div
              className="flex flex-wrap gap-2"
              role="group"
              aria-label={t("settings.defaultRolesTitle")}
            >
              {CRM_PARTY_ROLES.map((role) => {
                const active = draft.default_party_roles.includes(role);
                return (
                  <button
                    key={role}
                    type="button"
                    aria-pressed={active}
                    disabled={readOnly || (active && draft.default_party_roles.length === 1)}
                    onClick={() =>
                      patch({
                        default_party_roles: active
                          ? draft.default_party_roles.filter((item) => item !== role)
                          : [...draft.default_party_roles, role],
                      })
                    }
                    className={cn(
                      "h-8 rounded-full border px-3 text-sm transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:cursor-not-allowed",
                      active
                        ? "border-primary bg-primary/10 font-medium text-primary"
                        : "border-border text-muted-foreground hover:bg-accent",
                      readOnly && "opacity-70"
                    )}
                  >
                    {t(`partyRoles.${role}`)}
                  </button>
                );
              })}
            </div>
            <p className="text-xs text-muted-foreground">{t("settings.defaultRolesHint")}</p>
          </Section>

          <Section
            title={t("settings.defaultVisibilityTitle")}
            description={t("settings.defaultVisibilityDescription")}
            footer={footer}
          >
            <fieldset disabled={readOnly} className="w-fit">
              <Segmented
                label={t("settings.defaultVisibilityTitle")}
                value={draft.default_contact_visibility}
                options={VISIBILITIES.map((value) => ({
                  value,
                  label: t(`settings.visibility.${value}`),
                }))}
                onChange={(value) => patch({ default_contact_visibility: value })}
              />
            </fieldset>
          </Section>
        </TabsContent>

        <TabsContent value="visibility" className="mt-0 grid gap-4">
          <Section
            title={t("settings.privateTitle")}
            description={t("settings.privateDescription")}
            footer={footer}
          >
            <fieldset disabled={readOnly} className="w-fit">
              <Segmented
                label={t("settings.privateTitle")}
                value={draft.private_contacts_visible_to}
                options={[
                  { value: "owner" as const, label: t("settings.privateOwner") },
                  { value: "managers" as const, label: t("settings.privateManagers") },
                ]}
                onChange={(value) => patch({ private_contacts_visible_to: value })}
              />
            </fieldset>
          </Section>
          <Section
            title={t("settings.branchTitle")}
            description={t("settings.branchDescription")}
            footer={footer}
          >
            <fieldset disabled={readOnly} className="w-fit">
              <Segmented
                label={t("settings.branchTitle")}
                value={draft.branch_contacts_visible_to}
                options={[
                  { value: "branch" as const, label: t("settings.branchBranch") },
                  { value: "organization" as const, label: t("settings.branchOrganization") },
                ]}
                onChange={(value) => patch({ branch_contacts_visible_to: value })}
              />
            </fieldset>
          </Section>
        </TabsContent>

        <TabsContent value="tags" className="mt-0 grid gap-4">
          <Section
            title={t("settings.tagsTitle")}
            description={t("settings.tagsDescription")}
            footer={footer}
          >
            {readOnly ? (
              <div className="flex flex-wrap gap-1.5">
                {draft.tags.length ? (
                  draft.tags.map((tag) => (
                    <span key={tag} className="rounded-full border px-2 py-0.5 text-xs">
                      {tag}
                    </span>
                  ))
                ) : (
                  <span className="text-sm text-muted-foreground">{t("settings.tagsEmpty")}</span>
                )}
              </div>
            ) : (
              <TagInput
                value={draft.tags}
                onChange={(tags) => patch({ tags: tags.slice(0, 100) })}
                placeholder={t("settings.tagsPlaceholder")}
                removeLabel={(tag) => t("form.removeTag", { tag })}
              />
            )}
            <p className="text-xs text-muted-foreground">
              {t("settings.tagsCount", { count: draft.tags.length })}
            </p>
          </Section>
        </TabsContent>

        <TabsContent value="roles" className="mt-0 grid gap-4">
          <Section
            title={t("settings.rolesTitle")}
            description={t("settings.rolesDescription")}
            footer={footer}
          >
            <div className="grid gap-1.5">
              <p className="text-xs font-medium text-muted-foreground">
                {t("settings.builtInRoles")}
              </p>
              <div className="flex flex-wrap gap-1.5">
                {(
                  [
                    "primary",
                    "billing",
                    "sales",
                    "technical",
                    "owner",
                    "representative",
                    "other",
                  ] as const
                ).map((role) => (
                  <span key={role} className="rounded-full bg-muted px-2.5 py-0.5 text-xs">
                    {t(`personRoles.${role}`)}
                  </span>
                ))}
              </div>
            </div>
            <div className="grid gap-1.5">
              <p className="text-xs font-medium text-muted-foreground">{t("settings.ownRoles")}</p>
              {draft.contact_roles.length ? (
                <ul className="divide-y rounded-md border">
                  {draft.contact_roles.map((role, index) => (
                    <li key={role.key} className="flex items-center gap-2 px-2 py-1.5">
                      <Input
                        value={role.label}
                        disabled={readOnly}
                        maxLength={60}
                        aria-label={t("settings.roleName")}
                        className="h-8 border-transparent shadow-none focus-visible:border-input"
                        onChange={(event) =>
                          patch({
                            contact_roles: draft.contact_roles.map((item, i) =>
                              i === index ? { ...item, label: event.target.value } : item
                            ),
                          })
                        }
                      />
                      {!readOnly ? (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="size-8 shrink-0 text-muted-foreground hover:text-destructive"
                          aria-label={t("settings.removeRole", { role: role.label })}
                          title={t("settings.removeRole", { role: role.label })}
                          onClick={() =>
                            patch({
                              contact_roles: draft.contact_roles.filter((_, i) => i !== index),
                            })
                          }
                        >
                          <Trash2 className="size-4" />
                        </Button>
                      ) : null}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">{t("settings.rolesEmpty")}</p>
              )}
            </div>
            {!readOnly ? (
              <form
                className="flex gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  addRole();
                }}
              >
                <label htmlFor="crm-new-role" className="sr-only">
                  {t("settings.newRole")}
                </label>
                <Input
                  id="crm-new-role"
                  value={newRole}
                  maxLength={60}
                  placeholder={t("settings.newRolePlaceholder")}
                  onChange={(event) => setNewRole(event.target.value)}
                  className="h-9 max-w-sm"
                />
                <Button type="submit" variant="outline" size="sm" className="h-9">
                  <Plus className="mr-1.5 size-4" />
                  {t("settings.addRole")}
                </Button>
              </form>
            ) : null}
            <p className="text-xs text-muted-foreground">{t("settings.rolesHint")}</p>
          </Section>
        </TabsContent>

        <TabsContent value="import" className="mt-0 grid gap-4">
          <CrmImportPanel can={can} />
        </TabsContent>
      </Tabs>
    </div>
  );
}

function toDraft(settings: CrmSettings): Draft {
  return {
    default_party_roles: settings.default_party_roles,
    default_contact_visibility: settings.default_contact_visibility,
    tags: settings.tags,
    contact_roles: settings.contact_roles,
    private_contacts_visible_to: settings.private_contacts_visible_to,
    branch_contacts_visible_to: settings.branch_contacts_visible_to,
  };
}
