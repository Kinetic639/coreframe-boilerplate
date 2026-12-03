import { NextRequest } from "next/server";
import { z } from "zod";
import { createClient } from "@/utils/supabase/server";
import { WarehouseItemSuppliersService } from "@/server/services/warehouse-item-suppliers.service";

export const dynamic = "force-dynamic";

/**
 * A product's suppliers (CRM parties) for the "Dostawcy" tab of the product
 * card. A GET, like the card (../route.ts).
 *
 * GET /api/warehouse/products/:id/suppliers?organizationId
 */
const input = z.object({
  id: z.string().uuid(),
  organizationId: z.string().uuid(),
});

function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const parsed = input.safeParse({
    id,
    organizationId: request.nextUrl.searchParams.get("organizationId"),
  });
  if (!parsed.success) return json({ success: false, error: "invalid_input" }, 400);
  const { organizationId: orgId, id: productId } = parsed.data;

  const supabase = await createClient("products.api-suppliers");
  const { data: auth } = await supabase.auth.getClaims();
  if (!auth?.claims?.sub) return json({ success: false, error: "unauthorized" }, 401);

  const permission = (slug: string) =>
    supabase.rpc("has_permission", { org_id: orgId, permission: slug });
  const [canReadProducts, canReadParties, result] = await Promise.all([
    permission("warehouse.products.read"),
    permission("crm.parties.read"),
    WarehouseItemSuppliersService.listByItem(supabase, orgId, productId),
  ]);
  if (canReadProducts.data !== true || canReadParties.data !== true) {
    return json({ success: false, error: "forbidden" }, 403);
  }
  if (!result.success) {
    return json({ success: false, error: (result as { error: string }).error }, 500);
  }
  return json({ success: true, data: result.data });
}
