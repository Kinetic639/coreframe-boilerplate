import { NextRequest } from "next/server";
import { z } from "zod";
import { createClient } from "@/utils/supabase/server";
import { InventoryReceivingService } from "@/server/services/inventory-receiving.service";
import { loadRulePlacement } from "@/server/loaders/product-rule-placement";

export const dynamic = "force-dynamic";

/**
 * How a product is handled in a branch (bulk / fixed location) and where the
 * putaway rules would place it: the "W oddziale" block of the product card.
 * A GET, like the card (../route.ts): it runs beside the card's other reads
 * instead of waiting in the queue of server actions.
 *
 * GET /api/warehouse/products/:id/handling?organizationId&branchId
 */
const input = z.object({
  id: z.string().uuid(),
  organizationId: z.string().uuid(),
  branchId: z.string().uuid(),
});

function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const params = request.nextUrl.searchParams;
  const parsed = input.safeParse({
    id,
    organizationId: params.get("organizationId"),
    branchId: params.get("branchId"),
  });
  if (!parsed.success) return json({ success: false, error: "invalid_input" }, 400);
  const { organizationId: orgId, branchId, id: productId } = parsed.data;

  const supabase = await createClient("products.api-handling");
  const { data: auth } = await supabase.auth.getClaims();
  if (!auth?.claims?.sub) return json({ success: false, error: "unauthorized" }, 401);

  const [allowed, settings, rulePlacement] = await Promise.all([
    supabase.rpc("has_branch_permission", {
      p_org_id: orgId,
      p_branch_id: branchId,
      p_permission_slug: "warehouse.inventory.read",
    }),
    InventoryReceivingService.getProductSettings(supabase, branchId, productId),
    loadRulePlacement(supabase, orgId, branchId, productId).catch(() => null),
  ]);
  if (allowed.data !== true) return json({ success: false, error: "forbidden" }, 403);
  if (!("data" in settings)) return json({ success: false, error: settings.error }, 500);
  return json({ success: true, data: { ...settings.data, branchId, rulePlacement } });
}
