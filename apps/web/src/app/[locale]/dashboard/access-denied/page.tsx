import { getLocale, getTranslations } from "next-intl/server";
import type { Metadata } from "next";
import { ShieldOff } from "lucide-react";
import { ACCESS_MODULES } from "@repo/contracts/access-levels";
import { Link } from "@/i18n/navigation";
import { Button } from "@/components/ui/button";
import { loadDashboardContextV2 } from "@/server/loaders/v2/load-dashboard-context.v2";
import { createClient } from "@/utils/supabase/server";
import { OrgBillingService } from "@/server/services/organization.service";
import { accessModuleForPlanModule, levelForDeniedReason } from "@/lib/permissions/access-denied";

interface AccessDeniedPageProps {
  searchParams: Promise<{ reason?: string; module?: string }>;
}

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("pages.accessDenied");
  return { title: t("title") };
}

/**
 * Says what is missing and who can give it: the level a role needs ("Magazyn
 * – Kierownik") and the owners' names, or that the plan lacks the module.
 */
export default async function AccessDeniedPage({ searchParams }: AccessDeniedPageProps) {
  const [{ reason, module: moduleName }, t, ta, locale, context] = await Promise.all([
    searchParams,
    getTranslations("pages.accessDenied"),
    getTranslations("modules.organizationManagement.access.denied"),
    getLocale(),
    loadDashboardContextV2(),
  ]);
  const pl = locale !== "en";
  const orgId = context?.app.activeOrgId ?? null;

  let contacts: string[] = [];
  let planName: string | null = null;
  let planModules: string[] | null = null;
  let viewerIsOwner = false;
  if (orgId) {
    const supabase = await createClient();
    const [contactRows, billing, owner] = await Promise.all([
      supabase.rpc("organization_access_contacts", { p_org_id: orgId }),
      OrgBillingService.getBillingOverview(supabase, orgId),
      supabase.rpc("is_org_owner", { p_org_id: orgId }),
    ]);
    contacts = ((contactRows.data ?? []) as { display_name: string }[])
      .map((r) => r.display_name)
      .filter(Boolean);
    if (billing.success) {
      planName = billing.data.plan_name;
      planModules = billing.data.enabled_modules;
    }
    viewerIsOwner = owner.data === true;
  }

  const needed = levelForDeniedReason(reason);
  const neededModule = needed ? ACCESS_MODULES.find((m) => m.key === needed.module) : null;
  const neededLevel = neededModule?.levels.find((l) => l.key === needed?.level);

  const areaKey =
    reason === "module_access" ? accessModuleForPlanModule(moduleName) : (needed?.module ?? null);
  const area = areaKey ? ACCESS_MODULES.find((m) => m.key === areaKey) : null;
  const notInPlan = !!planModules && !!area && !planModules.includes(area.planModule) ? area : null;

  const name = (m: { namePl: string; nameEn: string }) => (pl ? m.namePl : m.nameEn);

  return (
    <div className="flex min-h-[60vh] items-center justify-center px-4">
      <div className="w-full max-w-md space-y-6 text-center">
        <div className="flex justify-center">
          <div className="rounded-full bg-muted p-4">
            <ShieldOff className="h-10 w-10 text-muted-foreground" aria-hidden />
          </div>
        </div>

        <div className="space-y-2">
          <h1 className="text-2xl font-semibold tracking-tight">
            {notInPlan
              ? ta("notInPlanTitle", { module: name(notInPlan), plan: planName ?? "" })
              : area
                ? ta("noAccessTo", { module: name(area) })
                : t("title")}
          </h1>
          <p className="text-muted-foreground">
            {notInPlan
              ? viewerIsOwner
                ? ta("notInPlanOwner")
                : ta("notInPlanMember")
              : neededModule && neededLevel
                ? ta("neededLevel", { module: name(neededModule), level: name(neededLevel) })
                : t("description")}
          </p>
        </div>

        {!notInPlan || !viewerIsOwner ? (
          <p className="text-sm text-muted-foreground">
            {contacts.length
              ? ta("askContacts", { names: contacts.join(", ") })
              : t("contactAdmin")}
          </p>
        ) : null}

        <div className="flex flex-wrap justify-center gap-2">
          {notInPlan && viewerIsOwner ? (
            <Button asChild>
              <Link href="/dashboard/organization/billing">{ta("seePlans")}</Link>
            </Button>
          ) : null}
          <Button asChild variant={notInPlan && viewerIsOwner ? "outline" : "default"}>
            <Link href="/dashboard/start">{t("goToDashboard")}</Link>
          </Button>
        </div>
      </div>
    </div>
  );
}
