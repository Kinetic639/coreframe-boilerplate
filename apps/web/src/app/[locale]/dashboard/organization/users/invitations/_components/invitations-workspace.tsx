"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useQueryStates } from "nuqs";
import { useTranslations } from "next-intl";
import { useRoleDisplayName } from "@/hooks/use-role-display-name";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Mail, X, RefreshCw, Plus } from "lucide-react";
import { FilterBar, type FilterField } from "@/components/data-table/filter-bar";
import type { ColumnLayout, ColumnSet, ColumnWidths } from "@/components/data-table/columns";
import { TableNavigationProvider } from "@/components/data-table/table-navigation";
import { ListPane, ListSidePanel } from "@/components/data-table/list-pane";
import { useListKeys } from "@/components/data-table/use-list-keys";
import {
  useInvitationsQuery,
  useCancelInvitationMutation,
  useResendInvitationMutation,
  useRolesQuery,
  useBranchesQuery,
  useInvitationsRealtimeSync,
} from "@/hooks/queries/organization";
import { useAppStoreV2 } from "@/lib/stores/v2/app-store";
import type { OrgInvitation, OrgRole, OrgBranch } from "@/server/services/organization.service";
import {
  invitationHref,
  invitationPage,
  invitationParsers,
  invitedName,
  INVITATION_PAGE_SIZES,
  INVITATION_STATUSES,
  type InvitationState,
} from "./invitations-state";
import { formatDate } from "@/lib/date-time/format";
import { InviteDialog } from "@/components/organization/access/invite-dialog";
import type { PlanInfo } from "@/components/organization/access/role-editor";

const STATUS_VARIANT: Record<string, "default" | "secondary" | "destructive" | "outline"> = {
  pending: "outline",
  accepted: "default",
  cancelled: "secondary",
  expired: "destructive",
  declined: "secondary",
};

interface InvitationsWorkspaceProps {
  initialInvitations: OrgInvitation[];
  initialRoles: OrgRole[];
  initialBranches: OrgBranch[];
  plan: PlanInfo | null;
  path: string;
  set: ColumnSet<string>;
  layout: ColumnLayout;
  widths: ColumnWidths;
  cookie: string;
  labels: Record<string, string>;
  canCreate: boolean;
  canCancel: boolean;
}

/**
 * The invitations: all of them, filtered by status, sorted and paged by the
 * address, kept live by the realtime sync, with the open one beside the list.
 */
