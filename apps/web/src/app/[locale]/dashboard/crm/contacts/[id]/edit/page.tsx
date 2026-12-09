import { notFound } from "next/navigation";
import { getLocale } from "next-intl/server";
import { redirect } from "@/i18n/navigation";
import { checkPermission } from "@/lib/utils/permissions";
import { CRM_CONTACTS_UPDATE } from "@/lib/constants/permissions";
import { loadDashboardContextV2 } from "@/server/loaders/v2/load-dashboard-context.v2";
import { createClient } from "@/utils/supabase/server";
import { CrmContactsService } from "@/server/services/crm-contacts.service";
import { loadCrmFormOptions } from "../../../_components/load-crm-options";
import { ContactForm } from "../../_components/contact-form";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** An external contact's own fields; its counterparties are changed on its card. */
export default async function CrmEditContactPage({ params }: { params: Promise<{ id: string }> }) {
  const [{ id }, locale, context] = await Promise.all([
    params,
    getLocale(),
    loadDashboardContextV2(),
  ]);
  if (!context?.app.activeOrgId) return redirect({ href: "/sign-in", locale });
  if (!checkPermission(context.user.permissionSnapshot, CRM_CONTACTS_UPDATE)) {
    return redirect({
      href: {
        pathname: "/dashboard/access-denied",
        query: { reason: "crm_contacts_update_required" },
      },
      locale,
    });
  }
  if (!UUID.test(id)) notFound();
  const orgId = context.app.activeOrgId;
  const supabase = await createClient();
  const [contact, options] = await Promise.all([
    CrmContactsService.getDetail(supabase, orgId, id),
    loadCrmFormOptions(supabase, orgId),
  ]);
  if (!contact.success) notFound();
  return (
    <ContactForm
      mode="edit"
      orgId={orgId}
      contact={contact.data}
      options={options}
      defaultVisibility={contact.data.visibility_scope}
    />
  );
}
