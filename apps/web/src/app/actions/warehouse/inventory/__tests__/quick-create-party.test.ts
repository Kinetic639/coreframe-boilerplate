/**
 * @vitest-environment node
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/utils/supabase/server", () => ({
  createClient: vi.fn(),
}));

vi.mock("@/server/loaders/v2/load-dashboard-context.v2", () => ({
  loadDashboardContextV2: vi.fn(),
}));

vi.mock("@/server/guards/entitlements-guards", () => ({
  entitlements: { requireModuleAccess: vi.fn().mockResolvedValue(undefined) },
  mapEntitlementError: vi.fn().mockReturnValue(null),
}));

vi.mock("@/server/services/event.service", () => ({
  eventService: { emit: vi.fn().mockResolvedValue({ success: true }) },
}));

vi.mock("@/server/audit/record-activity", () => ({
  recordActivity: vi.fn(),
  withActivity: vi.fn(async (result: unknown, build: (ok: unknown) => unknown) => {
    const value = (await result) as { success: boolean };
    if (value.success) await build(value);
    return value;
  }),
}));

vi.mock("@/server/crm/friendly-error", () => ({
  friendlyCrmResult: vi.fn(async (result: unknown) => result),
}));

vi.mock("@/server/services/crm-parties.service", () => ({
  CrmPartiesService: { quickCreate: vi.fn() },
}));

vi.mock("@/server/services/organization.service", () => ({
  OrganizationEntityNumbersService: { resolveParty: vi.fn(), lookup: vi.fn() },
}));

import { quickCreateCrmPartyForMovementAction } from "../index";
import { createClient } from "@/utils/supabase/server";
import { loadDashboardContextV2 } from "@/server/loaders/v2/load-dashboard-context.v2";
import { withActivity } from "@/server/audit/record-activity";
import { CrmPartiesService } from "@/server/services/crm-parties.service";
import { OrganizationEntityNumbersService } from "@/server/services/organization.service";
import {
  CRM_PARTIES_CREATE,
  CRM_PARTIES_QUICK_CREATE,
  CRM_PARTIES_READ,
  MODULE_WAREHOUSE_ACCESS,
  WAREHOUSE_INVENTORY_OPERATE,
  WAREHOUSE_READ,
} from "@/lib/constants/permissions";

const ORG_ID = "11111111-1111-4111-8111-111111111111";
const BRANCH_ID = "22222222-2222-4222-8222-222222222222";
const USER_ID = "33333333-3333-4333-8333-333333333333";
const PARTY_ID = "44444444-4444-4444-8444-444444444444";

function makeContext(allow: string[]) {
  return {
    app: { activeOrgId: ORG_ID, activeBranchId: BRANCH_ID },
    user: {
      user: { id: USER_ID },
      permissionSnapshot: {
        allow: [MODULE_WAREHOUSE_ACCESS, WAREHOUSE_READ, ...allow],
        deny: [],
      },
    },
  };
}

const LOOKUP = {
  entity_type: "crm_party" as const,
  entity_number: 12,
  party: { id: PARTY_ID, counterparty_number: 12, display_name: "Hurtownia" },
};

beforeEach(() => {
  vi.clearAllMocks();
  const chain: Record<string, unknown> = {};
  for (const m of ["select", "eq", "is"]) chain[m] = () => chain;
  chain.maybeSingle = async () => ({ data: { counterparty_number: 12 }, error: null });
  vi.mocked(createClient).mockResolvedValue({ from: () => chain } as never);
  vi.mocked(OrganizationEntityNumbersService.resolveParty).mockResolvedValue({
    success: true,
    data: LOOKUP,
  } as never);
});

describe("quickCreateCrmPartyForMovementAction", () => {
  it("refuses without the quick create or create permission", async () => {
    vi.mocked(loadDashboardContextV2).mockResolvedValue(
      makeContext([WAREHOUSE_INVENTORY_OPERATE, CRM_PARTIES_READ]) as never
    );

    const result = await quickCreateCrmPartyForMovementAction({ display_name: "Hurtownia" });

    expect(result).toEqual({ success: false, error: "Unauthorized" });
    expect(CrmPartiesService.quickCreate).not.toHaveBeenCalled();
  });

  it("refuses without movement rights even with the CRM create permission", async () => {
    vi.mocked(loadDashboardContextV2).mockResolvedValue(
      makeContext([CRM_PARTIES_CREATE, CRM_PARTIES_READ]) as never
    );

    const result = await quickCreateCrmPartyForMovementAction({ display_name: "Hurtownia" });

    expect(result).toEqual({ success: false, error: "Unauthorized" });
  });

  it("creates the counterparty, logs it and returns it filled like a number lookup", async () => {
    vi.mocked(loadDashboardContextV2).mockResolvedValue(
      makeContext([
        WAREHOUSE_INVENTORY_OPERATE,
        CRM_PARTIES_READ,
        CRM_PARTIES_QUICK_CREATE,
      ]) as never
    );
    vi.mocked(CrmPartiesService.quickCreate).mockResolvedValue({
      success: true,
      data: { party_id: PARTY_ID, created: true, display_name: "Hurtownia" },
    });

    const result = await quickCreateCrmPartyForMovementAction({
      display_name: " Hurtownia ",
      tax_id: "526-104-08-28",
      address: { street: "Prosta", city: "Warszawa" },
    });

    expect(CrmPartiesService.quickCreate).toHaveBeenCalledWith(
      expect.anything(),
      ORG_ID,
      expect.objectContaining({ display_name: "Hurtownia", role: "supplier" })
    );
    expect(result).toEqual({ success: true, data: { lookup: LOOKUP, created: true } });
    const build = vi.mocked(withActivity).mock.calls[0][1];
    expect(
      await build({
        success: true,
        data: { party_id: PARTY_ID, created: true, display_name: "Hurtownia" },
      } as never)
    ).toMatchObject({
      actionKey: "crm.party.created",
      entityId: PARTY_ID,
      metadata: { name: "Hurtownia", source: "warehouse_document" },
    });
    expect(
      await build({
        success: true,
        data: { party_id: PARTY_ID, created: false, display_name: "Hurtownia" },
      } as never)
    ).toBeNull();
  });

  it("refuses a NIP with a wrong check digit before calling the database", async () => {
    vi.mocked(loadDashboardContextV2).mockResolvedValue(
      makeContext([WAREHOUSE_INVENTORY_OPERATE, CRM_PARTIES_READ, CRM_PARTIES_CREATE]) as never
    );

    const result = await quickCreateCrmPartyForMovementAction({
      display_name: "Hurtownia",
      tax_id: "5261040827",
    });

    expect(result).toEqual({ success: false, error: "crm_invalid_tax_id" });
    expect(CrmPartiesService.quickCreate).not.toHaveBeenCalled();
  });
});
