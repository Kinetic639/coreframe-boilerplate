"use server";

import { z } from "zod";
import { createClient } from "@/utils/supabase/server";
import { loadDashboardContextV2 } from "@/server/loaders/v2/load-dashboard-context.v2";
import { checkPermission } from "@/lib/utils/permissions";
import {
  WAREHOUSE_INVENTORY_OPERATE,
  WAREHOUSE_REPORTS_READ,
  WAREHOUSE_SETTINGS_MANAGE,
} from "@/lib/constants/permissions";
import { JpkMagService } from "@/server/services/jpk-mag.service";
import { buildJpkMagXml, isValidKsefNumber } from "@/lib/warehouse/jpk-mag-xml";

async function requireContext(permission: string) {
  const context = await loadDashboardContextV2();
  const orgId = context?.app.activeOrgId ?? null;
  const userId = context?.user.user?.id ?? null;
  if (!context || !orgId || !userId) return null;
  if (!checkPermission(context.user.permissionSnapshot, permission)) return null;
  return { orgId, userId };
}

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => (v ? v : null));

const taxProfileSchema = z.object({
  nip: z
    .string()
    .transform((v) => v.replace(/[^0-9]/g, ""))
    .pipe(z.string().regex(/^[0-9]{10}$/)),
  full_name: z.string().trim().min(1).max(240),
  regon: z
    .string()
    .optional()
    .nullable()
    .transform((v) => (v ?? "").replace(/[^0-9]/g, "") || null)
    .pipe(
      z
        .string()
        .regex(/^([0-9]{9}|[0-9]{14})$/)
        .nullable()
    ),
  wojewodztwo: z.string().trim().min(1).max(36),
  powiat: z.string().trim().min(1).max(36),
  gmina: z.string().trim().min(1).max(36),
  ulica: optionalText(65),
  nr_domu: z.string().trim().min(1).max(9),
  nr_lokalu: optionalText(10),
  miejscowosc: z.string().trim().min(1).max(56),
  kod_pocztowy: z
    .string()
    .trim()
    .regex(/^[0-9]{2}-[0-9]{3}$/),
  kod_urzedu: z
    .string()
    .trim()
    .regex(/^[0-9]{4}$/),
  jpk_mag_method: z.coerce.number().int().min(1).max(4),
});

export async function saveTaxProfileAction(rawInput: unknown) {
  try {
    const ctx = await requireContext(WAREHOUSE_SETTINGS_MANAGE);
    if (!ctx) return { success: false as const, error: "unauthorized" };
    const parsed = taxProfileSchema.safeParse(rawInput);
    if (!parsed.success) {
      return {
        success: false as const,
        error: "invalid_profile",
        fields: parsed.error.errors.map((e) => String(e.path[0])),
      };
    }
    const supabase = await createClient();
    return JpkMagService.upsertTaxProfile(supabase, ctx.orgId, parsed.data);
  } catch {
    return { success: false as const, error: "unexpected" };
  }
}

const exportSchema = z
  .object({
    warehouseId: z.string().uuid(),
    dateFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    dateTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  })
  .refine((v) => v.dateFrom <= v.dateTo, { message: "invalid_period" });

export type JpkMagExportResult =
  | {
      success: true;
      data: {
        xml: string;
        fileName: string;
        documentCount: number;
        sections: Record<string, number>;
      };
    }
  | { success: false; error: string };

/** Builds the JPK_MAG(2) XML of one magazyn and period. */
export async function exportJpkMagAction(rawInput: unknown): Promise<JpkMagExportResult> {
  try {
    const ctx = await requireContext(WAREHOUSE_REPORTS_READ);
    if (!ctx) return { success: false, error: "unauthorized" };
    const parsed = exportSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false, error: "invalid_period" };
    const supabase = await createClient();
    const result = await JpkMagService.exportData(supabase, {
      organizationId: ctx.orgId,
      warehouseId: parsed.data.warehouseId as string,
      dateFrom: parsed.data.dateFrom as string,
      dateTo: parsed.data.dateTo as string,
    });
    if ("error" in result) return { success: false, error: result.error };
    const built = buildJpkMagXml(result.data);
    if ("error" in built) return { success: false, error: built.error };
    return {
      success: true,
      data: {
        xml: built.xml,
        fileName: built.fileName,
        documentCount: result.data.documents.length,
        sections: result.data.documents.reduce<Record<string, number>>((acc, d) => {
          acc[d.section] = (acc[d.section] ?? 0) + 1;
          return acc;
        }, {}),
      },
    };
  } catch {
    return { success: false, error: "unexpected" };
  }
}

const invoiceSchema = z
  .object({
    movementId: z.string().uuid(),
    invoiceReference: optionalText(256),
    ksefReference: optionalText(64).transform((v) => (v ? v.toUpperCase() : null)),
    invoiceDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional()
      .nullable()
      .or(z.literal("").transform(() => null)),
  })
  .refine((v) => v.invoiceReference || v.ksefReference || v.invoiceDate, {
    message: "invoice_empty",
  });

/** Fills the invoice number, KSeF number and invoice date of a posted document, once. */
export async function setDocumentInvoiceAction(rawInput: unknown) {
  try {
    const ctx = await requireContext(WAREHOUSE_INVENTORY_OPERATE);
    if (!ctx) return { success: false as const, error: "unauthorized" };
    const parsed = invoiceSchema.safeParse(rawInput);
    if (!parsed.success) {
      const empty = parsed.error.errors.some((e) => e.message === "invoice_empty");
      return { success: false as const, error: empty ? "invoice_empty" : "invalid_input" };
    }
    if (parsed.data.ksefReference && !isValidKsefNumber(parsed.data.ksefReference)) {
      return { success: false as const, error: "invalid_ksef" };
    }
    const supabase = await createClient();
    return JpkMagService.setDocumentInvoice(supabase, {
      actorUserId: ctx.userId,
      organizationId: ctx.orgId,
      movementId: parsed.data.movementId,
      invoiceReference: parsed.data.invoiceReference,
      ksefReference: parsed.data.ksefReference,
      invoiceDate: parsed.data.invoiceDate ?? null,
    });
  } catch {
    return { success: false as const, error: "unexpected" };
  }
}
