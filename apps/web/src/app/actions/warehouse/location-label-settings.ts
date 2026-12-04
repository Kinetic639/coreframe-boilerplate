"use server";

import { createClient } from "@/utils/supabase/server";
import { loadDashboardContextV2 } from "@/server/loaders/v2/load-dashboard-context.v2";
import { checkPermission } from "@/lib/utils/permissions";
import { WAREHOUSE_LOCATIONS_MANAGE } from "@/lib/constants/permissions";
import { WarehouseLocationLabelSettingsService } from "@/server/services/warehouse-location-label-settings.service";
import { labelConfigSchema } from "@/lib/qr/label-config-schema";
import type { LabelConfig } from "@/lib/qr/label-config";
import { recordActivity } from "@/server/audit/record-activity";

export async function saveLocationLabelSettingsAction(rawInput: unknown) {
  try {
    const context = await loadDashboardContextV2();
    if (!context?.app.activeOrgId)
      return { success: false as const, error: "No active organization" };

    if (!checkPermission(context.user.permissionSnapshot, WAREHOUSE_LOCATIONS_MANAGE)) {
      return { success: false as const, error: "Unauthorized" };
    }

    const parsed = labelConfigSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false as const, error: "Invalid label configuration" };

    const supabase = await createClient("locations.labels.save-location-label-settings");
    const result = await WarehouseLocationLabelSettingsService.upsert(
      supabase,
      context.app.activeOrgId,
      parsed.data as LabelConfig,
      context.user.user?.id ?? null
    );
    if (!result.success) return result;
    recordActivity({
      actionKey: "warehouse.location_label_settings.updated",
      actorUserId: context.user.user?.id ?? null,
      organizationId: context.app.activeOrgId,
      entityType: "organization",
      entityId: context.app.activeOrgId,
      metadata: {},
    });

    return { success: true as const, data: result.data.label_config };
  } catch {
    return { success: false as const, error: "Unexpected error" };
  }
}
