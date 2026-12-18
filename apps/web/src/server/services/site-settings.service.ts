import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@repo/supabase";

export interface SiteSettings {
  announcementBannerEnabled: boolean;
  pricingPageEnabled: boolean;
  registrationEnabled: boolean;
  /** Ask users to reload when a newer version was deployed while their tab is open. */
  versionUpdatePromptEnabled: boolean;
  /** After an update: a note with a link to "What's new", and "What's new" in the menus. */
  versionWhatsNewEnabled: boolean;
}

const DEFAULTS: SiteSettings = {
  announcementBannerEnabled: true,
  pricingPageEnabled: true,
  registrationEnabled: true,
  versionUpdatePromptEnabled: true,
  versionWhatsNewEnabled: true,
};

/** A column that is missing (migration not applied yet) keeps its default. */
function flag(value: unknown, fallback: boolean): boolean {
  return value === undefined || value === null ? fallback : Boolean(value);
}

export const SiteSettingsService = {
  async getSettings(supabase: SupabaseClient<Database>): Promise<SiteSettings> {
    const { data, error } = await (supabase as any)
      .from("app_config")
      .select("*")
      .eq("id", 1)
      .maybeSingle();

    if (error || !data) return DEFAULTS;

    return {
      announcementBannerEnabled: Boolean(data.announcement_banner_enabled),
      pricingPageEnabled: Boolean(data.pricing_page_enabled),
      registrationEnabled: Boolean(data.registration_enabled),
      versionUpdatePromptEnabled: flag(
        data.version_update_prompt_enabled,
        DEFAULTS.versionUpdatePromptEnabled
      ),
      versionWhatsNewEnabled: flag(data.version_whats_new_enabled, DEFAULTS.versionWhatsNewEnabled),
    };
  },

  async updateSettings(
    serviceClient: SupabaseClient<Database>,
    patch: Partial<SiteSettings>
  ): Promise<{ success: true } | { success: false; error: string }> {
    const update: Record<string, unknown> = {
      updated_at: new Date().toISOString(),
    };

    if (patch.announcementBannerEnabled !== undefined) {
      update.announcement_banner_enabled = patch.announcementBannerEnabled;
    }
    if (patch.pricingPageEnabled !== undefined) {
      update.pricing_page_enabled = patch.pricingPageEnabled;
    }
    if (patch.registrationEnabled !== undefined) {
      update.registration_enabled = patch.registrationEnabled;
    }
    if (patch.versionUpdatePromptEnabled !== undefined) {
      update.version_update_prompt_enabled = patch.versionUpdatePromptEnabled;
    }
    if (patch.versionWhatsNewEnabled !== undefined) {
      update.version_whats_new_enabled = patch.versionWhatsNewEnabled;
    }

    const { error } = await (serviceClient as any).from("app_config").update(update).eq("id", 1);

    if (error) return { success: false, error: error.message };
    return { success: true };
  },
};
