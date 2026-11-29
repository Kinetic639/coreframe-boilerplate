import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  normalizeImportedSku,
  normalizeImportedUnitCode,
  normalizeImportToken,
  skuCollisionFingerprint,
} from "@/lib/warehouse/import-utils";
import type { ServiceResult } from "./inventory-products.service";

export type ImportResolution<T> =
  | { status: "resolved"; value: T; matches: T[] }
  | { status: "missing"; value: null; matches: [] }
  | { status: "ambiguous"; value: null; matches: T[] };

export type VariantImportCandidate = {
  id: string;
  product_id: string;
  sku: string | null;
  barcode: string | null;
  unit_id: string | null;
};

export type UnitImportCandidate = {
  id: string;
  code: string | null;
  name: string | null;
};

export type WarehouseImportResolverContext = {
  variantsByExactToken: Map<string, VariantImportCandidate[]>;
  variantsByFingerprint: Map<string, VariantImportCandidate[]>;
  unitsByExactToken: Map<string, UnitImportCandidate[]>;
  unitsByFingerprint: Map<string, UnitImportCandidate[]>;
};

function pushCandidate<T>(map: Map<string, T[]>, key: string, candidate: T) {
  if (!key) return;
  map.set(key, [...(map.get(key) ?? []), candidate]);
}

function uniqueById<T extends { id: string }>(items: T[]) {
  return Array.from(new Map(items.map((item) => [item.id, item])).values());
}

function resolutionFromMatches<T extends { id: string }>(matches: T[]): ImportResolution<T> {
  const uniqueMatches = uniqueById(matches);
  if (uniqueMatches.length === 1) {
    return { status: "resolved", value: uniqueMatches[0], matches: uniqueMatches };
  }
  if (uniqueMatches.length > 1) {
    return { status: "ambiguous", value: null, matches: uniqueMatches };
  }
  return { status: "missing", value: null, matches: [] };
}

export class WarehouseImportResolverService {
  static async buildContext(
    supabase: SupabaseClient,
    orgId: string
  ): Promise<ServiceResult<WarehouseImportResolverContext>> {
    const [variantsRes, unitsRes, codesRes] = await Promise.all([
      (supabase as any)
        .from("inventory_variants")
        .select("id, product_id, sku, barcode")
        .eq("organization_id", orgId)
        .eq("status", "active")
        .is("deleted_at", null),
      (supabase as any)
        .from("inventory_units")
        .select("id, code, name")
        .eq("organization_id", orgId)
        .is("deleted_at", null),
      // Other codes of a variant (an old supplier code, the OE number) match
      // like its SKU, so a delivery under an old code finds the product.
      (supabase as any)
        .from("inventory_variant_codes")
        .select("variant_id, code")
        .eq("organization_id", orgId)
        .is("deleted_at", null),
    ]);

    if (variantsRes.error) return { success: false, error: variantsRes.error.message };
    if (unitsRes.error) return { success: false, error: unitsRes.error.message };
    // Before the codes migration is applied the table does not exist: match
    // by SKU and barcode only, as before.
    if (codesRes.error && codesRes.error.code !== "42P01" && codesRes.error.code !== "PGRST205") {
      return { success: false, error: codesRes.error.message };
    }
    const codesByVariant = new Map<string, string[]>();
    for (const row of (codesRes.error ? [] : (codesRes.data ?? [])) as Array<{
      variant_id: string;
      code: string;
    }>) {
      const list = codesByVariant.get(row.variant_id) ?? [];
      list.push(row.code);
      codesByVariant.set(row.variant_id, list);
    }

    const variants = (variantsRes.data ?? []) as Array<{
      id: string;
      product_id: string;
      sku: string | null;
      barcode: string | null;
    }>;
    const units = (unitsRes.data ?? []) as UnitImportCandidate[];
    const validUnitIds = new Set(units.map((unit) => unit.id));
    const productIds = [...new Set(variants.map((row) => row.product_id).filter(Boolean))];
    const productsById = new Map<string, { base_unit_id: string | null }>();
    if (productIds.length > 0) {
      const productsRes = await (supabase as any)
        .from("inventory_products")
        .select("id, base_unit_id")
        .eq("organization_id", orgId)
        .is("deleted_at", null)
        .in("id", productIds);
      if (productsRes.error) return { success: false, error: productsRes.error.message };
      for (const product of productsRes.data ?? []) {
        productsById.set(product.id, { base_unit_id: product.base_unit_id ?? null });
      }
    }

    const context: WarehouseImportResolverContext = {
      variantsByExactToken: new Map(),
      variantsByFingerprint: new Map(),
      unitsByExactToken: new Map(),
      unitsByFingerprint: new Map(),
    };

    for (const row of variants) {
      const product = productsById.get(row.product_id);
      const candidate: VariantImportCandidate = {
        id: row.id,
        product_id: row.product_id,
        sku: row.sku,
        barcode: row.barcode,
        unit_id:
          product?.base_unit_id && validUnitIds.has(product.base_unit_id)
            ? product.base_unit_id
            : null,
      };
      for (const raw of [row.sku, row.barcode, ...(codesByVariant.get(row.id) ?? [])]) {
        pushCandidate(context.variantsByExactToken, normalizeImportToken(raw), candidate);
        pushCandidate(context.variantsByFingerprint, skuCollisionFingerprint(raw), candidate);
      }
    }

    for (const row of units) {
      for (const raw of [row.code, row.name]) {
        pushCandidate(context.unitsByExactToken, normalizeImportToken(raw), row);
        pushCandidate(context.unitsByFingerprint, skuCollisionFingerprint(raw), row);
      }
    }

    return { success: true, data: context };
  }

  static resolveVariant(
    context: WarehouseImportResolverContext,
    rawValue: string | null | undefined
  ): ImportResolution<VariantImportCandidate> {
    const normalizedSku = normalizeImportedSku(rawValue);
    const exact = normalizeImportToken(normalizedSku || rawValue);
    if (!exact) return { status: "missing", value: null, matches: [] };
    const exactResolution = resolutionFromMatches(context.variantsByExactToken.get(exact) ?? []);
    if (exactResolution.status !== "missing") return exactResolution;

    const fingerprint = skuCollisionFingerprint(normalizedSku || rawValue);
    if (!fingerprint) return exactResolution;
    return resolutionFromMatches(context.variantsByFingerprint.get(fingerprint) ?? []);
  }

  static resolveUnit(
    context: WarehouseImportResolverContext,
    rawValue: string | null | undefined
  ): ImportResolution<UnitImportCandidate> {
    const normalizedUnit = normalizeImportedUnitCode(rawValue);
    const exact = normalizeImportToken(normalizedUnit || rawValue);
    if (!exact) return { status: "missing", value: null, matches: [] };
    const exactResolution = resolutionFromMatches(context.unitsByExactToken.get(exact) ?? []);
    if (exactResolution.status !== "missing") return exactResolution;

    const fingerprint = skuCollisionFingerprint(normalizedUnit || rawValue);
    if (!fingerprint) return exactResolution;
    return resolutionFromMatches(context.unitsByFingerprint.get(fingerprint) ?? []);
  }
}
