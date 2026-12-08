import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { classifyTaxId, isValidNip } from "@/lib/crm/tax-id";
import {
  fetchVies,
  fetchWhitelistByNip,
  RegistryUnavailableError,
  type RegistryCompany,
  type RegistrySource,
} from "@/server/crm/registries";
import type { ServiceResult } from "./crm-parties.service";

/** A cached answer is reused for a day. */
export const REGISTRY_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
/**
 * The white list allows 100 searches a day from one address; the app keeps a
 * margin for retries and for the status checks of the same address.
 */
export const WHITELIST_DAILY_LIMIT = 90;
/** VIES has no published daily cap; this only stops a runaway loop. */
export const VIES_DAILY_LIMIT = 2000;

export type RegistryLookupResult = RegistryCompany & { cached: boolean };

type Fetchers = {
  whitelist: typeof fetchWhitelistByNip;
  vies: typeof fetchVies;
  now: () => Date;
};

const defaultFetchers: Fetchers = {
  whitelist: fetchWhitelistByNip,
  vies: fetchVies,
  now: () => new Date(),
};

export const CrmRegistryService = {
  /**
   * Company data for a tax id: a Polish NIP from the VAT white list, an EU
   * VAT number from VIES. Answers are cached per organization for 24 hours;
   * white list searches count against the shared daily limit.
   */
  async lookup(
    supabase: SupabaseClient,
    orgId: string,
    taxId: string,
    fetchers: Fetchers = defaultFetchers
  ): Promise<ServiceResult<RegistryLookupResult>> {
    const id = classifyTaxId(taxId);
    if (id.kind === "nip" && !isValidNip(id.normalized)) {
      return { success: false, error: "crm_invalid_tax_id" };
    }
    if (id.kind === "other" || !id.country || !id.number || !id.normalized) {
      return { success: false, error: "crm_invalid_tax_id" };
    }

    const source: RegistrySource = id.kind === "nip" ? "whitelist" : "vies";
    const identifier = id.normalized;
    const now = fetchers.now();

    const { data: cached } = await supabase
      .from("crm_registry_cache")
      .select("payload, fetched_at")
      .eq("organization_id", orgId)
      .eq("source", source)
      .eq("identifier", identifier)
      .maybeSingle();
    const cachedRow = cached as { payload: RegistryCompany; fetched_at: string } | null;
    if (
      cachedRow &&
      now.getTime() - new Date(cachedRow.fetched_at).getTime() < REGISTRY_CACHE_TTL_MS
    ) {
      return { success: true, data: { ...cachedRow.payload, cached: true } };
    }

    const { data: allowed, error: quotaError } = await supabase.rpc("crm_registry_take_quota", {
      p_org: orgId,
      p_source: source,
      p_limit: source === "whitelist" ? WHITELIST_DAILY_LIMIT : VIES_DAILY_LIMIT,
    });
    if (quotaError) return { success: false, error: quotaError.message };
    if (!allowed) return { success: false, error: "crm_registry_limit" };

    let company: RegistryCompany;
    try {
      company =
        source === "whitelist"
          ? await fetchers.whitelist(id.number, fetch, now)
          : await fetchers.vies(id.country, id.number, fetch, now);
    } catch (error) {
      if (error instanceof RegistryUnavailableError) {
        console.error("[crm] registry unavailable:", source, error.message);
        return { success: false, error: "crm_registry_unavailable" };
      }
      throw error;
    }

    // A failed cache write does not lose the answer.
    const { error: cacheError } = await supabase.from("crm_registry_cache").upsert(
      {
        organization_id: orgId,
        source,
        identifier,
        payload: company,
        fetched_at: now.toISOString(),
      },
      { onConflict: "organization_id,source,identifier" }
    );
    if (cacheError) console.error("[crm] registry cache write failed:", cacheError.message);

    return { success: true, data: { ...company, cached: false } };
  },
};
