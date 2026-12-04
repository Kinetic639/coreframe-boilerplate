import "server-only";

import { after } from "next/server";
import { eventService } from "@/server/services/event.service";
import { getRequestId } from "@/utils/supabase/request-id";

export interface ActivityInput {
  actionKey: string;
  /** The signed-in user who did it; null records a system action. */
  actorUserId: string | null | undefined;
  /** null only for platform-level actions (site settings). */
  organizationId: string | null;
  branchId?: string | null;
  entityType: string;
  entityId: string;
  targetType?: string | null;
  targetId?: string | null;
  metadata?: Record<string, unknown>;
}

/**
 * Records a user action in the activity log (platform_events) without
 * slowing the response: the insert runs after the response is sent
 * (`after()`), with the request's id so it joins the database change trail.
 * Never throws; a failed insert is logged.
 *
 * Call it only after the change succeeded.
 */
export function recordActivity(input: ActivityInput): void {
  const requestId = getRequestId();
  const write = async () => {
    const result = await eventService.emit({
      actionKey: input.actionKey,
      actorType: input.actorUserId ? "user" : "system",
      actorUserId: input.actorUserId ?? null,
      organizationId: input.organizationId,
      branchId: input.branchId ?? null,
      entityType: input.entityType,
      entityId: input.entityId,
      targetType: input.targetType ?? null,
      targetId: input.targetId ?? null,
      metadata: input.metadata ?? {},
      eventTier: "baseline",
      requestId,
    });
    if (!result.success) {
      console.error("[recordActivity] event not recorded", {
        actionKey: input.actionKey,
        entityId: input.entityId,
        error: (result as { error?: unknown }).error,
      });
    }
  };

  try {
    after(write);
  } catch {
    // Outside a request (scripts, tests): write now, still without throwing.
    void write().catch((error) => console.error("[recordActivity] failed", error));
  }
}

/**
 * Passes a service result through and records the activity when it succeeded.
 * `build` returns null to skip (e.g. nothing changed).
 */
export async function withActivity<T extends { success: boolean }>(
  result: T | Promise<T>,
  build: (ok: Extract<T, { success: true }>) => ActivityInput | null | Promise<ActivityInput | null>
): Promise<T> {
  const value = await result;
  if (value.success) {
    try {
      const input = await build(value as Extract<T, { success: true }>);
      if (input) recordActivity(input);
    } catch (error) {
      console.error("[withActivity] could not build the event", error);
    }
  }
  return value;
}
