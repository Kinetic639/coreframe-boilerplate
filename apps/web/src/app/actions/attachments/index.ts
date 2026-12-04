"use server";

import { createClient } from "@/utils/supabase/server";
import { loadDashboardContextV2 } from "@/server/loaders/v2/load-dashboard-context.v2";
import { checkPermission } from "@/lib/utils/permissions";
import {
  deleteAttachmentSchema,
  listAttachmentsSchema,
  MAX_ATTACHMENT_BATCH_SIZE,
  registerAttachmentsSchema,
  type ListAttachmentsInput,
} from "@/lib/validations/attachments";
import { getCommentTargetDescriptor } from "@/server/comments/target-registry";
import {
  AttachmentsService,
  type AppAttachment,
  type UploadedAttachmentFile,
} from "@/server/services/attachments.service";
import { getAuthUser } from "@/server/auth/get-auth-user";
import { recordActivity } from "@/server/audit/record-activity";

type ActionResult<T> = { success: true; data: T } | { success: false; error: string };

async function getAuthedContext() {
  const supabase = await createClient();
  const context = await loadDashboardContextV2();
  if (!context?.app.activeOrgId) return null;
  const {
    data: { user },
  } = await getAuthUser();
  if (!user) return null;
  return { supabase, context, userId: user.id, orgId: context.app.activeOrgId };
}

type Ctx = NonNullable<Awaited<ReturnType<typeof getAuthedContext>>>;

async function repairOrderBranch(ctx: Ctx, repairOrderId: string): Promise<string | null> {
  try {
    const { data } = await ctx.supabase
      .from("repair_orders")
      .select("branch_id")
      .eq("id", repairOrderId)
      .maybeSingle();
    return (data as { branch_id: string | null } | null)?.branch_id ?? null;
  } catch {
    return null;
  }
}

/**
 * Activity entry for files added to a target. Only repair orders: chat files
 * are private, and helpdesk and planning keep their own module history.
 */
async function recordAttachmentsAdded(
  ctx: Ctx,
  target: ListAttachmentsInput,
  result: ActionResult<AppAttachment[]>
): Promise<void> {
  if (!result.success || result.data.length === 0) return;
  if (target.targetType !== "workshop.repair_order") return;
  recordActivity({
    actionKey: "workshop.attachments.added",
    actorUserId: ctx.userId,
    organizationId: ctx.orgId,
    branchId: await repairOrderBranch(ctx, target.targetId),
    entityType: "repair_order",
    entityId: target.targetId,
    metadata: {
      count: result.data.length,
      file_name: result.data[0].file_name,
      file_names: result.data.map((a) => a.file_name),
    },
  });
}

function firstZodError(error: { issues?: Array<{ message: string }>; message: string }): string {
  return error.issues?.[0]?.message ?? error.message;
}

function filesFromFormData(formData: FormData): File[] {
  return formData
    .getAll("files")
    .filter(
      (value): value is File =>
        typeof value === "object" &&
        value !== null &&
        "name" in value &&
        "size" in value &&
        "type" in value &&
        typeof value.size === "number" &&
        value.size > 0
    )
    .slice(0, MAX_ATTACHMENT_BATCH_SIZE);
}

export async function listAttachmentsForTargetAction(
  rawInput: unknown
): Promise<ActionResult<AppAttachment[]>> {
  try {
    const parsed = listAttachmentsSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false, error: firstZodError(parsed.error) };

    const descriptor = getCommentTargetDescriptor(parsed.data.targetType);
    if (!descriptor) return { success: false, error: "Unsupported attachment target type" };

    const ctx = await getAuthedContext();
    if (!ctx) return { success: false, error: "Unauthorized" };

    if (!checkPermission(ctx.context.user.permissionSnapshot, descriptor.requiredReadPermission)) {
      return { success: false, error: "Insufficient permissions" };
    }

    return AttachmentsService.listForTarget(ctx.supabase, ctx.orgId, ctx.userId, parsed.data);
  } catch (error) {
    console.error("[listAttachmentsForTargetAction] Unexpected error", error);
    return { success: false, error: "Unexpected error" };
  }
}

