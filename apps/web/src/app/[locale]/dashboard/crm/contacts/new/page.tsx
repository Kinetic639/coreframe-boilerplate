import { getLocale } from "next-intl/server";
import { redirect } from "@/i18n/navigation";
import { checkPermission } from "@/lib/utils/permissions";
import { CRM_CONTACTS_CREATE } from "@/lib/constants/permissions";
import { loadDashboardContextV2 } from "@/server/loaders/v2/load-dashboard-context.v2";
import { createClient } from "@/utils/supabase/server";
import { CrmPartiesService } from "@/server/services/crm-parties.service";
import { loadCrmFormOptions, loadCrmSettings } from "../../_components/load-crm-options";
import { ContactForm } from "../_components/contact-form";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A new external contact; `?kontrahent=<id>` links it to that counterparty. */
export default async function CrmNewContactPage({
  searchParams,
}: {
  searchParams: Promise<{ kontrahent?: string }>;
}) {
  const [query, locale, context] = await Promise.all([
    searchParams,
    getLocale(),
    loadDashboardContextV2(),
  ]);
  if (!context?.app.activeOrgId) return redirect({ href: "/sign-in", locale });
  if (!checkPermission(context.user.permissionSnapshot, CRM_CONTACTS_CREATE)) {
    return redirect({
      href: {
        pathname: "/dashboard/access-denied",
        query: { reason: "crm_contacts_create_required" },
      },
      locale,
    });
  }
  const orgId = context.app.activeOrgId;
  const supabase = await createClient();
  const partyId = query.kontrahent && UUID.test(query.kontrahent) ? query.kontrahent : null;
  const [options, settings, party] = await Promise.all([
    loadCrmFormOptions(supabase, orgId),
    loadCrmSettings(supabase, orgId),
    partyId ? CrmPartiesService.getDetail(supabase, orgId, partyId) : Promise.resolve(null),
  ]);
  return (
    <ContactForm
      mode="create"
      orgId={orgId}
      options={options}
      defaultVisibility={settings.default_contact_visibility}
      presetParty={
        party?.success
          ? {
              id: party.data.id,
              display_name: party.data.display_name,
              counterparty_number: party.data.counterparty_number,
              tax_id: party.data.tax_id,
            }
          : null
      }
    />
  );
}
