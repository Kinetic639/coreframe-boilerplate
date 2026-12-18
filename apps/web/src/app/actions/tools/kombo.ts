"use server";

import { z } from "zod";
import { createClient } from "@/utils/supabase/server";
import { loadDashboardContextV2 } from "@/server/loaders/v2/load-dashboard-context.v2";
import { checkPermission } from "@/lib/utils/permissions";
import {
  PERMISSION_KOMBO_IMPORT,
  PERMISSION_KOMBO_MANAGE,
  PERMISSION_KOMBO_READ,
} from "@repo/contracts/permissions";
import {
  GroupStockService,
  type GroupStockImportRow,
  type GroupStockRequest,
  type GroupStockRequestDraft,
  type GroupStockSettings,
  type GroupStockWarehouse,
  type ServiceResult,
} from "@/server/services/group-stock.service";
import type { NdcRowPayload } from "@/lib/tools/kombo/types";

/**
 * Kombo (group stock) server actions. The database functions check the same
 * permissions again; these checks give a clear "unauthorized" early.
 */

async function requireContext(permission: string) {
  const context = await loadDashboardContextV2();
  const orgId = context?.app.activeOrgId ?? null;
  const userId = context?.user.user?.id ?? null;
  if (!context || !orgId || !userId) return null;
  if (!checkPermission(context.user.permissionSnapshot, permission)) return null;
  return { orgId, userId };
}

const UNAUTHORIZED = { success: false as const, error: "unauthorized" };
const INVALID = { success: false as const, error: "invalid_input" };

const beginSchema = z.object({
  fileName: z.string().trim().min(1).max(255),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  dataDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  rows: z.number().int().min(1).max(1_000_000),
});

export async function komboImportBeginAction(raw: unknown) {
  const ctx = await requireContext(PERMISSION_KOMBO_IMPORT);
  if (!ctx) return UNAUTHORIZED;
  const parsed = beginSchema.safeParse(raw);
  if (!parsed.success) return INVALID;
  return GroupStockService.beginImport(
    await createClient("kombo.import"),
    ctx.orgId,
    parsed.data as Parameters<typeof GroupStockService.beginImport>[2]
  );
}

const rowSchema = z.object({
  l: z.string().max(200),
  n: z.string().min(1).max(100),
  nm: z.string().max(300).nullable(),
  d: z.string().max(100).nullable(),
  dd: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable(),
  q: z.number().finite(),
  v: z.number().finite(),
  dz: z.number().int(),
  m: z.string().min(1).max(200),
  a: z.string().max(50).nullable(),
  qa: z.number().finite().nullable(),
  g: z.string().max(50).nullable(),
});

const addRowsSchema = z.object({
  importId: z.string().uuid(),
  rows: z.array(rowSchema).min(1).max(10_000),
});

export async function komboImportAddRowsAction(raw: unknown) {
  const ctx = await requireContext(PERMISSION_KOMBO_IMPORT);
  if (!ctx) return UNAUTHORIZED;
  const parsed = addRowsSchema.safeParse(raw);
  if (!parsed.success) return INVALID;
  return GroupStockService.addRows(
    await createClient("kombo.import"),
    parsed.data.importId,
    parsed.data.rows as NdcRowPayload[]
  );
}

const importIdSchema = z.object({ importId: z.string().uuid() });

export async function komboImportFinishAction(raw: unknown) {
  const ctx = await requireContext(PERMISSION_KOMBO_IMPORT);
  if (!ctx) return UNAUTHORIZED;
  const parsed = importIdSchema.safeParse(raw);
  if (!parsed.success) return INVALID;
  const supabase = await createClient("kombo.import");
  const result = await GroupStockService.finishImport(supabase, parsed.data.importId);
  // New warehouses of known branches get their branch at once; a failure here
  // does not undo the import.
  if (result.success) await GroupStockService.autolink(supabase, ctx.orgId);
  return result;
}

export async function komboImportAbortAction(raw: unknown) {
  const ctx = await requireContext(PERMISSION_KOMBO_IMPORT);
  if (!ctx) return UNAUTHORIZED;
  const parsed = importIdSchema
    .extend({ reason: z.string().max(500).nullable().optional() })
    .safeParse(raw);
  if (!parsed.success) return INVALID;
  return GroupStockService.abortImport(
    await createClient("kombo.import"),
    parsed.data.importId,
    parsed.data.reason ?? null
  );
}

const searchSchema = z.object({
  numbers: z.array(z.string().trim().min(1).max(100)).min(1).max(1000),
});

