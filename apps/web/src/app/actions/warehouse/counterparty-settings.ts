"use server";

import { z } from "zod";
import { createClient } from "@/utils/supabase/server";
import { loadDashboardContextV2 } from "@/server/loaders/v2/load-dashboard-context.v2";
import { checkPermission } from "@/lib/utils/permissions";
import { WAREHOUSE_SETTINGS_MANAGE } from "@/lib/constants/permissions";
import { InventoryCounterpartySettingsService } from "@/server/services/inventory-counterparty-settings.service";

/** Sets (or clears) the CRM counterparty a PZ from the SVWMS import names. */
export async function setSvwmsDefaultCounterpartyAction(rawInput: unknown) {
  try {
    const context = await loadDashboardContextV2();
    const orgId = context?.app.activeOrgId ?? null;
    const userId = context?.user.user?.id ?? null;
    if (!context || !orgId || !userId) return { success: false as const, error: "unauthorized" };
    if (!checkPermission(context.user.permissionSnapshot, WAREHOUSE_SETTINGS_MANAGE)) {
      return { success: false as const, error: "unauthorized" };
    }
    const parsed = z.object({ partyId: z.string().uuid().nullable() }).safeParse(rawInput);
    if (!parsed.success) return { success: false as const, error: "invalid_input" };
    const supabase = await createClient();
    return InventoryCounterpartySettingsService.setSvwmsDefault(
      supabase,
      orgId,
      parsed.data.partyId,
      userId
    );
  } catch {
    return { success: false as const, error: "unexpected" };
  }
}
