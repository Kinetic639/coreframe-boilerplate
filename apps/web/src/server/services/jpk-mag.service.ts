import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import type { JpkMagExport, JpkTaxProfile } from "@/lib/warehouse/jpk-mag-xml";

export type ServiceResult<T> = { success: true; data: T } | { success: false; error: string };

export type JpkWarehouseOption = { id: string; code: string; name: string; branchId: string };

export type DocumentInvoice = {
  invoiceReference: string | null;
  ksefReference: string | null;
  invoiceDate: string | null;
};

function mapDbError(error: { code?: string; message?: string }): string {
  switch (error.code) {
    case "42501":
      return "unauthorized";
    case "23514":
      return "invalid_profile";
    case "P0002":
      return "not_found";
    case "55000":
      return error.message?.includes("already set") ? "invoice_already_set" : "not_posted";
    case "22023":
      if (error.message?.includes("KSeF")) return "invalid_ksef";
      if (error.message?.includes("period")) return "invalid_period";
      return "invalid_input";
    default:
      return "unexpected";
  }
}

export class JpkMagService {
  static async getTaxProfile(
    supabase: SupabaseClient,
    organizationId: string
  ): Promise<ServiceResult<JpkTaxProfile | null>> {
    const { data, error } = await supabase
      .from("organization_tax_profiles")
      .select(
        "nip, full_name, regon, wojewodztwo, powiat, gmina, ulica, nr_domu, nr_lokalu, miejscowosc, kod_pocztowy, kod_urzedu, jpk_mag_method"
      )
      .eq("organization_id", organizationId)
      .maybeSingle();
    if (error) return { success: false, error: mapDbError(error) };
    return { success: true, data: (data as JpkTaxProfile | null) ?? null };
  }

  static async upsertTaxProfile(
    supabase: SupabaseClient,
    organizationId: string,
    profile: Record<string, string | number | null>
  ): Promise<ServiceResult<JpkTaxProfile>> {
    const { data, error } = await supabase.rpc("organization_tax_profile_upsert", {
      p_organization_id: organizationId,
      p_profile: profile,
    });
    if (error) return { success: false, error: mapDbError(error) };
    return { success: true, data: data as JpkTaxProfile };
  }

  static async listWarehouses(
    supabase: SupabaseClient,
    organizationId: string
  ): Promise<ServiceResult<JpkWarehouseOption[]>> {
    const { data, error } = await supabase
      .from("unit_warehouses")
      .select("id, code, name, branch_id")
      .eq("organization_id", organizationId)
      .is("deleted_at", null)
      .order("code");
    if (error) return { success: false, error: mapDbError(error) };
    return {
      success: true,
      data: (data ?? []).map((w) => ({
        id: w.id as string,
        code: w.code as string,
        name: w.name as string,
        branchId: w.branch_id as string,
      })),
    };
  }

  static async exportData(
    supabase: SupabaseClient,
    input: { organizationId: string; warehouseId: string; dateFrom: string; dateTo: string }
  ): Promise<ServiceResult<JpkMagExport>> {
    const { data, error } = await supabase.rpc("inventory_jpk_mag_export", {
      p_organization_id: input.organizationId,
      p_warehouse_id: input.warehouseId,
      p_date_from: input.dateFrom,
      p_date_to: input.dateTo,
    });
    if (error) return { success: false, error: mapDbError(error) };
    return { success: true, data: data as JpkMagExport };
  }

  static async setDocumentInvoice(
    supabase: SupabaseClient,
    input: {
      actorUserId: string;
      organizationId: string;
      movementId: string;
      invoiceReference: string | null;
      ksefReference: string | null;
      invoiceDate: string | null;
    }
  ): Promise<ServiceResult<DocumentInvoice>> {
    const { data, error } = await supabase.rpc("inventory_set_document_invoice", {
      p_actor_user_id: input.actorUserId,
      p_organization_id: input.organizationId,
      p_movement_id: input.movementId,
      p_invoice_reference: input.invoiceReference,
      p_ksef_reference: input.ksefReference,
      p_invoice_date: input.invoiceDate,
    });
    if (error) return { success: false, error: mapDbError(error) };
    const r = (data ?? {}) as Record<string, string | null>;
    return {
      success: true,
      data: {
        invoiceReference: r.invoice_reference ?? null,
        ksefReference: r.ksef_reference ?? null,
        invoiceDate: r.invoice_date ?? null,
      },
    };
  }
}
