/**
 * @vitest-environment node
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { CrmRegistryService, WHITELIST_DAILY_LIMIT } from "../crm-registry.service";
import { RegistryUnavailableError, type RegistryCompany } from "@/server/crm/registries";

const ORG_ID = "11111111-1111-4111-8111-111111111111";
const NOW = new Date("2026-12-08T10:00:00Z");

const COMPANY: RegistryCompany = {
  source: "whitelist",
  found: true,
  valid: null,
  name: "HURTOWNIA",
  tax_id: "5261040828",
  country_code: "PL",
  regon: null,
  krs: null,
  vat_status: "active",
  address: null,
  bank_accounts: [],
  request_id: "r1",
  checked_at: NOW.toISOString(),
};

function supabaseMock(options: { cached?: unknown; quota?: boolean } = {}) {
  const upsert = vi.fn().mockResolvedValue({ error: null });
  const chain = {
    select: () => chain,
    eq: () => chain,
    maybeSingle: async () => ({ data: options.cached ?? null, error: null }),
    upsert,
  };
  return {
    upsert,
    client: {
      from: vi.fn(() => chain),
      rpc: vi.fn().mockResolvedValue({ data: options.quota ?? true, error: null }),
    },
  };
}

function fetchers(overrides: Partial<Parameters<typeof CrmRegistryService.lookup>[3]> = {}) {
  return {
    whitelist: vi.fn().mockResolvedValue(COMPANY),
    vies: vi.fn(),
    now: () => NOW,
    ...overrides,
  };
}

describe("CrmRegistryService.lookup", () => {
  it("refuses a NIP with a wrong check digit before asking anyone", async () => {
    const supabase = supabaseMock();
    const f = fetchers();

    const result = await CrmRegistryService.lookup(
      supabase.client as never,
      ORG_ID,
      "5261040827",
      f
    );

    expect(result).toEqual({ success: false, error: "crm_invalid_tax_id" });
    expect(supabase.client.rpc).not.toHaveBeenCalled();
    expect(f.whitelist).not.toHaveBeenCalled();
  });

  it("answers from a fresh cache without using the daily limit", async () => {
    const supabase = supabaseMock({
      cached: { payload: COMPANY, fetched_at: "2026-12-08T01:00:00Z" },
    });
    const f = fetchers();

    const result = await CrmRegistryService.lookup(
      supabase.client as never,
      ORG_ID,
      "PL 526-104-08-28",
      f
    );

    expect(result).toEqual({ success: true, data: { ...COMPANY, cached: true } });
    expect(supabase.client.rpc).not.toHaveBeenCalled();
    expect(f.whitelist).not.toHaveBeenCalled();
  });

  it("asks the white list after a day, counts it and caches the answer", async () => {
    const supabase = supabaseMock({
      cached: { payload: COMPANY, fetched_at: "2026-12-07T09:00:00Z" },
    });
    const f = fetchers();

    const result = await CrmRegistryService.lookup(
      supabase.client as never,
      ORG_ID,
      "5261040828",
      f
    );

    expect(result.success && result.data.cached).toBe(false);
    expect(supabase.client.rpc).toHaveBeenCalledWith("crm_registry_take_quota", {
      p_org: ORG_ID,
      p_source: "whitelist",
      p_limit: WHITELIST_DAILY_LIMIT,
    });
    expect(f.whitelist).toHaveBeenCalledWith("5261040828", fetch, NOW);
    expect(supabase.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        organization_id: ORG_ID,
        source: "whitelist",
        identifier: "5261040828",
      }),
      { onConflict: "organization_id,source,identifier" }
    );
  });

  it("stops at the daily limit", async () => {
    const supabase = supabaseMock({ quota: false });
    const f = fetchers();

    const result = await CrmRegistryService.lookup(
      supabase.client as never,
      ORG_ID,
      "5261040828",
      f
    );

    expect(result).toEqual({ success: false, error: "crm_registry_limit" });
    expect(f.whitelist).not.toHaveBeenCalled();
  });

  it("asks VIES for an EU VAT number and reports an outage", async () => {
    const supabase = supabaseMock();
    const f = fetchers({
      vies: vi.fn().mockRejectedValue(new RegistryUnavailableError("down")),
    });

    const result = await CrmRegistryService.lookup(
      supabase.client as never,
      ORG_ID,
      "DE123456789",
      f
    );

    expect(f.vies).toHaveBeenCalledWith("DE", "123456789", fetch, NOW);
    expect(result).toEqual({ success: false, error: "crm_registry_unavailable" });
  });
});
