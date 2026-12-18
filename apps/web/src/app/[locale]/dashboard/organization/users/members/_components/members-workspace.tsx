"use client";

import { WithPlatformAdminBadge } from "@/components/v2/platform-admin/platform-admin-badge";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useQueryStates } from "nuqs";
import { useTranslations } from "next-intl";
import { useRoleDisplayName } from "@/hooks/use-role-display-name";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { AvatarPreview } from "@/components/primitives/avatar";
import { UserCheck, UserX, Trash2, Briefcase, ExternalLink, UserPlus } from "lucide-react";
import { toast } from "react-toastify";
import { Link } from "@/i18n/navigation";
import { FilterBar, type FilterField } from "@/components/data-table/filter-bar";
import type { ColumnLayout, ColumnSet, ColumnWidths } from "@/components/data-table/columns";
import { TableNavigationProvider } from "@/components/data-table/table-navigation";
import { ListPane, ListSidePanel } from "@/components/data-table/list-pane";
import { useListKeys } from "@/components/data-table/use-list-keys";
import {
  useMembersQuery,
  usePositionsQuery,
  useAssignmentsQuery,
  useRolesQuery,
  useBranchesQuery,
  useUpdateMemberStatusMutation,
  useRemoveMemberMutation,
  useAssignPositionMutation,
  useRemovePositionAssignmentMutation,
  useMembersRealtimeSync,
} from "@/hooks/queries/organization";
import { useAppStoreV2 } from "@/lib/stores/v2/app-store";
import type {
  OrgMember,
  OrgPosition,
  OrgPositionAssignment,
  OrgRole,
  OrgBranch,
} from "@/server/services/organization.service";
import {
  memberHref,
  memberName,
  memberPage,
  memberParsers,
  positionsByUser,
  MEMBER_PAGE_SIZES,
  MEMBER_STATUSES,
  type MemberState,
} from "./members-state";
import { formatDate } from "@/lib/date-time/format";
import { MemberAccessPanel } from "@/components/organization/access/member-access-panel";
import { InviteDialog } from "@/components/organization/access/invite-dialog";
import { MemberRoleCell } from "@/components/organization/access/member-role-cell";
import type { PlanInfo } from "@/components/organization/access/role-editor";

interface MembersWorkspaceProps {
  initialMembers: OrgMember[];
  initialPositions: OrgPosition[];
  initialAssignments: OrgPositionAssignment[];
  initialRoles: OrgRole[];
  initialBranches: OrgBranch[];
  path: string;
  set: ColumnSet<string>;
  layout: ColumnLayout;
  widths: ColumnWidths;
  cookie: string;
  labels: Record<string, string>;
  canManage: boolean;
  canInvite: boolean;
  plan: PlanInfo | null;
  viewerIsOwner: boolean;
  viewerId: string | null;
  orgName: string;
}

/**
 * The members: all of them, filtered, sorted and paged by the address, kept
 * live by the realtime sync, with the open one (and its roles and position)
 * beside the list.
 */
