"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/utils/supabase/server";
import { setOwnBadgeVisible } from "@/server/services/platform-admins.service";

/**
 * Show or hide the Ambra badge on the signed-in admin's avatar. Runs as the
 * user: set_platform_admin_badge_visible() refuses anyone who is not an
 * enabled platform admin.
 */
export async function setAdminBadgeVisibleAction(
  visible: boolean
): Promise<{ success: true } | { success: false; error: string }> {
  if (typeof visible !== "boolean") return { success: false, error: "Invalid value" };
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { success: false, error: "Not authenticated" };

  const result = await setOwnBadgeVisible(supabase, visible);
  if (!result.success) return { success: false, error: "Not authorized" };

  // Every layout loads the list of badges; reload it everywhere
  revalidatePath("/", "layout");
  return { success: true };
}
