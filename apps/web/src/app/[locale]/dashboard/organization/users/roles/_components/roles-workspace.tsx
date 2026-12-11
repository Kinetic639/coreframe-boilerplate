"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useQueryStates } from "nuqs";
import { useTranslations } from "next-intl";
import { ACCESS_MODULES } from "@repo/contracts/access-levels";
import { isAccessModuleInPlan } from "@repo/domain/access-levels";
import { useRoleDisplayName } from "@/hooks/use-role-display-name";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Shield, Plus, Lock, Pencil } from "lucide-react";
import { Link } from "@/i18n/navigation";
import { FilterBar, type FilterField } from "@/components/data-table/filter-bar";
import type { ColumnLayout, ColumnSet, ColumnWidths } from "@/components/data-table/columns";
import { TableNavigationProvider } from "@/components/data-table/table-navigation";
import { ListPane, ListSidePanel } from "@/components/data-table/list-pane";
import { useListKeys } from "@/components/data-table/use-list-keys";
import { useRolesQuery } from "@/hooks/queries/organization";
import type { OrgRole } from "@/server/services/organization.service";
import { useAccessLabels } from "@/components/organization/access/use-access-labels";
import { isOwnerRole, roleAccess, roleApps } from "@/components/organization/access/role-access";
import type { PlanInfo } from "@/components/organization/access/role-editor";
import {
  roleHref,
  rolePage,
  roleParsers,
  ROLE_KINDS,
  ROLE_PAGE_SIZES,
  ROLE_SCOPES,
  type RoleState,
} from "./roles-state";

interface RolesWorkspaceProps {
  initialRoles: OrgRole[];
  plan: PlanInfo | null;
  path: string;
  set: ColumnSet<string>;
  layout: ColumnLayout;
  widths: ColumnWidths;
  cookie: string;
  labels: Record<string, string>;
  canManage: boolean;
}

/**
 * The roles: filtered, sorted and paged by the address. The side panel shows
 * what the open role gives per module; changes happen in the role editor.
 */
