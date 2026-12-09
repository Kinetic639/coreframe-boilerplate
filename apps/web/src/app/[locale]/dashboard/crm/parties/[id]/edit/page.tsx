import { notFound } from "next/navigation";
import { getLocale } from "next-intl/server";
import { redirect } from "@/i18n/navigation";
import { checkPermission } from "@/lib/utils/permissions";
import { CRM_PARTIES_UPDATE } from "@/lib/constants/permissions";
import { loadDashboardContextV2 } from "@/server/loaders/v2/load-dashboard-context.v2";
import { createClient } from "@/utils/supabase/server";
import { CrmPartiesService } from "@/server/services/crm-parties.service";
import { loadCrmFormOptions } from "../../../_components/load-crm-options";
import { PartyForm } from "../../_components/party-form";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A counterparty's own fields; its people, addresses and accounts are edited on its card. */
export default async function CrmEditPartyPage({ params }: { params: Promise<{ id: string }> }) {
  const [{ id }, locale, context] = await Promise.all([
    params,
    getLocale(),
    loadDashboardContextV2(),
  ]);
  if (!context?.app.activeOrgId) return redirect({ href: "/sign-in", locale });
  if (!checkPermission(context.user.permissionSnapshot, CRM_PARTIES_UPDATE)) {
    return redirect({
      href: {
        pathname: "/dashboard/access-denied",
        query: { reason: "crm_parties_update_required" },
      },
      locale,
    });
  }
  if (!UUID.test(id)) notFound();
  const orgId = context.app.activeOrgId;
  const supabase = await createClient();
  const [party, options] = await Promise.all([
    CrmPartiesService.getDetail(supabase, orgId, id),
    loadCrmFormOptions(supabase, orgId),
  ]);
  if (!party.success) notFound();
  return <PartyForm mode="edit" party={party.data} options={options} orgId={orgId} />;
}
