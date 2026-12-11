"use client";

import { useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { ChevronDown, Copy, GitCompare, Lock, RotateCcw, Trash2, Users } from "lucide-react";
import {
  ACCESS_MODULES,
  ACCESS_TOGGLES,
  ROLE_TEMPLATES,
  type AccessMap,
  type AccessModuleKey,
} from "@repo/contracts/access-levels";
import {
  appsForAccess,
  changedModules,
  isAccessModuleInPlan,
  permissionsForAccess,
} from "@repo/domain/access-levels";
import { Link, useRouter } from "@/i18n/navigation";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  useCreateRoleMutation,
  useDeleteRoleMutation,
  useUpdateRoleMutation,
} from "@/hooks/queries/organization";
import { useRoleDisplayName } from "@/hooks/use-role-display-name";
import type { OrgRole } from "@/server/services/organization.service";
import { ModuleLevelPicker } from "./module-level-picker";
import { useAccessLabels } from "./use-access-labels";
import { givableRoles, isOwnerRole, roleAccess } from "./role-access";

export interface PlanInfo {
  name: string;
  modules: string[];
}

interface RoleEditorProps {
  /** The role to edit; null for a new role. */
  role: OrgRole | null;
  /** A new role starts as a copy of this one (Duplicate). */
  copyFrom: OrgRole | null;
  roles: OrgRole[];
  plan: PlanInfo | null;
  canManage: boolean;
}

interface Draft {
  name: string;
  description: string;
  access: AccessMap;
  /** Single permissions on above the levels (switches and manual picks). */
  extra: string[];
  /** Level permissions switched off by hand: the role becomes a custom list. */
  removed: string[];
}

const ROLES_PATH = "/dashboard/organization/users/roles" as const;

function startDraft(role: OrgRole | null, copyFrom: OrgRole | null, copyName: string): Draft {
  const source = role ?? copyFrom;
  if (!source) return { name: "", description: "", access: {}, extra: [], removed: [] };
  const read = roleAccess(source);
  return {
    name: role ? role.name : copyName,
    description: source.description ?? "",
    access: { ...read.access },
    extra: [...read.extra],
    removed: [],
  };
}

function sameDraft(a: Draft, b: Draft) {
  const set = (x: string[]) => [...x].sort().join(",");
  return (
    a.name === b.name &&
    a.description === b.description &&
    changedModules(a.access, b.access).length === 0 &&
    set(a.extra) === set(b.extra) &&
    set(a.removed) === set(b.removed)
  );
}

/** Every permission a module's levels can give, lowest level first. */
function moduleSlugs(moduleKey: string) {
  const mod = ACCESS_MODULES.find((m) => m.key === moduleKey);
  if (!mod) return [] as { slug: string; level: string }[];
  const seen = new Set<string>();
  const out: { slug: string; level: string }[] = [];
  for (const l of [...mod.levels].sort((a, b) => a.rank - b.rank)) {
    for (const s of l.adds) {
      if (seen.has(s)) continue;
      seen.add(s);
      out.push({ slug: s, level: l.key });
    }
  }
  return out;
}

/**
 * The role editor: a level per module instead of a list of permissions.
 * Sensitive single permissions sit under "Advanced"; switching a level's
 * permission off by hand turns the module into "Custom".
 */