export async function uploadAttachmentsAction(
  formData: FormData
): Promise<ActionResult<AppAttachment[]>> {
  try {
    const rawInput: ListAttachmentsInput = {
      targetType: String(formData.get("targetType") ?? ""),
      targetId: String(formData.get("targetId") ?? ""),
    };
    const parsed = listAttachmentsSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false, error: firstZodError(parsed.error) };

    const descriptor = getCommentTargetDescriptor(parsed.data.targetType);
    if (!descriptor) return { success: false, error: "Unsupported attachment target type" };

    const ctx = await getAuthedContext();
    if (!ctx) return { success: false, error: "Unauthorized" };

    const attachPermission =
      descriptor.requiredAttachmentPermission ?? descriptor.requiredCommentPermission;
    if (!checkPermission(ctx.context.user.permissionSnapshot, attachPermission)) {
      return { success: false, error: "Insufficient permissions" };
    }

    const files = filesFromFormData(formData);
    if (files.length === 0) return { success: false, error: "No files selected" };

    const result = await AttachmentsService.uploadForTarget(
      ctx.supabase,
      ctx.orgId,
      ctx.userId,
      parsed.data,
      files
    );
    await recordAttachmentsAdded(ctx, parsed.data, result);
    return result;
  } catch (error) {
    console.error("[uploadAttachmentsAction] Unexpected error", error);
    return { success: false, error: "Unexpected error" };
  }
}

/** Records files the browser already uploaded to storage (see useUploadAttachmentsMutation). */
export async function registerAttachmentsAction(
  rawInput: unknown
): Promise<ActionResult<AppAttachment[]>> {
  try {
    const parsed = registerAttachmentsSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false, error: firstZodError(parsed.error) };

    const descriptor = getCommentTargetDescriptor(parsed.data.targetType);
    if (!descriptor) return { success: false, error: "Unsupported attachment target type" };

    const ctx = await getAuthedContext();
    if (!ctx) return { success: false, error: "Unauthorized" };

    const attachPermission =
      descriptor.requiredAttachmentPermission ?? descriptor.requiredCommentPermission;
    if (!checkPermission(ctx.context.user.permissionSnapshot, attachPermission)) {
      return { success: false, error: "Insufficient permissions" };
    }

    const { files, ...target } = parsed.data;
    const result = await AttachmentsService.registerUploaded(
      ctx.supabase,
      ctx.orgId,
      ctx.userId,
      target as ListAttachmentsInput,
      files as UploadedAttachmentFile[]
    );
    await recordAttachmentsAdded(ctx, target as ListAttachmentsInput, result);
    return result;
  } catch (error) {
    console.error("[registerAttachmentsAction] Unexpected error", error);
    return { success: false, error: "Unexpected error" };
  }
}

export async function deleteAttachmentAction(
  rawInput: unknown
): Promise<ActionResult<{ id: string }>> {
  try {
    const parsed = deleteAttachmentSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false, error: firstZodError(parsed.error) };

    const ctx = await getAuthedContext();
    if (!ctx) return { success: false, error: "Unauthorized" };

    const before = await ctx.supabase
      .from("app_attachments")
      .select("target_type, target_id, file_name")
      .eq("id", parsed.data.attachmentId)
      .eq("org_id", ctx.orgId)
      .maybeSingle()
      .then(
        ({ data }) => data,
        () => null
      );
    const result = await AttachmentsService.softDelete(
      ctx.supabase,
      ctx.orgId,
      ctx.userId,
      parsed.data.attachmentId
    );
    const row = before as { target_type: string; target_id: string; file_name: string } | null;
    if (result.success && row?.target_type === "workshop.repair_order") {
      recordActivity({
        actionKey: "workshop.attachment.deleted",
        actorUserId: ctx.userId,
        organizationId: ctx.orgId,
        branchId: await repairOrderBranch(ctx, row.target_id),
        entityType: "repair_order",
        entityId: row.target_id,
        metadata: { file_name: row.file_name, attachment_id: parsed.data.attachmentId },
      });
    }
    return result;
  } catch (error) {
    console.error("[deleteAttachmentAction] Unexpected error", error);
    return { success: false, error: "Unexpected error" };
  }
}