export function InvitationsWorkspace({
  initialInvitations,
  initialRoles,
  initialBranches,
  plan,
  path,
  set,
  layout: savedLayout,
  widths,
  cookie,
  labels,
  canCreate,
  canCancel,
}: InvitationsWorkspaceProps) {
  const t = useTranslations("adminInvitations");
  const roleLabel = useRoleDisplayName();
  const roleSummary = (inv: OrgInvitation) =>
    inv.role_names?.length ? inv.role_names.map(roleLabel).join(", ") : inv.role_summary;

  const activeOrgId = useAppStoreV2((s) => s.activeOrgId);
  useInvitationsRealtimeSync(activeOrgId);

  const [state] = useQueryStates(invitationParsers);
  const invitations = useInvitationsQuery(initialInvitations);
  const all = useMemo(() => invitations.data ?? [], [invitations.data]);
  const page = useMemo(() => invitationPage(all, state), [all, state]);
  const [layout, setLayout] = useState(savedLayout);

  const navigate = useCallback((href: string) => {
    window.history.pushState(null, "", href);
  }, []);
  const href = useCallback(
    (patch: Partial<InvitationState>) => invitationHref(path, state, patch),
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

  const { data: roles } = useRolesQuery(initialRoles);
  const { data: branches } = useBranchesQuery(initialBranches);

  const cancelMutation = useCancelInvitationMutation();
  const resendMutation = useResendInvitationMutation();

  const isPending = cancelMutation.isPending || resendMutation.isPending;

  const [showInviteDialog, setShowInviteDialog] = useState(false);

  const handleCancel = (inv: OrgInvitation) => {
    cancelMutation.mutate({ invitationId: inv.id }, undefined);
  };

  const handleResend = (inv: OrgInvitation) => {
    resendMutation.mutate({ invitationId: inv.id }, undefined);
  };

  const statusLabel = (status: string) =>
    t.has(`statusLabels.${status}` as Parameters<typeof t>[0])
      ? t(`statusLabels.${status}` as Parameters<typeof t>[0])
      : status;
  const statusBadge = (row: OrgInvitation) => (
    <Badge variant={STATUS_VARIANT[row.status] ?? "outline"} className="font-normal">
      {statusLabel(row.status)}
    </Badge>
  );
  const fields: FilterField[] = [
    {
      kind: "list",
      id: "status",
      label: t("filters.status"),
      options: INVITATION_STATUSES.map((value) => ({ value, label: statusLabel(value) })),
    },
  ];
  const order = ["invitation", ...layout.map((column) => column.id)];
  const sortOf = (field: InvitationState["sort"]) => ({
    href: href({
      sort: field,
      direction: state.sort === field && state.direction === "asc" ? "desc" : "asc",
      strona: 1,
      selected: null,
    }),
    direction: state.sort === field ? state.direction : null,
  });
  const rowHref = (row: OrgInvitation) =>
    href({ selected: state.selected === row.id ? null : row.id });
  const day = (value: string | null) =>
    value ? (
      <span className="text-xs text-muted-foreground">{formatDate(value, labels.locale)}</span>
    ) : (
      "—"
    );
  const selected =
    all.find((invitation) => invitation.id === state.selected && !invitation.deleted_at) ?? null;
  const filtered = !!(state.q || state.status.length);

  const renderDetail = (inv: OrgInvitation) => (
    <div className="space-y-5">
      <div className="flex items-start gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md border">
          <Mail className="h-5 w-5 text-muted-foreground" />
        </div>
        <div className="min-w-0">
          <h2 className="text-lg font-semibold leading-tight break-all">{inv.email}</h2>
          <Badge
            variant={STATUS_VARIANT[inv.status] ?? "outline"}
            className="mt-1 text-xs capitalize"
          >
            {t(`statusLabels.${inv.status}` as Parameters<typeof t>[0]) ?? inv.status}
          </Badge>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 text-sm">
        <div>
          <p className="mb-0.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">
            {t("detail.expires")}
          </p>
          <span>{inv.expires_at ? formatDate(inv.expires_at) : "—"}</span>
        </div>
        <div>
          <p className="mb-0.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">
            {t("detail.created")}
          </p>
          <span>{inv.created_at ? formatDate(inv.created_at) : "—"}</span>
        </div>
        <div className="col-span-2">
          <p className="mb-0.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">
            {t("detail.roles")}
          </p>
          <span className="text-sm">
            {roleSummary(inv) ?? (
              <span className="text-muted-foreground text-xs">{t("detail.noRoles")}</span>
            )}
          </span>
        </div>
        <div className="col-span-2">
          <p className="mb-0.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">
            {t("detail.id")}
          </p>
          <span className="break-all font-mono text-xs text-muted-foreground">{inv.id}</span>
        </div>
      </div>

      {inv.status === "pending" && (canCreate || canCancel) && (
        <div className="flex gap-2 border-t pt-3">
          {canCreate && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => handleResend(inv)}
              disabled={isPending}
            >
              <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
              {t("actions.resend")}
            </Button>
          )}
          {canCancel && (
            <Button
              size="sm"
              variant="outline"
              className="text-destructive hover:text-destructive"
              onClick={() => handleCancel(inv)}
              disabled={isPending}
            >
              <X className="mr-1.5 h-3.5 w-3.5" />
              {t("actions.cancel")}
            </Button>
          )}
        </div>
      )}
    </div>
  );

  return (
    <TableNavigationProvider navigate={navigate}>
      <section className="dt-list-view flex min-w-0 flex-col overflow-hidden rounded-lg border bg-background">
        <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b px-3 py-2.5 md:px-4">
          <div className="flex items-baseline gap-2">
            <h2 className="text-lg font-semibold tracking-tight">{labels.title}</h2>
            <span className="text-xs tabular-nums text-muted-foreground">{page.totalCount}</span>
          </div>
          {canCreate ? (
            <Button
              size="sm"
              onClick={() => {
                setShowInviteDialog(true);
              }}
            >
              <Plus className="mr-1.5 size-3.5" />
              {t("inviteMemberButton")}
            </Button>
          ) : null}
        </header>
        <div className="dt-list-filter-row">
          <FilterBar
            parsers={invitationParsers}
            fields={fields}
            resetOnChange={["strona", "selected"]}
            shallow
            pending={invitations.isFetching}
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
            sizes={INVITATION_PAGE_SIZES}
            selected={state.selected}
            rowKey={(row) => row.id}
            rowHref={rowHref}
            pageHref={(strona) => href({ strona, selected: null })}
            sizeHref={(wierszy) =>
              href({ wierszy: wierszy as InvitationState["wierszy"], strona: 1, selected: null })
            }
            set={set}
            layout={layout}
            widths={widths}
            cookie={cookie}
            onLayoutChange={setLayout}
            sortOf={(id) =>
              id === "status" || id === "created_at" || id === "expires_at" ? sortOf(id) : undefined
            }
            pinnedSort={sortOf("email")}
            identity={(row) => (
              <>
                <span className="flex size-7 shrink-0 items-center justify-center rounded-md border bg-muted/40">
                  <Mail className="size-3.5 text-muted-foreground" />
                </span>
                <span className="min-w-0">
                  <span className="block truncate text-[13px] font-medium" title={row.email}>
                    {row.email}
                  </span>
                  {invitedName(row) ? (
                    <span className="block truncate text-[11px] leading-4 font-normal text-muted-foreground">
                      {invitedName(row)}
                    </span>
                  ) : null}
                </span>
              </>
            )}
            value={(row, id) =>
              id === "status" ? (
                statusBadge(row)
              ) : id === "roles" ? (
                <span className="text-muted-foreground">{roleSummary(row) || "—"}</span>
              ) : id === "created_at" ? (
                day(row.created_at)
              ) : (
                day(row.expires_at)
              )
            }
            badge={statusBadge}
            labels={labels}
            empty={filtered ? labels.empty : labels.emptyAll}
            loading={invitations.isPending}
            error={invitations.isError ? invitations.error.message : null}
            onRetry={() => void invitations.refetch()}
            onPreview={preview}
          />
          {state.selected ? (
            <ListSidePanel
              titleId="org-invitation-panel-title"
              title={selected?.email ?? labels.notFound}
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

      <InviteDialog
        open={showInviteDialog}
        onOpenChange={setShowInviteDialog}
        roles={roles}
        branches={branches}
        plan={plan}
      />
    </TableNavigationProvider>
  );
}