export function MembersWorkspace({
  initialMembers,
  initialPositions,
  initialAssignments,
  initialRoles,
  initialBranches,
  path,
  set,
  layout: savedLayout,
  widths,
  cookie,
  labels,
  canManage,
  canInvite,
  plan,
  viewerIsOwner,
  viewerId,
  orgName,
}: MembersWorkspaceProps) {
  const t = useTranslations("modules.organizationManagement.members");
  const roleLabel = useRoleDisplayName();
  const activeOrgId = useAppStoreV2((s) => s.activeOrgId);
  useMembersRealtimeSync(activeOrgId);

  const [state] = useQueryStates(memberParsers);
  const members = useMembersQuery(initialMembers);
  const { data: positions } = usePositionsQuery(initialPositions);
  const { data: assignments } = useAssignmentsQuery(initialAssignments);
  const { data: availableRoles } = useRolesQuery(initialRoles);
  const { data: branches } = useBranchesQuery(initialBranches);

  const all = useMemo(() => members.data ?? [], [members.data]);
  const positionByUser = useMemo(() => positionsByUser(assignments), [assignments]);
  const branchNameMap = useMemo(() => new Map(branches.map((b) => [b.id, b.name])), [branches]);
  const page = useMemo(() => memberPage(all, state, positionByUser), [all, state, positionByUser]);
  const [layout, setLayout] = useState(savedLayout);

  const navigate = useCallback((href: string) => {
    window.history.pushState(null, "", href);
  }, []);
  const href = useCallback(
    (patch: Partial<MemberState>) => memberHref(path, state, patch),
    [path, state]
  );
  const preview = useCallback(
    (selected: string | null) => navigate(href({ selected })),
    [navigate, href]
  );
  const keys = useMemo(() => page.rows.map((row) => row.user_id), [page.rows]);
  useListKeys(keys, state.selected, preview);
  useEffect(() => {
    if (state.strona !== page.page) {
      window.history.replaceState(null, "", href({ strona: page.page }));
    }
  }, [href, page.page, state.strona]);

  const statusMutation = useUpdateMemberStatusMutation();
  const removeMutation = useRemoveMemberMutation();
  const assignPositionMutation = useAssignPositionMutation();
  const removePositionMutation = useRemovePositionAssignmentMutation();

  const isPending =
    statusMutation.isPending ||
    removeMutation.isPending ||
    assignPositionMutation.isPending ||
    removePositionMutation.isPending;

  // ── Dialog state ─────────────────────────────────────────────────────────────
  const [assignPositionMember, setAssignPositionMember] = useState<OrgMember | null>(null);
  const [selectedPositionId, setSelectedPositionId] = useState("");
  const [inviteOpen, setInviteOpen] = useState(false);

  // ── Status toggle ─────────────────────────────────────────────────────────────
  const handleStatusToggle = (member: OrgMember) => {
    const newStatus = member.status === "active" ? "inactive" : "active";
    statusMutation.mutate(
      { userId: member.user_id, status: newStatus },
      {
        onSuccess: () => {
          toast.success(newStatus === "active" ? t("toasts.activated") : t("toasts.deactivated"));
        },
      }
    );
  };

  const handleRemove = (member: OrgMember) => {
    if (!window.confirm(labels.confirmRemove.replace("{name}", memberName(member)))) return;
    removeMutation.mutate(
      { userId: member.user_id },
      { onSuccess: () => state.selected === member.user_id && preview(null) }
    );
  };

  // ── Position dialog ───────────────────────────────────────────────────────────
  const openAssignPosition = (member: OrgMember) => {
    setSelectedPositionId(positionByUser.get(member.user_id)?.position_id ?? "");
    setAssignPositionMember(member);
  };

  const handleAssignPosition = async () => {
    if (!assignPositionMember) return;
    const existing = positionByUser.get(assignPositionMember.user_id);
    if (existing && existing.position_id === selectedPositionId) {
      setAssignPositionMember(null);
      return;
    }
    try {
      if (existing) await removePositionMutation.mutateAsync({ assignmentId: existing.id });
      if (selectedPositionId) {
        await assignPositionMutation.mutateAsync({
          userId: assignPositionMember.user_id,
          positionId: selectedPositionId,
        });
        toast.success(t("toasts.positionAssigned"));
      } else {
        toast.success(t("toasts.positionRemoved"));
      }
      setAssignPositionMember(null);
    } catch {
      setAssignPositionMember(null);
    }
  };

  // ── Helpers ───────────────────────────────────────────────────────────────────
  const getInitials = (m: OrgMember) => {
    if (m.user_first_name && m.user_last_name)
      return `${m.user_first_name[0]}${m.user_last_name[0]}`.toUpperCase();
    return (m.user_email ?? "?")[0].toUpperCase();
  };

  const displayName = (m: OrgMember) =>
    m.user_first_name || m.user_last_name
      ? `${m.user_first_name ?? ""} ${m.user_last_name ?? ""}`.trim()
      : (m.user_email ?? t("unknown"));

  const statusBadge = (member: OrgMember) => (
    <Badge variant={member.status === "active" ? "default" : "secondary"} className="text-xs">
      {member.status === "active" ? t("statusOptions.active") : t("statusOptions.inactive")}
    </Badge>
  );
  const avatar = (member: OrgMember, size: string) => (
    <WithPlatformAdminBadge userId={member.user_id}>
      <Avatar aria-hidden="true" className={`${size} shrink-0`}>
        <AvatarImage src={member.user_avatar_url ?? undefined} />
        <AvatarFallback className="text-xs">{getInitials(member)}</AvatarFallback>
      </Avatar>
    </WithPlatformAdminBadge>
  );
  const dash = <span className="text-xs text-muted-foreground">—</span>;

  const fields: FilterField[] = [
    {
      kind: "list",
      id: "status",
      label: t("filters.status"),
      options: MEMBER_STATUSES.map((value) => ({
        value,
        label: value === "active" ? t("statusOptions.active") : t("statusOptions.inactive"),
      })),
    },
    {
      kind: "list",
      id: "rola",
      label: labels.column_roles,
      options: availableRoles
        .filter((role) => !role.deleted_at)
        .map((role) => ({
          value: role.id,
          label: `${roleLabel(role.name)} (${all.filter((m) => m.roles.some((r) => r.id === role.id)).length})`,
        })),
    },
    {
      kind: "list",
      id: "oddzial",
      label: labels.column_branches,
      options: branches.filter((b) => !b.deleted_at).map((b) => ({ value: b.id, label: b.name })),
    },
    {
      kind: "list",
      id: "stanowisko",
      label: labels.column_position,
      options: positions.map((position) => ({ value: position.id, label: position.name })),
    },
  ];
  const sortOf = (field: MemberState["sort"]) => ({
    href: href({
      sort: field,
      direction: state.sort === field && state.direction === "asc" ? "desc" : "asc",
      strona: 1,
      selected: null,
    }),
    direction: state.sort === field ? state.direction : null,
  });
  const rowHref = (row: OrgMember) =>
    href({ selected: state.selected === row.user_id ? null : row.user_id });
  const filtered =
    Boolean(state.q) ||
    state.status.length + state.rola.length + state.stanowisko.length + state.oddzial.length > 0;
  const selected = all.find((member) => member.user_id === state.selected) ?? null;
  const selectedPosition = selected ? positionByUser.get(selected.user_id) : undefined;

  const value = (row: OrgMember, id: string) => {
    if (id === "status") return statusBadge(row);
    if (id === "roles") {
      return (
        <MemberRoleCell
          member={row}
          roles={availableRoles}
          canManage={canManage && row.status === "active"}
          name={displayName(row)}
        />
      );
    }
    if (id === "branches") {
      const names = [
        ...new Set(
          row.roles
            .filter((r) => r.scope === "branch")
            .map((r) => branchNameMap.get(r.scope_id))
            .filter((n): n is string => Boolean(n))
        ),
      ];
      const everywhere = row.roles.some((r) => r.scope === "org");
      if (!everywhere && !names.length) return dash;
      return (
        <span className="truncate text-xs text-muted-foreground">
          {everywhere ? labels.allBranches : names.join(", ")}
          {everywhere && names.length ? ` + ${names.join(", ")}` : ""}
        </span>
      );
    }
    if (id === "position") {
      const name = positionByUser.get(row.user_id)?.position_name;
      return name ? (
        <Badge variant="outline" className="gap-1 py-0 text-xs">
          <Briefcase className="size-2.5" />
          {name}
        </Badge>
      ) : (
        dash
      );
    }
    return row.joined_at ? (
      <span className="text-xs text-muted-foreground">
        {formatDate(row.joined_at, labels.locale)}
      </span>
    ) : (
      dash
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
          {canInvite ? (
            <Button size="sm" onClick={() => setInviteOpen(true)}>
              <UserPlus className="mr-1.5 size-3.5" aria-hidden />
              {labels.invite}
            </Button>
          ) : null}
        </header>
        <div className="dt-list-filter-row">
          <FilterBar
            parsers={memberParsers}
            fields={fields}
            resetOnChange={["strona", "selected"]}
            shallow
            pending={members.isFetching}
            search={{ label: labels.search, placeholder: labels.search }}
          />
        </div>
        <div className="flex min-h-0 min-w-0 flex-1">
          <ListPane
            rows={page.rows}
            totalCount={page.totalCount}
            page={page.page}
            size={state.wierszy}
            sizes={MEMBER_PAGE_SIZES}
            selected={state.selected}
            rowKey={(row) => row.user_id}
            rowHref={rowHref}
            pageHref={(strona) => href({ strona, selected: null })}
            sizeHref={(wierszy) =>
              href({ wierszy: wierszy as MemberState["wierszy"], strona: 1, selected: null })
            }
            set={set}
            layout={layout}
            widths={widths}
            cookie={cookie}
            onLayoutChange={setLayout}
            sortOf={(id) =>
              id === "status"
                ? sortOf("status")
                : id === "joined_at"
                  ? sortOf("joined_at")
                  : undefined
            }
            pinnedSort={sortOf("name")}
            identity={(row) => (
              <>
                {avatar(row, "size-7")}
                <span className="min-w-0">
                  <span className="block truncate text-[13px] font-medium" title={displayName(row)}>
                    {displayName(row)}
                  </span>
                  {row.user_first_name || row.user_last_name ? (
                    <span className="block truncate text-xs text-muted-foreground">
                      {row.user_email}
                    </span>
                  ) : null}
                </span>
              </>
            )}
            value={value}
            badge={statusBadge}
            labels={labels}
            empty={filtered ? labels.empty : labels.emptyAll}
            onPreview={preview}
          />
          {state.selected ? (
            <ListSidePanel
              titleId="org-member-panel-title"
              title={selected ? displayName(selected) : labels.notFound}
              backLabel={labels.title}
              closeLabel={labels.close}
              onClose={() => preview(null)}
            >
              {selected ? (
                <div className="space-y-5 p-5">
                  <div className="flex items-start gap-3">
                    <AvatarPreview src={selected.user_avatar_url} name={displayName(selected)}>
                      {avatar(selected, "size-10")}
                    </AvatarPreview>
                    <div className="min-w-0">
                      <h3
                        className="break-words text-lg font-semibold leading-tight [overflow-wrap:anywhere]"
                        title={displayName(selected)}
                      >
                        {displayName(selected)}
                      </h3>
                      <p className="truncate text-sm text-muted-foreground">
                        {selected.user_email}
                      </p>
                    </div>
                  </div>

                  <dl className="grid grid-cols-2 gap-3 text-sm">
                    <div>
                      <dt className="mb-0.5 text-xs text-muted-foreground">{t("detail.status")}</dt>
                      <dd>{statusBadge(selected)}</dd>
                    </div>
                    <div>
                      <dt className="mb-0.5 text-xs text-muted-foreground">{t("detail.joined")}</dt>
                      <dd>
                        {selected.joined_at ? formatDate(selected.joined_at, labels.locale) : "—"}
                      </dd>
                    </div>
                    <div>
                      <dt className="mb-0.5 text-xs text-muted-foreground">
                        {t("detail.position")}
                      </dt>
                      <dd>
                        {selectedPosition?.position_name ? (
                          <Badge variant="outline" className="gap-1 py-0 text-xs">
                            <Briefcase className="size-2.5" />
                            {selectedPosition.position_name}
                          </Badge>
                        ) : (
                          <span className="text-xs text-muted-foreground">
                            {t("detail.noPosition")}
                          </span>
                        )}
                      </dd>
                    </div>
                    <div>
                      <dt className="mb-0.5 text-xs text-muted-foreground">{t("detail.email")}</dt>
                      <dd className="break-all text-xs">{selected.user_email}</dd>
                    </div>
                  </dl>

                  <div className="border-t pt-4">
                    <MemberAccessPanel
                      key={selected.user_id}
                      userId={selected.user_id}
                      memberName={displayName(selected)}
                      roles={availableRoles}
                      branches={branches}
                      plan={plan}
                      canManage={canManage}
                      viewerIsOwner={viewerIsOwner}
                      viewerId={viewerId}
                      orgName={orgName}
                      candidates={all
                        .filter((m) => m.status === "active")
                        .map((m) => ({ userId: m.user_id, name: displayName(m) }))}
                    />
                  </div>

                  <div className="border-t pt-3">
                    <Link
                      href={{
                        pathname: "/dashboard/organization/users/members/[memberId]",
                        params: { memberId: selected.user_id },
                      }}
                      className="inline-flex items-center gap-1.5 text-sm text-primary hover:underline"
                    >
                      <ExternalLink className="size-3.5" />
                      {t("detail.viewDetails")}
                    </Link>
                  </div>

                  {canManage ? (
                    <div className="flex flex-wrap gap-2 border-t pt-3">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => handleStatusToggle(selected)}
                        disabled={isPending}
                      >
                        {selected.status === "active" ? (
                          <>
                            <UserX className="mr-1.5 size-3.5" />
                            {t("actions.deactivate")}
                          </>
                        ) : (
                          <>
                            <UserCheck className="mr-1.5 size-3.5" />
                            {t("actions.activate")}
                          </>
                        )}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => openAssignPosition(selected)}
                        disabled={isPending}
                      >
                        <Briefcase className="mr-1.5 size-3.5" />
                        {selectedPosition
                          ? t("actions.changePosition")
                          : t("actions.assignPosition")}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        className="text-destructive hover:text-destructive"
                        onClick={() => handleRemove(selected)}
                        disabled={isPending}
                      >
                        <Trash2 className="mr-1.5 size-3.5" />
                        {t("actions.removeMember")}
                      </Button>
                    </div>
                  ) : null}
                </div>
              ) : (
                <p className="p-8 text-center text-sm text-muted-foreground">{labels.notFound}</p>
              )}
            </ListSidePanel>
          ) : null}
        </div>
      </section>

      <InviteDialog
        open={inviteOpen}
        onOpenChange={setInviteOpen}
        roles={availableRoles}
        branches={branches}
        plan={plan}
      />

      {/* Assign Position Dialog */}
      <Dialog
        open={assignPositionMember !== null}
        onOpenChange={(open) => !open && setAssignPositionMember(null)}
      >
        <DialogContent aria-describedby={undefined}>
          <DialogHeader>
            <DialogTitle>
              {positionByUser.get(assignPositionMember?.user_id ?? "")
                ? t("assignPositionDialog.titleChange")
                : t("assignPositionDialog.titleAssign")}
            </DialogTitle>
          </DialogHeader>
          <div className="py-2">
            <Select value={selectedPositionId} onValueChange={setSelectedPositionId}>
              <SelectTrigger>
                <SelectValue placeholder={t("assignPositionDialog.placeholder")} />
              </SelectTrigger>
              <SelectContent>
                {positions.map((pos) => (
                  <SelectItem key={pos.id} value={pos.id}>
                    {pos.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {positionByUser.get(assignPositionMember?.user_id ?? "") && (
              <p className="mt-2 text-xs text-muted-foreground">
                {t("assignPositionDialog.removeHint")}
              </p>
            )}
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setAssignPositionMember(null)}
              disabled={isPending}
            >
              {t("assignPositionDialog.cancel")}
            </Button>
            <Button onClick={handleAssignPosition} disabled={isPending}>
              {isPending ? t("assignPositionDialog.saving") : t("assignPositionDialog.save")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </TableNavigationProvider>
  );
}
