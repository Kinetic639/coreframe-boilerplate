import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Ids of the Ambra (platform) administrators, for the Ambra badge on their
 * avatars. RLS lets a user read only their own admin_entitlements row, so the
 * list comes from `platform_admin_user_ids()` (enabled admins, ids only).
 * A failure only hides the badges.
 */
export async function loadPlatformAdminIds(supabase: SupabaseClient): Promise<string[]> {
  const { data, error } = await supabase.rpc("platform_admin_user_ids");
  if (error) {
    console.error("[platform-admins] Failed to load admin ids:", error.message);
    return [];
  }
  // A set of scalars comes back as plain values; accept the row shape too
  return ((data ?? []) as unknown[])
    .map((row) =>
      row && typeof row === "object"
        ? (row as Record<string, unknown>).platform_admin_user_ids
        : row
    )
    .filter((id): id is string => typeof id === "string");
}

/** Whether this admin shows their Ambra badge (own row only, through RLS) */
export async function loadOwnBadgeVisible(
  supabase: SupabaseClient,
  userId: string
): Promise<boolean> {
  const { data, error } = await supabase
    .from("admin_entitlements")
    .select("show_badge")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) {
    console.error("[platform-admins] Failed to load badge setting:", error.message);
    return true;
  }
  return (data as { show_badge?: boolean } | null)?.show_badge ?? true;
}

/**
 * Show or hide the signed-in admin's Ambra badge. The database refuses anyone
 * who is not an enabled admin and changes only their own row.
 */
export async function setOwnBadgeVisible(
  supabase: SupabaseClient,
  visible: boolean
): Promise<{ success: true } | { success: false; error: string }> {
  const { error } = await supabase.rpc("set_platform_admin_badge_visible", {
    p_visible: visible,
  });
  if (error) return { success: false, error: error.message };
  return { success: true };
}
