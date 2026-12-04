"use server";

import { revalidatePath, updateTag } from "next/cache";
import { createClient } from "@/utils/supabase/server";
import { createServiceClient } from "@/utils/supabase/service";
import { AdminEntitlementsService } from "@/server/services/admin-entitlements.service";
import { SiteSettingsService, type SiteSettings } from "@/server/services/site-settings.service";
import { SITE_SETTINGS_CACHE_TAG } from "@/server/services/site-settings.cached";
import { recordActivity } from "@/server/audit/record-activity";

async function requireAdmin() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Not authenticated");
  const entitlements = await AdminEntitlementsService.loadAdminEntitlements(supabase, user.id);
  if (!entitlements?.enabled) throw new Error("Not authorized");
  return user.id;
}

export async function getSiteSettingsAction(): Promise<SiteSettings> {
  await requireAdmin();
  return SiteSettingsService.getSettings(createServiceClient());
}

export async function updateSiteSettingsAction(
  patch: Partial<SiteSettings>
): Promise<{ success: true } | { success: false; error: string }> {
  const userId = await requireAdmin();
  const result = await SiteSettingsService.updateSettings(createServiceClient(), patch);
  if (result.success) {
    recordActivity({
      actionKey: "platform.site_settings.updated",
      actorUserId: userId,
      organizationId: null,
      entityType: "site_settings",
      entityId: "site",
      metadata: { updated_fields: Object.keys(patch) },
    });
    updateTag(SITE_SETTINGS_CACHE_TAG);
    revalidatePath("/", "layout");
  }
  return result;
}
