import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { CalendarFeedRow } from "@/lib/planning/ics";

type ServiceResult<T> = { success: true; data: T } | { success: false; error: string };

export interface CalendarFeedStatus {
  /** The organization turned feeds on. */
  enabled: boolean;
  /** The person's live link, without its token (shown only when made). */
  feed: { createdAt: string; lastUsedAt: string | null } | null;
}

function failure(e: unknown): { success: false; error: string } {
  return { success: false, error: e instanceof Error ? e.message : "Unexpected error" };
}

function feedError(message: string): string {
  if (message.includes("planning_feed_disabled")) return "Calendar feeds are turned off";
  if (message.includes("planning_feed_denied")) return "Insufficient permissions";
  return message;
}

export const PlanningCalendarFeedsService = {
  async isEnabled(supabase: SupabaseClient, orgId: string): Promise<boolean> {
    const { data, error } = await supabase
      .from("planning_settings")
      .select("calendar_feeds_enabled")
      .eq("organization_id", orgId)
      .maybeSingle();
    // Before the migration the column does not exist: feeds are off.
    if (error || !data) return false;
    return (data as { calendar_feeds_enabled?: boolean }).calendar_feeds_enabled === true;
  },

  async getStatus(
    supabase: SupabaseClient,
    orgId: string,
    userId: string
  ): Promise<ServiceResult<CalendarFeedStatus>> {
    try {
      const enabled = await PlanningCalendarFeedsService.isEnabled(supabase, orgId);
      if (!enabled) return { success: true, data: { enabled, feed: null } };
      const { data, error } = await supabase
        .from("planning_calendar_feeds")
        .select("created_at, last_used_at")
        .eq("organization_id", orgId)
        .eq("user_id", userId)
        .is("revoked_at", null)
        .maybeSingle();
      if (error) return { success: false, error: error.message };
      return {
        success: true,
        data: {
          enabled,
          feed: data
            ? {
                createdAt: (data as { created_at: string }).created_at,
                lastUsedAt: (data as { last_used_at: string | null }).last_used_at,
              }
            : null,
        },
      };
    } catch (e) {
      return failure(e);
    }
  },

  /** A new link for the signed-in person (the old one stops working). Returns its token. */
  async create(supabase: SupabaseClient, orgId: string): Promise<ServiceResult<string>> {
    try {
      const { data, error } = await supabase.rpc("planning_create_calendar_feed", {
        p_org_id: orgId,
      });
      if (error) return { success: false, error: feedError(error.message) };
      if (typeof data !== "string") return { success: false, error: "No token" };
      return { success: true, data };
    } catch (e) {
      return failure(e);
    }
  },

  async revoke(supabase: SupabaseClient, orgId: string): Promise<ServiceResult<void>> {
    try {
      const { error } = await supabase.rpc("planning_revoke_calendar_feed", { p_org_id: orgId });
      if (error) return { success: false, error: feedError(error.message) };
      return { success: true, data: undefined };
    } catch (e) {
      return failure(e);
    }
  },

  /** Turns feeds on or off for the organization (planning.settings.manage, by RLS). */
  async setEnabled(
    supabase: SupabaseClient,
    orgId: string,
    enabled: boolean
  ): Promise<ServiceResult<boolean>> {
    try {
      const { data, error } = await supabase
        .from("planning_settings")
        .upsert(
          { organization_id: orgId, calendar_feeds_enabled: enabled },
          { onConflict: "organization_id" }
        )
        .select("calendar_feeds_enabled")
        .single();
      if (error) return { success: false, error: error.message };
      return {
        success: true,
        data: (data as { calendar_feeds_enabled: boolean }).calendar_feeds_enabled,
      };
    } catch (e) {
      return failure(e);
    }
  },

  /** The feed's rows for a token (empty when the link no longer works). Called without a session. */
  async readFeed(
    supabase: SupabaseClient,
    token: string
  ): Promise<ServiceResult<CalendarFeedRow[]>> {
    try {
      const { data, error } = await supabase.rpc("planning_calendar_feed", { p_token: token });
      if (error) return { success: false, error: error.message };
      return { success: true, data: (data ?? []) as CalendarFeedRow[] };
    } catch (e) {
      return failure(e);
    }
  },
};
