import { getLocale } from "next-intl/server";
import { redirect } from "@/i18n/navigation";
import { checkPermission } from "@/lib/utils/permissions";
import {
  CRM_CONTACTS_CREATE,
  CRM_CONTACTS_READ,
  CRM_CONTACTS_UPDATE,
  CRM_PARTIES_CREATE,
  CRM_PARTIES_READ,
  CRM_PARTIES_UPDATE,
  CRM_READ,
  CRM_SETTINGS_MANAGE,
} from "@/lib/constants/permissions";
import { loadDashboardContextV2 } from "@/server/loaders/v2/load-dashboard-context.v2";
import { createClient } from "@/utils/supabase/server";
import { loadCrmSettings } from "../_components/load-crm-options";
import { CrmSettingsClient } from "./_components/crm-settings-client";
import { parseCrmSettingsTab } from "./settings-tabs";

/**
 * CRM settings: the settings are read on the server and handed to the form,
 * so the page opens filled in. The tab comes from the URL (?tab=).
 */
export default async function CrmSettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>;
}) {
  const [{ tab }, locale, context] = await Promise.all([
    searchParams,
    getLocale(),
    loadDashboardContextV2(),
  ]);
  if (!context?.app.activeOrgId) return redirect({ href: "/sign-in", locale });
  const snapshot = context.user.permissionSnapshot;
  if (!checkPermission(snapshot, CRM_READ)) {
    return redirect({
      href: { pathname: "/dashboard/access-denied", query: { reason: "crm_read_required" } },
      locale,
    });
  }

  const supabase = await createClient();
  const settings = await loadCrmSettings(supabase, context.app.activeOrgId);
  const can = (permission: string) => checkPermission(snapshot, permission);

  return (
    <CrmSettingsClient
      initialSettings={settings}
      initialTab={parseCrmSettingsTab(tab)}
      can={{
        manage: can(CRM_SETTINGS_MANAGE),
        exportParties: can(CRM_PARTIES_READ),
        exportContacts: can(CRM_CONTACTS_READ),
        importParties: can(CRM_PARTIES_CREATE),
        importContacts: can(CRM_CONTACTS_CREATE),
        updateParties: can(CRM_PARTIES_UPDATE),
        updateContacts: can(CRM_CONTACTS_UPDATE),
      }}
    />
  );
}
