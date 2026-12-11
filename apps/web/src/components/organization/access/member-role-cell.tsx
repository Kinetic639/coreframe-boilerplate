"use client";

import { useTranslations } from "next-intl";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useChangeMemberOrgRoleMutation } from "@/hooks/queries/organization";
import { useRoleDisplayName } from "@/hooks/use-role-display-name";
import type { OrgMember, OrgRole } from "@/server/services/organization.service";
import { givableRoles } from "./role-access";

interface MemberRoleCellProps {
  member: OrgMember;
  roles: OrgRole[];
  canManage: boolean;
  /** The person's name, for the control's accessible name. */
  name: string;
}

/**
 * The members list's role column: the person's organization-wide role, which
 * people with members.manage change in place. Branch roles show as "+N".
 */
export function MemberRoleCell({ member, roles, canManage, name }: MemberRoleCellProps) {
  const t = useTranslations("modules.organizationManagement.access");
  const roleLabel = useRoleDisplayName();
  const change = useChangeMemberOrgRoleMutation();

  const orgRoles = member.roles.filter((r) => r.scope === "org");
  const owner = orgRoles.some((r) => r.name === "org_owner");
  const current = orgRoles.find((r) => r.name !== "org_owner" && r.name !== "org_member") ?? null;
  const branchCount = new Set(
    member.roles.filter((r) => r.scope === "branch").map((r) => r.scope_id)
  ).size;
  const extra =
    branchCount > 0 ? (
      <span className="ml-1.5 shrink-0 text-xs text-muted-foreground">
        {t("member.inBranches", { count: branchCount })}
      </span>
    ) : null;

  if (owner) {
    return (
      <span className="flex items-center text-[13px] font-medium">
        {roleLabel("org_owner")}
        {extra}
      </span>
    );
  }
  if (!canManage) {
    return (
      <span className="flex items-center text-[13px]">
        {current ? roleLabel(current.name) : <span className="text-muted-foreground">—</span>}
        {extra}
      </span>
    );
  }
  return (
    <span
      className="flex min-w-0 items-center"
      // The row opens the side panel; choosing a role must not.
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <Select
        value={current?.id ?? ""}
        disabled={change.isPending}
        onValueChange={(roleId) => change.mutate({ userId: member.user_id, roleId })}
      >
        <SelectTrigger
          className="h-7 min-w-0 max-w-[180px] text-[13px]"
          aria-label={t("member.orgRoleLabel", { name })}
        >
          <SelectValue placeholder={t("member.noOrgRole")} />
        </SelectTrigger>
        <SelectContent>
          {givableRoles(roles).map((r) => (
            <SelectItem key={r.id} value={r.id}>
              {roleLabel(r.name)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {extra}
    </span>
  );
}
