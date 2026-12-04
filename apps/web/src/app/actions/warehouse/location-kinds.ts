"use server";

import { z } from "zod";
import { createClient } from "@/utils/supabase/server";
import { loadDashboardContextV2 } from "@/server/loaders/v2/load-dashboard-context.v2";
import { checkPermission } from "@/lib/utils/permissions";
import { WAREHOUSE_LOCATIONS_MANAGE } from "@/lib/constants/permissions";
import { WarehouseLocationKindsService } from "@/server/services/warehouse-location-kinds.service";
import { LOCATION_ICON_NAMES } from "@/lib/warehouse/location-kinds";
import { withActivity } from "@/server/audit/record-activity";

const kindFields = {
  name: z.string().trim().min(1).max(40),
  icon_name: z.string().refine((v) => LOCATION_ICON_NAMES.includes(v)),
  color: z
    .string()
    .regex(/^#[0-9A-Fa-f]{6}$/)
    .nullable(),
  code_prefix: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9]{0,4}$/)
    .nullable(),
};

const createSchema = z.object(kindFields);
const updateSchema = z.object({
  id: z.string().uuid(),
  name: kindFields.name.optional(),
  icon_name: kindFields.icon_name.optional(),
  color: kindFields.color.optional(),
  code_prefix: kindFields.code_prefix.optional(),
  is_hidden: z.boolean().optional(),
});
const removeSchema = z.object({ id: z.string().uuid() });

async function requireManager() {
  const context = await loadDashboardContextV2();
  const orgId = context?.app.activeOrgId ?? null;
  const userId = context?.user.user?.id ?? null;
  if (!context || !orgId || !userId) return null;
  if (!checkPermission(context.user.permissionSnapshot, WAREHOUSE_LOCATIONS_MANAGE)) return null;
  return { orgId, userId };
}

function kindActivity(
  auth: { orgId: string; userId: string },
  actionKey: string,
  kind: { id: string; name: string }
) {
  return {
    actionKey,
    actorUserId: auth.userId,
    organizationId: auth.orgId,
    entityType: "warehouse_location_kind",
    entityId: kind.id,
    metadata: { name: kind.name },
  };
}

export async function createLocationKindAction(rawInput: unknown) {
  try {
    const auth = await requireManager();
    if (!auth) return { success: false as const, error: "unauthorized" };
    const parsed = createSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false as const, error: "invalid_input" };
    const supabase = await createClient("locations.kinds.create-location-kind");
    return withActivity(
      WarehouseLocationKindsService.create(
        supabase,
        auth.orgId,
        {
          name: parsed.data.name,
          icon_name: parsed.data.icon_name,
          color: parsed.data.color,
          code_prefix: parsed.data.code_prefix,
        },
        auth.userId
      ),
      ({ data }) => kindActivity(auth, "warehouse.location_kind.created", data)
    );
  } catch {
    return { success: false as const, error: "unexpected" };
  }
}

export async function updateLocationKindAction(rawInput: unknown) {
  try {
    const auth = await requireManager();
    if (!auth) return { success: false as const, error: "unauthorized" };
    const parsed = updateSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false as const, error: "invalid_input" };
    const { id, ...input } = parsed.data;
    const supabase = await createClient("locations.kinds.update-location-kind");
    return withActivity(
      WarehouseLocationKindsService.update(supabase, auth.orgId, id, input, auth.userId),
      ({ data }) => kindActivity(auth, "warehouse.location_kind.updated", data)
    );
  } catch {
    return { success: false as const, error: "unexpected" };
  }
}

export async function deleteLocationKindAction(rawInput: unknown) {
  try {
    const auth = await requireManager();
    if (!auth) return { success: false as const, error: "unauthorized" };
    const parsed = removeSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false as const, error: "invalid_input" };
    const supabase = await createClient("locations.kinds.delete-location-kind");
    const { data: kind } = await supabase
      .from("warehouse_location_kinds")
      .select("id, name")
      .eq("id", parsed.data.id)
      .maybeSingle()
      .then(
        (r) => r,
        () => ({ data: null })
      );
    return withActivity(
      WarehouseLocationKindsService.remove(supabase, auth.orgId, parsed.data.id),
      () =>
        kind
          ? kindActivity(
              auth,
              "warehouse.location_kind.deleted",
              kind as { id: string; name: string }
            )
          : null
    );
  } catch {
    return { success: false as const, error: "unexpected" };
  }
}
