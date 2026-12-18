"use client";

import { WithPlatformAdminBadge } from "@/components/v2/platform-admin/platform-admin-badge";
import { useTranslations } from "next-intl";
import { ChevronLeft, Shield, UserCircle } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { AvatarPreview } from "@/components/primitives/avatar";
import { Link } from "@/i18n/navigation";
import { usePermissions } from "@/hooks/v2/use-permissions";
import { MEMBERS_MANAGE, MEMBERS_READ } from "@/lib/constants/permissions";
import { useBranchesQuery, useRolesQuery } from "@/hooks/queries/organization";
import type {
  OrgBranch,
  OrgMember,
  OrgMemberAccess,
  OrgRole,
} from "@/server/services/organization.service";
import { formatDate } from "@/lib/date-time/format";
import { MemberAccessPanel } from "@/components/organization/access/member-access-panel";
import type { PlanInfo } from "@/components/organization/access/role-editor";

interface MemberDetailClientProps {
  member: OrgMember;
  initialAccess: OrgMemberAccess;
  initialRoles: OrgRole[];
  initialBranches: OrgBranch[];
  plan?: PlanInfo | null;
  viewerIsOwner?: boolean;
  viewerId?: string | null;
  orgName?: string;
  candidates?: { userId: string; name: string }[];
}

/** One member: profile and access (roles per place, what they can do). */
export function MemberDetailClient({
  member,
  initialAccess,
  initialRoles,
  initialBranches,
  plan = null,
  viewerIsOwner = false,
  viewerId = null,
  orgName = "",
  candidates = [],
}: MemberDetailClientProps) {
  const t = useTranslations("modules.organizationManagement.access");
  const tm = useTranslations("modules.organizationManagement.members");
  const { can } = usePermissions();
  const { data: roles } = useRolesQuery(initialRoles);
  const { data: branches } = useBranchesQuery(initialBranches);

  const displayName =
    [member.user_first_name, member.user_last_name].filter(Boolean).join(" ") ||
    member.user_email ||
    "—";
  const initials =
    member.user_first_name && member.user_last_name
      ? `${member.user_first_name[0]}${member.user_last_name[0]}`.toUpperCase()
      : (member.user_email ?? "?")[0].toUpperCase();
  const status =
    member.status === "active" ? tm("statusOptions.active") : tm("statusOptions.inactive");

  if (!can(MEMBERS_READ)) {
    return <p className="py-8 text-center text-sm text-muted-foreground">{t("member.noRead")}</p>;
  }

  return (
    <div className="space-y-6">
      <Link
        href="/dashboard/organization/users/members"
        className="inline-flex items-center gap-1 text-sm text-muted-foreground transition-colors hover:text-foreground"
      >
        <ChevronLeft className="h-4 w-4" aria-hidden />
        {t("member.back")}
      </Link>

      <div className="flex min-w-0 items-center gap-4">
        <AvatarPreview src={member.user_avatar_url} name={displayName}>
          <WithPlatformAdminBadge userId={member.user_id}>
            <Avatar className="h-14 w-14">
              <AvatarImage src={member.user_avatar_url ?? undefined} />
              <AvatarFallback className="text-lg">{initials}</AvatarFallback>
            </Avatar>
          </WithPlatformAdminBadge>
        </AvatarPreview>
        <div className="min-w-0">
          <h2 className="truncate text-xl font-semibold" title={displayName}>
            {displayName}
          </h2>
          {member.user_email && member.user_first_name ? (
            <p className="truncate text-sm text-muted-foreground">{member.user_email}</p>
          ) : null}
          <Badge variant={member.status === "active" ? "default" : "secondary"} className="mt-1">
            {status}
          </Badge>
        </div>
      </div>

      <Tabs defaultValue="access">
        <TabsList>
          <TabsTrigger value="info">
            <UserCircle className="mr-1.5 h-4 w-4" aria-hidden />
            {t("member.profileTab")}
          </TabsTrigger>
          <TabsTrigger value="access">
            <Shield className="mr-1.5 h-4 w-4" aria-hidden />
            {t("member.accessTab")}
          </TabsTrigger>
        </TabsList>

        <TabsContent value="info" className="mt-4">
          <dl className="divide-y rounded-lg border">
            <div className="flex justify-between gap-4 px-4 py-3">
              <dt className="text-sm text-muted-foreground">{tm("detail.email")}</dt>
              <dd className="min-w-0 truncate text-sm font-medium">{member.user_email ?? "—"}</dd>
            </div>
            <div className="flex justify-between gap-4 px-4 py-3">
              <dt className="text-sm text-muted-foreground">{tm("detail.status")}</dt>
              <dd className="text-sm">{status}</dd>
            </div>
            <div className="flex justify-between gap-4 px-4 py-3">
              <dt className="text-sm text-muted-foreground">{tm("detail.joined")}</dt>
              <dd className="text-sm font-medium">
                {member.joined_at
                  ? formatDate(member.joined_at)
                  : member.created_at
                    ? formatDate(member.created_at)
                    : "—"}
              </dd>
            </div>
          </dl>
        </TabsContent>

        <TabsContent value="access" className="mt-4 max-w-2xl">
          <MemberAccessPanel
            userId={member.user_id}
            memberName={displayName}
            initialAccess={initialAccess}
            roles={roles}
            branches={branches}
            plan={plan}
            canManage={can(MEMBERS_MANAGE)}
            viewerIsOwner={viewerIsOwner}
            viewerId={viewerId}
            orgName={orgName}
            candidates={candidates}
          />
        </TabsContent>
      </Tabs>
    </div>
  );
}
