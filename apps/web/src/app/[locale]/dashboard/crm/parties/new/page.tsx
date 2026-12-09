import { getLocale } from "next-intl/server";
import { redirect } from "@/i18n/navigation";
import { checkPermission } from "@/lib/utils/permissions";
import { CRM_PARTIES_CREATE } from "@/lib/constants/permissions";
import { loadDashboardContextV2 } from "@/server/loaders/v2/load-dashboard-context.v2";
import { createClient } from "@/utils/supabase/server";
import { loadCrmFormOptions } from "../../_components/load-crm-options";
import { CrmPartiesService } from "@/server/services/crm-parties.service";
import { PartyForm } from "../_components/party-form";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * A new counterparty: the form, with the settings and people read on the
 * server. `?parent=<id>` starts a branch of that head office.
 */
export default async function CrmNewPartyPage({
  searchParams,
}: {
  searchParams: Promise<{ parent?: string | string[] }>;
}) {
  const [locale, context] = await Promise.all([getLocale(), loadDashboardContextV2()]);
  if (!context?.app.activeOrgId) return redirect({ href: "/sign-in", locale });
  if (!checkPermission(context.user.permissionSnapshot, CRM_PARTIES_CREATE)) {
    return redirect({
      href: {
        pathname: "/dashboard/access-denied",
        query: { reason: "crm_parties_create_required" },
      },
      locale,
    });
  }
  const orgId = context.app.activeOrgId;
  const { parent } = await searchParams;
  const parentId = typeof parent === "string" && UUID.test(parent) ? parent : null;
  const supabase = await createClient();
  const [options, head] = await Promise.all([
    loadCrmFormOptions(supabase, orgId),
    parentId ? CrmPartiesService.getDetail(supabase, orgId, parentId) : null,
  ]);
  // Only a head office (not someone's branch) can get a new branch.
  const parentParty = head?.success && !head.data.parent_party_id ? head.data : null;
  return <PartyForm mode="create" options={options} orgId={orgId} parentParty={parentParty} />;
}