export function RoleEditor({ role, copyFrom, roles, plan, canManage }: RoleEditorProps) {
  const t = useTranslations("modules.organizationManagement.access");
  const labels = useAccessLabels();
  const roleLabel = useRoleDisplayName();
  const router = useRouter();

  const isNew = role === null;
  const owner = role ? isOwnerRole(role) : false;
  const readOnly = !canManage || owner || (role?.is_basic ?? false);

  const initial = useMemo(
    () =>
      startDraft(
        role,
        copyFrom,
        copyFrom ? t("editor.copyOf", { name: roleLabel(copyFrom.name) }) : ""
      ),
    [role, copyFrom, t, roleLabel]
  );
  const [saved, setSaved] = useState<Draft>(initial);
  const [draft, setDraft] = useState<Draft>(initial);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [compareOpen, setCompareOpen] = useState(false);
  const [compareId, setCompareId] = useState<string>("");

  const createMutation = useCreateRoleMutation();
  const updateMutation = useUpdateRoleMutation();
  const deleteMutation = useDeleteRoleMutation();
  const pending = createMutation.isPending || updateMutation.isPending || deleteMutation.isPending;

  const dirty = isNew ? draft.name.trim().length > 0 : !sameDraft(draft, saved);
  const changed = changedModules(saved.access, draft.access);
  const holders = role?.holder_count ?? 0;
  const custom = role ? roleAccess(role).custom : false;
  const template = role?.template_key
    ? ROLE_TEMPLATES.find((x) => x.key === role.template_key)
    : undefined;
  const apps = owner ? { erp: true, requests: true } : appsForAccess(draft.access);
  const planHas = (key: AccessModuleKey) => isAccessModuleInPlan(key, plan?.modules ?? null);

  const levelSlugs = useMemo(() => new Set(permissionsForAccess(draft.access)), [draft.access]);

  const setLevel = (key: AccessModuleKey, level: string | null) =>
    setDraft((d) => {
      const access = { ...d.access };
      if (level) access[key] = level;
      else delete access[key];
      // Manual removals only make sense for permissions the levels still give.
      const given = new Set(permissionsForAccess(access));
      return { ...d, access, removed: d.removed.filter((s) => given.has(s)) };
    });

  const toggleSlug = (slug: string, on: boolean) =>
    setDraft((d) => {
      const fromLevel = levelSlugs.has(slug);
      if (fromLevel) {
        const removed = on
          ? d.removed.filter((s) => s !== slug)
          : [...new Set([...d.removed, slug])];
        return { ...d, removed };
      }
      const extra = on ? [...new Set([...d.extra, slug])] : d.extra.filter((s) => s !== slug);
      return { ...d, extra };
    });

  const holds = (slug: string) =>
    (levelSlugs.has(slug) && !draft.removed.includes(slug)) || draft.extra.includes(slug);

  const moduleIsCustom = (key: AccessModuleKey) => {
    const slugs = new Set(moduleSlugs(key).map((x) => x.slug));
    const toggles = new Set<string>(ACCESS_TOGGLES.map((x) => x.slug));
    return (
      draft.removed.some((s) => slugs.has(s)) ||
      draft.extra.some((s) => slugs.has(s) && !toggles.has(s))
    );
  };

  const save = () => {
    const name = draft.name.trim();
    if (!name) return;
    const description = draft.description.trim() || null;
    const asList = draft.removed.length > 0;
    const permissionSlugs = asList
      ? permissionsForAccess(draft.access, draft.extra).filter((s) => !draft.removed.includes(s))
      : undefined;
    if (isNew) {
      createMutation.mutate(
        asList
          ? { name, description, permission_slugs: permissionSlugs, scope_type: "org" }
          : { name, description, access: draft.access, extra_permissions: draft.extra },
        {
          onSuccess: (created) =>
            router.replace({
              pathname: "/dashboard/organization/users/roles/[roleId]",
              params: { roleId: created.id },
            }),
        }
      );
      return;
    }
    if (!role) return;
    updateMutation.mutate(
      asList
        ? { roleId: role.id, name, description, permission_slugs: permissionSlugs }
        : {
            roleId: role.id,
            name,
            description,
            access: draft.access,
            extra_permissions: draft.extra,
          },
      { onSuccess: () => setSaved(draft) }
    );
  };

  const restoreTemplate = () => {
    if (!template) return;
    setDraft((d) => ({
      ...d,
      access: { ...template.access },
      extra: [...template.extra],
      removed: [],
    }));
  };

  const remove = () => {
    if (!role) return;
    deleteMutation.mutate({ roleId: role.id }, { onSuccess: () => router.push(ROLES_PATH) });
  };

  const others = givableRoles(roles).filter((r) => r.id !== role?.id);
  const compareRole = others.find((r) => r.id === compareId) ?? null;
  const compareAccess = compareRole ? roleAccess(compareRole).access : null;

  const title = isNew ? draft.name.trim() || t("editor.newTitle") : roleLabel(role?.name ?? "");

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-5 pb-24">
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <Link href={ROLES_PATH} className="text-sm text-muted-foreground hover:text-foreground">
            ← {t("editor.backToRoles")}
          </Link>
          <h1 className="mt-1 flex items-center gap-2 text-2xl font-semibold tracking-tight">
            {owner ? <Lock className="size-5 text-muted-foreground" aria-hidden /> : null}
            <span className="truncate">{title}</span>
          </h1>
          {template ? (
            <p className="text-sm text-muted-foreground">
              {t("editor.fromTemplate", { name: template.namePl })}
            </p>
          ) : null}
        </div>
        {!isNew && !owner && canManage ? (
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" asChild>
              <Link
                href={{
                  pathname: "/dashboard/organization/users/roles/[roleId]",
                  params: { roleId: "nowa" },
                  query: { z: role!.id },
                }}
              >
                <Copy className="mr-1.5 size-3.5" />
                {t("editor.duplicate")}
              </Link>
            </Button>
            <Button variant="outline" size="sm" onClick={() => setCompareOpen(true)}>
              <GitCompare className="mr-1.5 size-3.5" />
              {t("editor.compare")}
            </Button>
            {template ? (
              <Button variant="outline" size="sm" onClick={restoreTemplate} disabled={pending}>
                <RotateCcw className="mr-1.5 size-3.5" />
                {t("editor.restore")}
              </Button>
            ) : null}
            <Button
              variant="outline"
              size="sm"
              className="text-destructive hover:text-destructive"
              onClick={() => setConfirmDelete(true)}
              disabled={pending}
            >
              <Trash2 className="mr-1.5 size-3.5" />
              {t("editor.delete")}
            </Button>
          </div>
        ) : null}
      </div>

      {owner ? (
        <div className="rounded-md border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-100">
          <p className="font-medium">{t("editor.ownerTitle")}</p>
          <p className="mt-1">{t("editor.ownerBody")}</p>
        </div>
      ) : null}
      {!owner && !canManage ? (
        <p className="text-sm text-muted-foreground">{t("editor.readOnly")}</p>
      ) : null}
      {custom && !owner ? (
        <p className="rounded-md border bg-muted/40 p-3 text-sm text-muted-foreground">
          {t("editor.customListNote")}
        </p>
      ) : null}

      {!owner ? (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_300px]">
          <div className="flex flex-col gap-5">
            <section className="grid gap-4 rounded-lg border bg-background p-5">
              <div className="grid gap-1.5">
                <Label htmlFor="role-name">{t("editor.name")}</Label>
                <Input
                  id="role-name"
                  value={draft.name}
                  maxLength={100}
                  disabled={readOnly || pending}
                  placeholder={t("editor.namePlaceholder")}
                  onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
                />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="role-desc">{t("editor.description")}</Label>
                <Textarea
                  id="role-desc"
                  rows={2}
                  maxLength={500}
                  value={draft.description}
                  disabled={readOnly || pending}
                  placeholder={t("editor.descriptionPlaceholder")}
                  onChange={(e) => setDraft((d) => ({ ...d, description: e.target.value }))}
                />
              </div>
            </section>

            <section aria-labelledby="role-modules" className="rounded-lg border bg-background">
              <header className="border-b px-5 py-3">
                <h2 id="role-modules" className="text-base font-semibold">
                  {t("editor.modulesTitle")}
                </h2>
                <p className="text-sm text-muted-foreground">{t("editor.modulesHint")}</p>
              </header>
              <ul className="divide-y">
                {ACCESS_MODULES.map((mod) => {
                  const level = draft.access[mod.key] ?? null;
                  const inPlan = planHas(mod.key);
                  const toggles = ACCESS_TOGGLES.filter((x) => x.module === mod.key);
                  const isCustom = moduleIsCustom(mod.key);
                  const isOpen = open[mod.key] ?? false;
                  return (
                    <li key={mod.key} className="px-5 py-4">
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                        <div className="min-w-[160px] flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-medium">{labels.module(mod.key)}</span>
                            {isCustom ? (
                              <Badge variant="outline" title={t("editor.customHint")}>
                                {t("editor.custom")}
                              </Badge>
                            ) : null}
                            {!inPlan ? (
                              <Badge variant="secondary">
                                {t("editor.notInPlan", { plan: plan?.name ?? "" })}
                              </Badge>
                            ) : null}
                          </div>
                          <p className="mt-0.5 text-xs text-muted-foreground">
                            {level ? labels.levelDescription(mod.key, level) : t("editor.noAccess")}
                          </p>
                        </div>
                        <ModuleLevelPicker
                          moduleKey={mod.key}
                          value={level}
                          onChange={(l) => setLevel(mod.key, l)}
                          disabled={readOnly || pending}
                          noneLabel={t("editor.none")}
                          label={labels.module(mod.key)}
                        />
                      </div>
                      <Collapsible
                        open={isOpen}
                        onOpenChange={(o) => setOpen((s) => ({ ...s, [mod.key]: o }))}
                      >
                        <CollapsibleTrigger className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground">
                          <ChevronDown
                            className={`size-3.5 transition-transform ${isOpen ? "rotate-180" : ""}`}
                            aria-hidden
                          />
                          {t("editor.advanced")}
                        </CollapsibleTrigger>
                        <CollapsibleContent className="mt-3 grid gap-3">
                          {toggles.length ? (
                            <div className="grid gap-2">
                              {toggles.map((tg) => {
                                const id = `tg-${mod.key}-${tg.slug}`;
                                return (
                                  <div key={tg.slug} className="flex items-center gap-3">
                                    <Switch
                                      id={id}
                                      checked={holds(tg.slug)}
                                      disabled={readOnly || pending}
                                      onCheckedChange={(on) => toggleSlug(tg.slug, on)}
                                    />
                                    <Label htmlFor={id} className="font-normal">
                                      {labels.toggle(tg.slug)}
                                      {levelSlugs.has(tg.slug) ? (
                                        <span className="ml-2 text-xs text-muted-foreground">
                                          {t("editor.autoFromLevel", {
                                            level:
                                              labels.level(
                                                mod.key,
                                                moduleSlugs(mod.key).find((x) => x.slug === tg.slug)
                                                  ?.level
                                              ) ?? "",
                                          })}
                                        </span>
                                      ) : null}
                                    </Label>
                                  </div>
                                );
                              })}
                            </div>
                          ) : null}
                          <div>
                            <p className="mb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">
                              {t("editor.allPermissions")}
                            </p>
                            <ul className="grid gap-1 sm:grid-cols-2">
                              {moduleSlugs(mod.key).map(({ slug, level: from }) => {
                                const id = `perm-${mod.key}-${slug}`;
                                const auto = levelSlugs.has(slug);
                                const off = draft.removed.includes(slug);
                                return (
                                  <li key={slug} className="flex items-start gap-2">
                                    <Checkbox
                                      id={id}
                                      className="mt-0.5"
                                      checked={holds(slug)}
                                      disabled={readOnly || pending}
                                      onCheckedChange={(on) => toggleSlug(slug, on === true)}
                                    />
                                    <Label htmlFor={id} className="text-sm font-normal leading-5">
                                      {labels.permission(slug)}
                                      <span className="block text-[11px] text-muted-foreground">
                                        {auto && !off
                                          ? t("editor.autoFromLevel", {
                                              level: labels.level(mod.key, from) ?? "",
                                            })
                                          : off
                                            ? t("editor.manualOff")
                                            : draft.extra.includes(slug)
                                              ? t("editor.manualOn")
                                              : null}
                                      </span>
                                    </Label>
                                  </li>
                                );
                              })}
                            </ul>
                          </div>
                        </CollapsibleContent>
                      </Collapsible>
                    </li>
                  );
                })}
              </ul>
            </section>
          </div>

          <aside className="flex flex-col gap-4">
            <section className="rounded-lg border bg-background p-4">
              <h2 className="text-sm font-semibold">{t("editor.apps")}</h2>
              <p className="mb-3 text-xs text-muted-foreground">{t("editor.appsHint")}</p>
              <dl className="grid gap-2 text-sm">
                {(
                  [
                    ["erp", t("apps.erp"), apps.erp],
                    ["requests", t("apps.requests"), apps.requests],
                  ] as const
                ).map(([key, name, on]) => (
                  <div key={key} className="flex items-center justify-between">
                    <dt>{name}</dt>
                    <dd className={on ? "font-medium" : "text-muted-foreground"}>
                      {on ? t("apps.open") : t("apps.closed")}
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
            {role ? (
              <section className="rounded-lg border bg-background p-4">
                <h2 className="flex items-center gap-2 text-sm font-semibold">
                  <Users className="size-4" aria-hidden />
                  {t("editor.holders")}
                </h2>
                <p className="mt-1 text-sm">{t("editor.holdersCount", { count: holders })}</p>
                {holders > 0 ? (
                  <Link
                    href={{
                      pathname: "/dashboard/organization/users/members",
                      query: { rola: role.id },
                    }}
                    className="mt-2 inline-block text-sm text-primary hover:underline"
                  >
                    {t("editor.holdersLink")}
                  </Link>
                ) : null}
              </section>
            ) : null}
          </aside>
        </div>
      ) : null}

      {!readOnly && dirty ? (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t bg-background/95 backdrop-blur">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-3 px-4 py-3">
            <div className="min-w-0 flex-1 text-sm">
              {!isNew ? (
                <p className="font-medium">{t("editor.impact", { count: holders })}</p>
              ) : null}
              {changed.length ? (
                <p className="truncate text-muted-foreground">
                  {t("editor.changed", {
                    list: changed
                      .map(
                        (k) =>
                          `${labels.module(k)}: ${labels.level(k, draft.access[k]) ?? t("editor.none")}`
                      )
                      .join(", "),
                  })}
                </p>
              ) : null}
            </div>
            {!isNew ? (
              <Button variant="outline" onClick={() => setDraft(saved)} disabled={pending}>
                {t("editor.discard")}
              </Button>
            ) : null}
            <Button onClick={save} disabled={pending || !draft.name.trim()}>
              {pending ? t("editor.saving") : isNew ? t("editor.create") : t("editor.save")}
            </Button>
          </div>
        </div>
      ) : null}

      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("editor.deleteTitle", { name: roleLabel(role?.name ?? "") })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("editor.deleteBody", { count: holders })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              onClick={remove}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {t("editor.deleteConfirm", { name: roleLabel(role?.name ?? "") })}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Dialog open={compareOpen} onOpenChange={setCompareOpen}>
        <DialogContent className="max-w-xl" aria-describedby={undefined}>
          <DialogHeader>
            <DialogTitle>{t("editor.compareTitle")}</DialogTitle>
          </DialogHeader>
          <div className="grid gap-3">
            <Label htmlFor="compare-role">{t("editor.comparePick")}</Label>
            <Select value={compareId} onValueChange={setCompareId}>
              <SelectTrigger id="compare-role">
                <SelectValue placeholder={t("editor.comparePick")} />
              </SelectTrigger>
              <SelectContent>
                {others.map((r) => (
                  <SelectItem key={r.id} value={r.id}>
                    {roleLabel(r.name)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {compareAccess ? (
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-xs text-muted-foreground">
                    <th className="py-1.5 font-medium">{t("editor.module")}</th>
                    <th className="py-1.5 font-medium">{draft.name || title}</th>
                    <th className="py-1.5 font-medium">{roleLabel(compareRole!.name)}</th>
                  </tr>
                </thead>
                <tbody>
                  {ACCESS_MODULES.map((m) => {
                    const a = labels.level(m.key, draft.access[m.key]) ?? "—";
                    const b = labels.level(m.key, compareAccess[m.key]) ?? "—";
                    return (
                      <tr key={m.key} className="border-t">
                        <td className="py-1.5">{labels.module(m.key)}</td>
                        <td className={`py-1.5 ${a !== b ? "font-medium" : ""}`}>{a}</td>
                        <td className={`py-1.5 ${a !== b ? "font-medium" : ""}`}>{b}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            ) : null}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCompareOpen(false)}>
              {t("common.close")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
