import { getLocale } from "next-intl/server";
import { redirect } from "@/i18n/navigation";
import { checkPermission } from "@/lib/utils/permissions";
import { CRM_PARTIES_CREATE } from "@/lib/constants/permissions";
import { loadDashboardContextV2 } from "@/server/loaders/v2/load-dashboard-context.v2";
import { createClient } from "@/utils/supabase/server";
import { loadCrmFormOptions } from "../../_components/load-crm-options";
import { PartyForm } from "../_components/party-form";

/** A new counterparty: the form, with the settings and people read on the server. */
export default async function CrmNewPartyPage() {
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
  const supabase = await createClient();
  const options = await loadCrmFormOptions(supabase, context.app.activeOrgId);
  return <PartyForm mode="create" options={options} />;
}
