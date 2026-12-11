"use client";

import { useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { Plus, X } from "lucide-react";
import { ACCESS_MODULES } from "@repo/contracts/access-levels";
import { isAccessModuleInPlan, summarizeAccess } from "@repo/domain/access-levels";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import {
  useAssignRoleToUserMutation,
  useChangeMemberOrgRoleMutation,
  useMemberAccessQuery,
  useMemberEffectiveAccessQuery,
  useRemoveRoleFromUserMutation,
} from "@/hooks/queries/organization";
import { useRoleDisplayName } from "@/hooks/use-role-display-name";
import type {
  OrgBranch,
  OrgMemberAccess,
  OrgRole,
  OrgRoleAssignment,
} from "@/server/services/organization.service";
import { useAccessLabels } from "./use-access-labels";
import { givableRoles, roleAccess } from "./role-access";
import type { PlanInfo } from "./role-editor";
import { TransferOwnershipDialog } from "./transfer-ownership-dialog";

interface MemberAccessPanelProps {
  userId: string;
  memberName: string;
  initialAccess?: OrgMemberAccess | null;
  roles: OrgRole[];
  branches: OrgBranch[];
  plan: PlanInfo | null;
  canManage: boolean;
  /** The person looking is the owner: they may hand the organization over. */
  viewerIsOwner: boolean;
  viewerId: string | null;
  orgName: string;
  /** Other active members, for the ownership transfer. */
  candidates: { userId: string; name: string }[];
}

const ORG = "__org__";

/**
 * What a person has and why: their roles as "where: role" rows, then per
 * module the level they end up with and the role that gave it.
 */
export function MemberAccessPanel({
  userId,
  memberName,
  initialAccess,
  roles,
  branches,
  plan,
  canManage,
  viewerIsOwner,
  viewerId,
  orgName,
  candidates,
}: MemberAccessPanelProps) {
  const t = useTranslations("modules.organizationManagement.access");
  const labels = useAccessLabels();
  const roleLabel = useRoleDisplayName();

  const access = useMemberAccessQuery(userId, initialAccess ?? null);
  const effective = useMemberEffectiveAccessQuery(userId);
  const assign = useAssignRoleToUserMutation();
  const remove = useRemoveRoleFromUserMutation();
  const change = useChangeMemberOrgRoleMutation();
  const pending = assign.isPending || remove.isPending || change.isPending;

  const [adding, setAdding] = useState(false);
  const [addBranch, setAddBranch] = useState("");
  const [addRole, setAddRole] = useState("");
  const [scopeView, setScopeView] = useState<string>(ORG);
  const [transferOpen, setTransferOpen] = useState(false);

  const list = givableRoles(roles);
  const branchRoles = list.filter((r) => r.scope_type !== "org");
  const activeBranches = branches.filter((b) => !b.deleted_at);
  const branchName = new Map(activeBranches.map((b) => [b.id, b.name]));
  const roleById = new Map(roles.map((r) => [r.id, r]));

  const assignments = access.data?.assignments ?? [];
  const orgRows = assignments.filter((a) => a.scope === "org");
  const branchRows = assignments.filter((a) => a.scope === "branch");
  const isOwner = orgRows.some((a) => a.role_is_basic && a.role_name === "org_owner");
  const isSelf = viewerId === userId;
  const orgRole = orgRows.find((a) => !a.role_is_basic) ?? null;

  const scopeBranch = scopeView === ORG ? null : scopeView;
  const perms = useMemo(() => {
    const data = effective.data;
    if (!data) return null;
    return scopeBranch ? [...data.org, ...(data.branches[scopeBranch] ?? [])] : data.org;
  }, [effective.data, scopeBranch]);
  const summary = perms ? summarizeAccess(perms) : [];

  /** The role that gives the highest level of a module in the viewed place. */
  const sourceOf = (moduleKey: string, level: string | null) => {
    if (!level) return null;
    const mod = ACCESS_MODULES.find((m) => m.key === moduleKey);
    const rank = mod?.levels.find((l) => l.key === level)?.rank ?? 0;
    const applies = (a: OrgRoleAssignment) =>
      a.scope === "org" || (scopeBranch !== null && a.scope_id === scopeBranch);
    for (const a of assignments.filter(applies)) {
      const role = roleById.get(a.role_id);
      if (!role) continue;
      const given = roleAccess(role).access[moduleKey as keyof typeof role.access];
      const givenRank = mod?.levels.find((l) => l.key === given)?.rank ?? 0;
      if (givenRank >= rank) {
        return a.scope === "branch"
          ? `${roleLabel(a.role_name)} (${a.branch_name ?? branchName.get(a.scope_id) ?? ""})`
          : roleLabel(a.role_name);
      }
    }
    return null;
  };

  const addBranchAccess = () => {
    if (!addBranch || !addRole) return;
    assign.mutate(
      { userId, roleId: addRole, scope: "branch", scopeId: addBranch },
      {
        onSuccess: () => {
          setAdding(false);
          setAddBranch("");
          setAddRole("");
        },
      }
    );
  };

  if (access.isLoading) {
    return (
      <div className="grid gap-2" aria-busy="true">
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }

  return (
    <div className="grid gap-5">
      {isOwner ? (
        <div className="grid gap-3">
          <p className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-100">
            {t("member.ownerNote")}
          </p>
          {viewerIsOwner && isSelf ? (
            <Button
              variant="outline"
              size="sm"
              className="justify-self-start"
              onClick={() => setTransferOpen(true)}
            >
              {t("transfer.open")}
            </Button>
          ) : null}
        </div>
      ) : (
        <section className="grid gap-2" aria-labelledby={`roles-${userId}`}>
          <h3 id={`roles-${userId}`} className="text-sm font-semibold">
            {t("member.roles")}
          </h3>
          <div className="flex flex-wrap items-center gap-2 rounded-md border px-3 py-2">
            <span className="w-36 shrink-0 text-sm text-muted-foreground">
              {t("member.wholeOrg")}
            </span>
            {canManage ? (
              <Select
                value={orgRole?.role_id ?? ""}
                disabled={pending}
                onValueChange={(roleId) => change.mutate({ userId, roleId })}
              >
                <SelectTrigger
                  className="h-8 min-w-[180px] flex-1"
                  aria-label={t("member.orgRoleLabel", { name: memberName })}
                >
                  <SelectValue placeholder={t("member.noOrgRole")} />
                </SelectTrigger>
                <SelectContent>
                  {list.map((r) => (
                    <SelectItem key={r.id} value={r.id}>
                      {roleLabel(r.name)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : (
              <span className="text-sm font-medium">
                {orgRole ? roleLabel(orgRole.role_name) : t("member.noOrgRole")}
              </span>
            )}
            {canManage && orgRole ? (
              <Button
                variant="ghost"
                size="icon"
                className="size-8"
                aria-label={t("member.removeAccess", { place: t("member.wholeOrg") })}
                disabled={pending}
                onClick={() => remove.mutate({ userId, roleId: orgRole.role_id, scope: "org" })}
              >
                <X className="size-4" aria-hidden />
              </Button>
            ) : null}
          </div>
          {branchRows.map((a) => (
            <div key={a.id} className="flex items-center gap-2 rounded-md border px-3 py-2">
              <span className="w-36 shrink-0 text-sm text-muted-foreground">
                {t("member.branch", { name: a.branch_name ?? branchName.get(a.scope_id) ?? "" })}
              </span>
              <span className="flex-1 text-sm font-medium">{roleLabel(a.role_name)}</span>
              {canManage ? (
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-8"
                  aria-label={t("member.removeAccess", {
                    place: a.branch_name ?? branchName.get(a.scope_id) ?? "",
                  })}
                  disabled={pending}
                  onClick={() =>
                    remove.mutate({
                      userId,
                      roleId: a.role_id,
                      scope: "branch",
                      scopeId: a.scope_id,
                    })
                  }
                >
                  <X className="size-4" aria-hidden />
                </Button>
              ) : null}
            </div>
          ))}
          {canManage && activeBranches.length > 0 ? (
            adding ? (
              <div className="grid gap-2 rounded-md border border-dashed p-3 sm:grid-cols-[1fr_1fr_auto]">
                <div className="grid gap-1">
                  <Label htmlFor={`add-branch-${userId}`} className="text-xs">
                    {t("member.branchLabel")}
                  </Label>
                  <Select value={addBranch} onValueChange={setAddBranch}>
                    <SelectTrigger id={`add-branch-${userId}`} className="h-8">
                      <SelectValue placeholder={t("member.pickBranch")} />
                    </SelectTrigger>
                    <SelectContent>
                      {activeBranches.map((b) => (
                        <SelectItem key={b.id} value={b.id}>
                          {b.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="grid gap-1">
                  <Label htmlFor={`add-role-${userId}`} className="text-xs">
                    {t("member.roleLabel")}
                  </Label>
                  <Select value={addRole} onValueChange={setAddRole}>
                    <SelectTrigger id={`add-role-${userId}`} className="h-8">
                      <SelectValue placeholder={t("member.pickRole")} />
                    </SelectTrigger>
                    <SelectContent>
                      {branchRoles.map((r) => (
                        <SelectItem key={r.id} value={r.id}>
                          {roleLabel(r.name)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="flex items-end gap-2">
                  <Button
                    size="sm"
                    onClick={addBranchAccess}
                    disabled={!addBranch || !addRole || pending}
                  >
                    {t("member.add")}
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setAdding(false)}>
                    {t("common.cancel")}
                  </Button>
                </div>
              </div>
            ) : (
              <Button
                variant="link"
                size="sm"
                className="h-auto justify-self-start p-0"
                onClick={() => setAdding(true)}
              >
                <Plus className="mr-1 size-3.5" aria-hidden />
                {t("member.addBranch")}
              </Button>
            )
          ) : null}
        </section>
      )}

      <section className="grid gap-2" aria-labelledby={`can-${userId}`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 id={`can-${userId}`} className="text-sm font-semibold">
            {t("member.canTitle")}
          </h3>
          {activeBranches.length > 0 ? (
            <Select value={scopeView} onValueChange={setScopeView}>
              <SelectTrigger className="h-8 w-[200px]" aria-label={t("member.viewIn")}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ORG}>{t("member.wholeOrg")}</SelectItem>
                {activeBranches.map((b) => (
                  <SelectItem key={b.id} value={b.id}>
                    {t("member.branch", { name: b.name })}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : null}
        </div>
        {!perms ? (
          <Skeleton className="h-40 w-full" />
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b text-left text-xs text-muted-foreground">
                <th className="py-1.5 pr-2 font-medium">{t("editor.module")}</th>
                <th className="py-1.5 pr-2 font-medium">{t("member.level")}</th>
                <th className="py-1.5 font-medium">{t("member.source")}</th>
              </tr>
            </thead>
            <tbody>
              {summary.map((row) => {
                const inPlan = isAccessModuleInPlan(row.module, plan?.modules ?? null);
                const level = labels.level(row.module, row.level);
                return (
                  <tr key={row.module} className="border-b last:border-0">
                    <td className="py-1.5 pr-2">{labels.module(row.module)}</td>
                    <td
                      className={`py-1.5 pr-2 ${level ? "font-medium" : "text-muted-foreground"}`}
                    >
                      {isOwner ? t("member.everything") : (level ?? "—")}
                      {row.partial && !isOwner ? (
                        <span className="ml-1 text-xs font-normal text-muted-foreground">
                          {t("member.plus")}
                        </span>
                      ) : null}
                    </td>
                    <td className="py-1.5 text-xs text-muted-foreground">
                      {!inPlan
                        ? t("editor.notInPlan", { plan: plan?.name ?? "" })
                        : isOwner
                          ? t("member.ownerSource")
                          : (sourceOf(row.module, row.level) ?? (level ? "" : t("member.none")))}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        <p className="text-xs text-muted-foreground">{t("member.highestWins")}</p>
      </section>

      {viewerIsOwner && isSelf ? (
        <TransferOwnershipDialog
          open={transferOpen}
          onOpenChange={setTransferOpen}
          orgName={orgName}
          candidates={candidates.filter((c) => c.userId !== viewerId)}
        />
      ) : null}
    </div>
  );
}