export async function komboSearchAction(raw: unknown) {
  const ctx = await requireContext(PERMISSION_KOMBO_READ);
  if (!ctx) return UNAUTHORIZED;
  const parsed = searchSchema.safeParse(raw);
  if (!parsed.success) return INVALID;
  return GroupStockService.search(
    await createClient("kombo.search"),
    ctx.orgId,
    parsed.data.numbers
  );
}

export interface KomboOverviewData {
  imports: (GroupStockImportRow & { created_by_name: string | null })[];
  warehouses: (GroupStockWarehouse & { lots: number; value: number })[];
  settings: GroupStockSettings;
}

/** The failure of a service call (the project is not strict, so no narrowing). */
function failure(r: { success: boolean }): { success: false; error: string } {
  return { success: false, error: (r as { error?: string }).error ?? "unexpected" };
}

export async function komboOverviewAction(): Promise<ServiceResult<KomboOverviewData>> {
  const ctx = await requireContext(PERMISSION_KOMBO_READ);
  if (!ctx) return UNAUTHORIZED;
  const supabase = await createClient("kombo.overview");
  const [imports, warehouses, settings, totals] = await Promise.all([
    GroupStockService.listImports(supabase, ctx.orgId),
    GroupStockService.listWarehouses(supabase, ctx.orgId),
    GroupStockService.getSettings(supabase, ctx.orgId),
    GroupStockService.warehouseTotals(supabase, ctx.orgId),
  ]);
  if (!imports.success) return failure(imports);
  if (!warehouses.success) return failure(warehouses);
  if (!settings.success) return failure(settings);
  if (!totals.success) return failure(totals);
  const names = await GroupStockService.userNames(
    supabase,
    imports.data.map((i) => i.created_by)
  );
  return {
    success: true as const,
    data: {
      imports: imports.data.map((i) => ({ ...i, created_by_name: names[i.created_by] ?? null })),
      warehouses: warehouses.data.map((w) => ({
        ...w,
        lots: totals.data[w.id]?.lots ?? 0,
        value: totals.data[w.id]?.value ?? 0,
      })),
      settings: settings.data,
    },
  };
}

const settingsSchema = z
  .object({
    reject_min_days: z.number().int().min(1).max(3650),
    reject_min_value: z.number().min(0).max(10_000_000),
    value_basis: z.enum(["lot", "part_warehouse"]),
    warn_days: z.number().int().min(1).max(3650),
    stale_after_days: z.number().int().min(1).max(60),
    skip_unavailable: z.boolean(),
    count_days_to_today: z.boolean(),
  })
  .partial();

export async function komboSaveSettingsAction(raw: unknown) {
  const ctx = await requireContext(PERMISSION_KOMBO_MANAGE);
  if (!ctx) return UNAUTHORIZED;
  const parsed = settingsSchema.safeParse(raw);
  if (!parsed.success) return INVALID;
  return GroupStockService.saveSettings(
    await createClient("kombo.settings"),
    ctx.orgId,
    parsed.data
  );
}

const warehouseSchema = z.object({
  warehouseId: z.string().uuid(),
  changes: z
    .object({
      party_id: z.string().uuid().nullable(),
      is_own: z.boolean(),
      included: z.boolean(),
    })
    .partial(),
});

export async function komboUpdateWarehouseAction(raw: unknown) {
  const ctx = await requireContext(PERMISSION_KOMBO_MANAGE);
  if (!ctx) return UNAUTHORIZED;
  const parsed = warehouseSchema.safeParse(raw);
  if (!parsed.success) return INVALID;
  return GroupStockService.updateWarehouse(
    await createClient("kombo.warehouses"),
    parsed.data.warehouseId,
    parsed.data.changes
  );
}

const nullableText = (max: number) => z.string().trim().max(max).nullable();

const branchBookSchema = z.object({
  headName: z.string().trim().min(1).max(200),
  rows: z
    .array(
      z.object({
        row: z.number().int().min(1),
        location: z.string().trim().min(1).max(200),
        unit_code: nullableText(20),
        dealer_code: nullableText(40),
        warehouses: z.array(z.string().trim().min(1).max(300)).max(50),
        address: z
          .object({
            street: nullableText(200),
            building_number: nullableText(40),
            postal_code: nullableText(20),
            city: nullableText(120),
          })
          .nullable(),
        phone: nullableText(80),
        email: nullableText(200),
        contact: nullableText(200),
        notes: nullableText(1000),
      })
    )
    .min(1)
    .max(500),
});

