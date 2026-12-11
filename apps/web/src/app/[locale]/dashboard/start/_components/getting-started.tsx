import "server-only";
import { loadDashboardContextV2 } from "@/server/loaders/v2/load-dashboard-context.v2";
import { checkPermission } from "@/lib/utils/permissions";
import { MEMBERS_MANAGE } from "@/lib/constants/permissions";
import { createClient } from "@/utils/supabase/server";
import {
  OrgBillingService,
  OrgBranchesService,
  OrgInvitationsService,
  OrgMembersService,
  OrgProfileService,
} from "@/server/services/organization.service";
import { GettingStartedCard } from "@/components/organization/access/getting-started-card";

/**
 * "Pierwsze kroki" for whoever sets the organization up (people who manage
 * members). Steps the data can prove are ticked on their own.
 */
export async function GettingStarted() {
  const context = await loadDashboardContextV2();
  const orgId = context?.app.activeOrgId;
  if (!context || !orgId || !checkPermission(context.user.permissionSnapshot, MEMBERS_MANAGE)) {
    return null;
  }
  const supabase = await createClient();
  const [profile, branches, members, invitations, billing] = await Promise.all([
    OrgProfileService.getProfile(supabase, orgId),
    OrgBranchesService.listBranches(supabase, orgId),
    OrgMembersService.listMembers(supabase, orgId),
    OrgInvitationsService.listInvitations(supabase, orgId),
    OrgBillingService.getBillingOverview(supabase, orgId),
  ]);
  const p = profile.success ? profile.data : null;
  const done = {
    org: !!p && !!p.name && !!(p.logo_url || p.bio || p.website),
    branch: branches.success && branches.data.filter((b) => !b.deleted_at).length > 1,
    invite:
      (members.success && members.data.length > 1) ||
      (invitations.success && invitations.data.length > 0),
  };
  return (
    <GettingStartedCard
      orgId={orgId}
      done={done}
      planName={billing.success ? billing.data.plan_name : null}
      firstName={context.user.user?.first_name ?? null}
    />
  );
}
