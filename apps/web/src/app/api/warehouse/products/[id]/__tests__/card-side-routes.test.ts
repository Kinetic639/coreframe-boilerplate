/**
 * @vitest-environment node
 * Tests: ../handling/route.ts and ../suppliers/route.ts
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { rpc, getClaims, getSettings, rulePlacement, listByItem, createClient } = vi.hoisted(() => {
  const rpc = vi.fn();
  const getClaims = vi.fn();
  return {
    rpc,
    getClaims,
    getSettings: vi.fn(),
    rulePlacement: vi.fn(),
    listByItem: vi.fn(),
    createClient: vi.fn(async () => ({ rpc, auth: { getClaims } })),
  };
});

vi.mock("@/utils/supabase/server", () => ({ createClient }));
vi.mock("@/server/services/inventory-receiving.service", () => ({
  InventoryReceivingService: { getProductSettings: getSettings },
}));
vi.mock("@/server/loaders/product-rule-placement", () => ({ loadRulePlacement: rulePlacement }));
vi.mock("@/server/services/warehouse-item-suppliers.service", () => ({
  WarehouseItemSuppliersService: { listByItem },
}));

import { GET as getHandling } from "../handling/route";
import { GET as getSuppliers } from "../suppliers/route";

const ORG = "11111111-1111-4111-8111-111111111111";
const BRANCH = "22222222-2222-4222-8222-222222222222";
const PRODUCT = "33333333-3333-4333-8333-333333333333";

const call = (handler: typeof getHandling, path: string, query: string) =>
  handler(new NextRequest(`http://localhost/api/warehouse/products/${PRODUCT}/${path}${query}`), {
    params: Promise.resolve({ id: PRODUCT }),
  });

beforeEach(() => {
  vi.clearAllMocks();
  getClaims.mockResolvedValue({ data: { claims: { sub: "user-1" } } });
  rpc.mockResolvedValue({ data: true });
  getSettings.mockResolvedValue({
    success: true,
    data: { productId: PRODUCT, handlingMode: "bulk" },
  });
  rulePlacement.mockResolvedValue(null);
  listByItem.mockResolvedValue({ success: true, data: [{ id: "s-1" }] });
});

describe("GET /api/warehouse/products/:id/handling", () => {
  it("returns the branch handling, read under a labelled client", async () => {
    const response = await call(
      getHandling,
      "handling",
      `?organizationId=${ORG}&branchId=${BRANCH}`
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      success: true,
      data: { productId: PRODUCT, handlingMode: "bulk", branchId: BRANCH, rulePlacement: null },
    });
    expect(createClient).toHaveBeenCalledWith("products.api-handling");
    expect(rpc).toHaveBeenCalledWith("has_branch_permission", {
      p_org_id: ORG,
      p_branch_id: BRANCH,
      p_permission_slug: "warehouse.inventory.read",
    });
  });

  it("refuses without the branch read permission, a session or a branch", async () => {
    rpc.mockResolvedValue({ data: false });
    expect(
      (await call(getHandling, "handling", `?organizationId=${ORG}&branchId=${BRANCH}`)).status
    ).toBe(403);
    getClaims.mockResolvedValue({ data: null });
    expect(
      (await call(getHandling, "handling", `?organizationId=${ORG}&branchId=${BRANCH}`)).status
    ).toBe(401);
    expect((await call(getHandling, "handling", `?organizationId=${ORG}`)).status).toBe(400);
  });
});

describe("GET /api/warehouse/products/:id/suppliers", () => {
  it("returns the suppliers when both products and CRM may be read", async () => {
    const response = await call(getSuppliers, "suppliers", `?organizationId=${ORG}`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ success: true, data: [{ id: "s-1" }] });
    expect(createClient).toHaveBeenCalledWith("products.api-suppliers");
  });

  it("refuses without CRM read", async () => {
    rpc.mockImplementation(async (_name: string, args: { permission: string }) => ({
      data: args.permission !== "crm.parties.read",
    }));
    const response = await call(getSuppliers, "suppliers", `?organizationId=${ORG}`);
    expect(response.status).toBe(403);
  });
});
