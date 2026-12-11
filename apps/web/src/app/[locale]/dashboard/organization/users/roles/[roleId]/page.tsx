import { notFound } from "next/navigation";
import { getLocale } from "next-intl/server";
import { redirect } from "@/i18n/navigation";
import { loadDashboardContextV2 } from "@/server/loaders/v2/load-dashboard-context.v2";
import { checkPermission } from "@/lib/utils/permissions";
import { MEMBERS_MANAGE, MEMBERS_READ } from "@/lib/constants/permissions";
import { createClient } from "@/utils/supabase/server";
import { OrgBillingService, OrgRolesService } from "@/server/services/organization.service";
import { RoleEditor } from "@/components/organization/access/role-editor";

type PageProps = {
  params: Promise<{ roleId: string }>;
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** One role: its levels per module. "nowa" opens an empty role; ?z=<id> copies one. */
export default async function RolePage({ params, searchParams }: PageProps) {
  const [locale, context, { roleId }, query] = await Promise.all([
    getLocale(),
    loadDashboardContextV2(),
    params,
    searchParams ?? Promise.resolve({} as Record<string, string | string[] | undefined>),
  ]);
  if (!context?.app.activeOrgId) return redirect({ href: "/sign-in", locale });
  if (!checkPermission(context.user.permissionSnapshot, MEMBERS_READ)) {
    return redirect({
      href: { pathname: "/dashboard/access-denied", query: { reason: "members_read_required" } },
      locale,
    });
  }

  const isNew = roleId === "nowa" || roleId === "new";
  if (!isNew && !UUID.test(roleId)) return notFound();

  const supabase = await createClient();
  const orgId = context.app.activeOrgId;
  const [rolesResult, billing] = await Promise.all([
    OrgRolesService.listRoles(supabase, orgId),
    OrgBillingService.getBillingOverview(supabase, orgId),
  ]);
  const roles = rolesResult.success ? rolesResult.data : [];
  const role = isNew ? null : (roles.find((r) => r.id === roleId) ?? null);
  if (!isNew && !role) return notFound();

  const copyFromId = typeof query.z === "string" ? query.z : null;
  const copyFrom = isNew && copyFromId ? (roles.find((r) => r.id === copyFromId) ?? null) : null;

  return (
    <RoleEditor
      role={role}
      copyFrom={copyFrom}
      roles={roles}
      plan={
        billing.success
          ? { name: billing.data.plan_name, modules: billing.data.enabled_modules }
          : null
      }
      canManage={checkPermission(context.user.permissionSnapshot, MEMBERS_MANAGE)}
    />
  );
}