export function RolesWorkspace({
  initialRoles,
  plan,
  path,
  set,
  layout: savedLayout,
  widths,
  cookie,
  labels,
  canManage,
}: RolesWorkspaceProps) {
  const t = useTranslations("modules.organizationManagement.roles");
  const ta = useTranslations("modules.organizationManagement.access");
  const access = useAccessLabels();
  const roleLabel = useRoleDisplayName();
  const [state] = useQueryStates(roleParsers);
  const roles = useRolesQuery(initialRoles);
  const all = useMemo(() => roles.data ?? [], [roles.data]);
  const page = useMemo(() => rolePage(all, state), [all, state]);
  const [layout, setLayout] = useState(savedLayout);

  const navigate = useCallback((href: string) => {
    window.history.pushState(null, "", href);
  }, []);
  const href = useCallback(
    (patch: Partial<RoleState>) => roleHref(path, state, patch),
    [path, state]
  );
  const preview = useCallback(
    (selected: string | null) => navigate(href({ selected })),
    [navigate, href]
  );
  const keys = useMemo(() => page.rows.map((row) => row.id), [page.rows]);
  useListKeys(keys, state.selected, preview);
  useEffect(() => {
    if (state.strona !== page.page) {
      window.history.replaceState(null, "", href({ strona: page.page }));
    }
  }, [href, page.page, state.strona]);

  const scopeLabel = (scope: string) =>
    t.has(`filters.scopeOptions.${scope}` as Parameters<typeof t>[0])
      ? t(`filters.scopeOptions.${scope}` as Parameters<typeof t>[0])
      : scope;
  const appsLabel = (role: OrgRole) => {
    const apps = roleApps(role);
    const list = [apps.erp ? ta("apps.erp") : null, apps.requests ? ta("apps.requests") : null]
      .filter(Boolean)
      .join(" · ");
    return list || ta("apps.none");
  };
  const roleIcon = (role: OrgRole) =>
    role.is_basic ? (
      <Lock className="size-3.5 text-muted-foreground" />
    ) : (
      <Shield className="size-3.5 text-muted-foreground" />
    );
  const fields: FilterField[] = [
    {
      kind: "list",
      id: "zakres",
      label: t("filters.scope"),
      options: ROLE_SCOPES.map((value) => ({ value, label: scopeLabel(value) })),
    },
    {
      kind: "list",
      id: "rodzaj",
      label: labels.column_kind,
      options: ROLE_KINDS.map((value) => ({ value, label: labels[`kind_${value}`] })),
    },
  ];
  const order = ["role", ...layout.map((column) => column.id)];
  const sortOf = (field: RoleState["sort"]) => ({
    href: href({
      sort: field,
      direction: state.sort === field && state.direction === "asc" ? "desc" : "asc",
      strona: 1,
      selected: null,
    }),
    direction: state.sort === field ? state.direction : null,
  });
  const rowHref = (row: OrgRole) => href({ selected: state.selected === row.id ? null : row.id });
  const selected = all.find((role) => role.id === state.selected && !role.deleted_at) ?? null;
  const filtered = !!(state.q || state.zakres.length || state.rodzaj.length);
  const editorHref = (role: OrgRole) => ({
    pathname: "/dashboard/organization/users/roles/[roleId]" as const,
    params: { roleId: role.id },
  });

  const renderDetail = (role: OrgRole) => {
    const owner = isOwnerRole(role);
    const levels = roleAccess(role).access;
    return (
      <div className="space-y-5">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md border">
            {role.is_basic ? (
              <Lock className="h-5 w-5 text-muted-foreground" />
            ) : (
              <Shield className="h-5 w-5 text-muted-foreground" />
            )}
          </div>
          <div className="min-w-0">
            <h2 className="text-lg font-semibold leading-tight">{roleLabel(role.name)}</h2>
            <p className="text-sm text-muted-foreground">
              {owner ? ta("editor.ownerBody") : role.description || ta("roles.noDescription")}
            </p>
          </div>
        </div>

        <dl className="grid grid-cols-2 gap-3 text-sm">
          <div>
            <dt className="mb-0.5 text-xs text-muted-foreground">{labels.column_apps}</dt>
            <dd>{appsLabel(role)}</dd>
          </div>
          <div>
            <dt className="mb-0.5 text-xs text-muted-foreground">{labels.column_people}</dt>
            <dd>{ta("editor.holdersCount", { count: role.holder_count ?? 0 })}</dd>
          </div>
        </dl>

        {!owner ? (
          <div>
            <p className="mb-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">
              {ta("roles.levels")}
            </p>
            <ul className="divide-y rounded-md border text-sm">
              {ACCESS_MODULES.map((m) => {
                const level = access.level(m.key, levels[m.key]);
                const inPlan = isAccessModuleInPlan(m.key, plan?.modules ?? null);
                return (
                  <li key={m.key} className="flex items-center justify-between gap-2 px-3 py-1.5">
                    <span>{access.module(m.key)}</span>
                    <span className="flex items-center gap-2">
                      {!inPlan && level ? (
                        <Badge variant="secondary" className="text-[11px]">
                          {ta("editor.notInPlan", { plan: plan?.name ?? "" })}
                        </Badge>
                      ) : null}
                      <span className={level ? "font-medium" : "text-muted-foreground"}>
                        {level ?? "—"}
                      </span>
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
        ) : null}

        <div className="border-t pt-3">
          <Button size="sm" variant={owner || !canManage ? "outline" : "default"} asChild>
            <Link href={editorHref(role)}>
              <Pencil className="mr-1.5 h-3.5 w-3.5" />
              {owner || !canManage ? ta("roles.open") : ta("roles.edit")}
            </Link>
          </Button>
        </div>
      </div>
    );
  };

  return (
    <TableNavigationProvider navigate={navigate}>
      <section className="dt-list-view flex min-w-0 flex-col overflow-hidden rounded-lg border bg-background">
        <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b px-3 py-2.5 md:px-4">
          <div className="flex items-baseline gap-2">
            <h2 className="text-lg font-semibold tracking-tight">{labels.title}</h2>
            <span className="text-xs tabular-nums text-muted-foreground">{page.totalCount}</span>
          </div>
          {canManage ? (
            <Button size="sm" asChild>
              <Link
                href={{
                  pathname: "/dashboard/organization/users/roles/[roleId]",
                  params: { roleId: "nowa" },
                }}
              >
                <Plus className="mr-1.5 size-3.5" />
                {t("createButton")}
              </Link>
            </Button>
          ) : null}
        </header>
        <div className="dt-list-filter-row">
          <FilterBar
            parsers={roleParsers}
            fields={fields}
            resetOnChange={["strona", "selected"]}
            shallow
            order={order}
            search={{ label: labels.search, placeholder: labels.search }}
          />
        </div>
        <div className="flex min-h-0 min-w-0 flex-1">
          <ListPane
            rows={page.rows}
            totalCount={page.totalCount}
            page={page.page}
            size={state.wierszy}
            sizes={ROLE_PAGE_SIZES}
            selected={state.selected}
            rowKey={(row) => row.id}
            rowHref={rowHref}
            pageHref={(strona) => href({ strona, selected: null })}
            sizeHref={(wierszy) =>
              href({ wierszy: wierszy as RoleState["wierszy"], strona: 1, selected: null })
            }
            set={set}
            layout={layout}
            widths={widths}
            cookie={cookie}
            onLayoutChange={setLayout}
            sortOf={(id) => (id === "people" ? sortOf("people") : undefined)}
            pinnedSort={sortOf("name")}
            identity={(row) => (
              <>
                <span className="flex size-7 shrink-0 items-center justify-center rounded-md border bg-muted/40">
                  {roleIcon(row)}
                </span>
                <span className="min-w-0">
                  <span
                    className="block truncate text-[13px] font-medium"
                    title={roleLabel(row.name)}
                  >
                    {roleLabel(row.name)}
                  </span>
                  {row.is_basic ? (
                    <span className="block truncate text-[11px] leading-4 font-normal text-muted-foreground">
                      {t("systemBadge")}
                    </span>
                  ) : null}
                </span>
              </>
            )}
            value={(row, id) =>
              id === "apps" ? (
                <span>{appsLabel(row)}</span>
              ) : id === "people" ? (
                <span className="tabular-nums">{row.holder_count ?? 0}</span>
              ) : (
                <span className="text-muted-foreground">
                  {isOwnerRole(row) ? ta("editor.ownerBody") : row.description || "—"}
                </span>
              )
            }
            labels={labels}
            empty={filtered ? labels.empty : t("noRoles")}
            onPreview={preview}
          />
          {state.selected ? (
            <ListSidePanel
              titleId="org-role-panel-title"
              title={selected ? roleLabel(selected.name) : labels.notFound}
              backLabel={labels.title}
              closeLabel={labels.close}
              onClose={() => preview(null)}
            >
              {selected ? (
                <div className="p-5">{renderDetail(selected)}</div>
              ) : (
                <p className="p-8 text-center text-sm text-muted-foreground">{labels.notFound}</p>
              )}
            </ListSidePanel>
          ) : null}
        </div>
      </section>
    </TableNavigationProvider>
  );
}
