import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

// Tasks a person pinned on their Start page. Personal: RLS shows and changes
// only one's own pins; the tasks themselves are read with their own policies.

type Result<T> = { success: true; data: T } | { success: false; error: string };

/** At most this many pins are read (the panel scrolls, it is not an archive). */
export const TASK_PIN_LIMIT = 100;

export const PlanningTaskPinsService = {
  /** The ids of the person's pinned tasks, newest pin first. */
  async listIds(
    supabase: SupabaseClient,
    orgId: string,
    userId: string
  ): Promise<Result<string[]>> {
    const { data, error } = await supabase
      .from("planning_task_start_pins")
      .select("task_id")
      .eq("organization_id", orgId)
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(TASK_PIN_LIMIT);
    if (error) return { success: false, error: error.message };
    return { success: true, data: (data ?? []).map((row) => row.task_id as string) };
  },

  async set(
    supabase: SupabaseClient,
    orgId: string,
    userId: string,
    taskId: string,
    pinned: boolean
  ): Promise<Result<{ taskId: string; pinned: boolean }>> {
    if (pinned) {
      const { error } = await supabase
        .from("planning_task_start_pins")
        .upsert(
          { organization_id: orgId, user_id: userId, task_id: taskId },
          { onConflict: "user_id,task_id", ignoreDuplicates: true }
        );
      if (error) return { success: false, error: error.message };
    } else {
      const { error } = await supabase
        .from("planning_task_start_pins")
        .delete()
        .eq("user_id", userId)
        .eq("task_id", taskId);
      if (error) return { success: false, error: error.message };
    }
    return { success: true, data: { taskId, pinned } };
  },
};
