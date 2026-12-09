import { notFound } from "next/navigation";
import { dehydrate, HydrationBoundary, QueryClient } from "@tanstack/react-query";
import { getLocale } from "next-intl/server";
import { redirect } from "@/i18n/navigation";
import { checkPermission } from "@/lib/utils/permissions";
import {
  AUDIT_EVENTS_READ,
  CRM_PARTIES_DELETE,
  CRM_PARTIES_READ,
  CRM_PARTIES_UPDATE,
} from "@/lib/constants/permissions";
import { loadDashboardContextV2 } from "@/server/loaders/v2/load-dashboard-context.v2";
import { createClient } from "@/utils/supabase/server";
import { CrmPartiesService } from "@/server/services/crm-parties.service";
import { loadCrmFormOptions } from "../../_components/load-crm-options";
import { partyKeys } from "../_components/parties-query";
import { PartyPage } from "../_components/party-page";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A counterparty's card on its own page (the list's panel, full width). */
export default async function CrmPartyPage({ params }: { params: Promise<{ id: string }> }) {
  const [{ id }, locale, context] = await Promise.all([
    params,
    getLocale(),
    loadDashboardContextV2(),
  ]);
  if (!context?.app.activeOrgId) return redirect({ href: "/sign-in", locale });
  const snapshot = context.user.permissionSnapshot;
  if (!checkPermission(snapshot, CRM_PARTIES_READ)) {
    return redirect({
      href: {
        pathname: "/dashboard/access-denied",
        query: { reason: "crm_parties_read_required" },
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
  const queryClient = new QueryClient();
  queryClient.setQueryData(partyKeys.detail(orgId, id), party.data);
  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <PartyPage
        orgId={orgId}
        id={id}
        name={party.data.display_name}
        options={options}
        can={{
          update: checkPermission(snapshot, CRM_PARTIES_UPDATE),
          archive: checkPermission(snapshot, CRM_PARTIES_DELETE),
          history: checkPermission(snapshot, AUDIT_EVENTS_READ),
        }}
      />
    </HydrationBoundary>
  );
}