export async function komboImportBranchBookAction(raw: unknown) {
  const ctx = await requireContext(PERMISSION_KOMBO_MANAGE);
  if (!ctx) return UNAUTHORIZED;
  const parsed = branchBookSchema.safeParse(raw);
  if (!parsed.success) return INVALID;
  return GroupStockService.importBranchBook(
    await createClient("kombo.branches"),
    ctx.orgId,
    parsed.data.headName,
    parsed.data.rows
  );
}

const contactMarkSchema = z.object({
  linkId: z.string().uuid(),
  action: z.enum(["verify", "report", "used"]),
  reason: z.string().trim().max(300).nullable().optional(),
});

export async function komboMarkContactAction(raw: unknown) {
  const ctx = await requireContext(PERMISSION_KOMBO_IMPORT);
  if (!ctx) return UNAUTHORIZED;
  const parsed = contactMarkSchema.safeParse(raw);
  if (!parsed.success) return INVALID;
  return GroupStockService.markContact(
    await createClient("kombo.contacts"),
    ctx.orgId,
    parsed.data.linkId,
    parsed.data.action,
    parsed.data.reason ?? null
  );
}

const partySchema = z.object({ partyId: z.string().uuid() });

export async function komboBranchCardAction(raw: unknown) {
  const ctx = await requireContext(PERMISSION_KOMBO_READ);
  if (!ctx) return UNAUTHORIZED;
  const parsed = partySchema.safeParse(raw);
  if (!parsed.success) return INVALID;
  return GroupStockService.branchCard(
    await createClient("kombo.branch_card"),
    ctx.orgId,
    parsed.data.partyId
  );
}

const uuid = z.string().uuid();
const requestLineSchema = z.object({
  part_number: z.string().trim().min(1).max(100),
  part_name: z.string().max(300).nullable(),
  qty: z.number().positive().max(100_000),
  warehouse_id: uuid.nullable(),
  warehouse: z.string().max(300).nullable(),
  doc_number: z.string().max(100).nullable(),
  doc_date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable(),
  days: z.number().int().nullable(),
  value: z.number().nullable(),
  blocks: z.boolean(),
});
const requestsSchema = z.object({
  requests: z
    .array(
      z.object({
        party_id: uuid.nullable(),
        location: z.string().trim().min(1).max(200),
        party_contact_id: uuid.nullable(),
        to: z.array(z.string().trim().email().max(200)).max(10),
        subject: z.string().max(300).nullable(),
        order_ref: z.string().max(100).nullable(),
        remind_days: z.number().int().min(1).max(60).nullable(),
        lines: z.array(requestLineSchema).min(1).max(200),
      })
    )
    .min(1)
    .max(50),
});

/** Saves requests to branches (one per branch) before the e-mails open. */
export async function komboCreateRequestsAction(raw: unknown) {
  const ctx = await requireContext(PERMISSION_KOMBO_IMPORT);
  if (!ctx) return UNAUTHORIZED;
  const parsed = requestsSchema.safeParse(raw);
  if (!parsed.success) return INVALID;
  return GroupStockService.createRequests(
    await createClient("kombo.requests"),
    ctx.orgId,
    parsed.data.requests as GroupStockRequestDraft[]
  );
}

const statusSchema = z.object({
  requestId: uuid,
  status: z.enum(["sent", "confirmed", "in_transit", "received", "rejected", "cancelled"]),
  note: z.string().max(500).nullable().optional(),
  remindOn: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional(),
});

export async function komboSetRequestStatusAction(raw: unknown) {
  const ctx = await requireContext(PERMISSION_KOMBO_IMPORT);
  if (!ctx) return UNAUTHORIZED;
  const parsed = statusSchema.safeParse(raw);
  if (!parsed.success) return INVALID;
  return GroupStockService.setRequestStatus(
    await createClient("kombo.requests"),
    ctx.orgId,
    parsed.data as Parameters<typeof GroupStockService.setRequestStatus>[2]
  );
}

export type KomboRequest = GroupStockRequest & { created_by_name: string | null };

export async function komboRequestsAction(): Promise<ServiceResult<KomboRequest[]>> {
  const ctx = await requireContext(PERMISSION_KOMBO_READ);
  if (!ctx) return UNAUTHORIZED;
  const supabase = await createClient("kombo.requests");
  const result = await GroupStockService.listRequests(supabase, ctx.orgId);
  if (!result.success) return failure(result);
  const names = await GroupStockService.userNames(
    supabase,
    result.data.map((r) => r.created_by).filter((id): id is string => !!id)
  );
  return {
    success: true,
    data: result.data.map((r) => ({
      ...r,
      created_by_name: r.created_by ? (names[r.created_by] ?? null) : null,
    })),
  };
}
