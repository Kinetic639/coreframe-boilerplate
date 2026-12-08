"use server";

import { createClient } from "@/utils/supabase/server";
import { z } from "zod";
import { loadDashboardContextV2 } from "@/server/loaders/v2/load-dashboard-context.v2";
import { entitlements, mapEntitlementError } from "@/server/guards/entitlements-guards";
import { checkPermission } from "@/lib/utils/permissions";
import { MODULE_CRM } from "@/lib/constants/modules";
import {
  CRM_CONTACTS_CREATE,
  CRM_CONTACTS_DELETE,
  CRM_CONTACTS_READ,
  CRM_CONTACTS_UPDATE,
  CRM_PARTIES_CREATE,
  CRM_PARTIES_QUICK_CREATE,
  CRM_PARTIES_DELETE,
  CRM_PARTIES_READ,
  CRM_PARTIES_UPDATE,
  CRM_READ,
  CRM_SETTINGS_MANAGE,
} from "@/lib/constants/permissions";
import {
  CrmPartiesService,
  type CrmOrgMemberOption,
  type CrmSupplierOption,
  type CrmPartyDetail,
  type CrmPartyListRow,
  type CrmPartyDuplicate,
  type CrmPartyUsage,
} from "@/server/services/crm-parties.service";
import {
  CrmRegistryService,
  type RegistryLookupResult,
} from "@/server/services/crm-registry.service";
import {
  CrmContactsService,
  type CrmContactDetail,
  type CrmContactListRow,
} from "@/server/services/crm-contacts.service";
import {
  createCrmContactSchema,
  crmImportSchema,
  crmSettingsSchema,
  type CrmImportInput,
  type CrmSettingsInput,
  createCrmPartyAddressSchema,
  createCrmPartyBankAccountSchema,
  crmRegistryLookupSchema,
  deleteCrmPartyBankAccountSchema,
  findCrmPartyDuplicatesSchema,
  mergeCrmPartiesSchema,
  updateCrmPartyBankAccountSchema,
  createCrmPartyContactSchema,
  createCrmPartySchema,
  crmMemberSearchSchema,
  linkCrmPartyMemberSchema,
  updateCrmPartyAddressSchema,
  updateCrmPartyContactLinkSchema,
  deleteCrmPartyAddressSchema,
  linkCrmPartyContactSchema,
  unlinkCrmPartyContactSchema,
  updateCrmContactSchema,
  updateCrmPartySchema,
  type CreateCrmContactInput,
  type CreateCrmPartyAddressInput,
  type CreateCrmPartyBankAccountInput,
  type CrmRegistryLookupInput,
  type DeleteCrmPartyBankAccountInput,
  type FindCrmPartyDuplicatesInput,
  type MergeCrmPartiesInput,
  type UpdateCrmPartyBankAccountInput,
  type CreateCrmPartyContactInput,
  type CreateCrmPartyInput,
  type CrmMemberSearchInput,
  type LinkCrmPartyMemberInput,
  type UpdateCrmPartyAddressInput,
  type UpdateCrmPartyContactLinkInput,
  type DeleteCrmPartyAddressInput,
  type LinkCrmPartyContactInput,
  type UnlinkCrmPartyContactInput,
  type UpdateCrmContactInput,
  type UpdateCrmPartyInput,
} from "@/lib/validations/crm";
import {
  contactsToCsv,
  partiesToCsv,
  planContactImport,
  planPartyImport,
  type CrmImportRowError,
} from "@/lib/crm/csv";
import { crmErrorCode } from "@/lib/crm/errors";
import { contactToVCard, vCardFileName } from "@/lib/crm/vcard";
import { CrmSettingsService, type CrmSettings } from "@/server/services/crm-settings.service";
import {
  CrmImportExportService,
  type CrmImportSummary,
} from "@/server/services/crm-import-export.service";
import { CrmDashboardService, type CrmDashboard } from "@/server/services/crm-dashboard.service";
import type { DataViewListParams, PaginatedResult } from "@/lib/data-view/types";
import { getAuthUser } from "@/server/auth/get-auth-user";
import { friendlyCrmResult } from "@/server/crm/friendly-error";
import { withActivity, type ActivityInput } from "@/server/audit/record-activity";

type ActionResult<T> = { success: true; data: T } | { success: false; error: string };

export type CrmContractorLookupOption = CrmSupplierOption & {
  logo_signed_url: string | null;
};

const CRM_PARTY_LOGOS_BUCKET = "crm-party-logos";
const CRM_CONTACT_AVATARS_BUCKET = "crm-contact-avatars";
const CRM_ASSET_SIGNED_URL_TTL_SECONDS = 60 * 60;
const CRM_ASSET_MAX_BYTES = 5 * 1024 * 1024;
const CRM_IMAGE_EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
};

async function getAuthedContext() {
  await entitlements.requireModuleAccess(MODULE_CRM);
  const supabase = await createClient();
  const context = await loadDashboardContextV2();
  if (!context?.app.activeOrgId) return null;

  const {
    data: { user },
  } = await getAuthUser();
  if (!user) return null;

  return {
    supabase,
    context,
    userId: user.id,
    orgId: context.app.activeOrgId,
    activeBranchId: context.app.activeBranchId,
  };
}

type CrmCtx = NonNullable<Awaited<ReturnType<typeof getAuthedContext>>>;

function crmActivity(
  ctx: CrmCtx,
  actionKey: string,
  entity: { type: "crm_party" | "crm_contact"; id: string; name: string; branchId?: string | null },
  extra: Record<string, unknown> = {}
): ActivityInput {
  return {
    actionKey,
    actorUserId: ctx.userId,
    organizationId: ctx.orgId,
    branchId: entity.branchId ?? null,
    entityType: entity.type,
    entityId: entity.id,
    metadata: { name: entity.name, ...extra },
  };
}

/** Fields an update changed (the keys sent besides the id). */
function changedFields(input: Record<string, unknown>): string[] {
  return Object.keys(input).filter((k) => k !== "id" && input[k] !== undefined);
}

/** Display name of a CRM row for the activity log; "" when it cannot be read. */
async function displayName(
  ctx: CrmCtx,
  table: "crm_parties" | "crm_contacts",
  id: string
): Promise<string> {
  try {
    const { data } = await ctx.supabase
      .from(table)
      .select("display_name")
      .eq("id", id)
      .maybeSingle();
    return (data as { display_name?: string } | null)?.display_name ?? "";
  } catch {
    return "";
  }
}

const contactName = (ctx: CrmCtx, id: string) => displayName(ctx, "crm_contacts", id);

/** The contact a party link points to, read before the link is removed. */
async function linkedContactOf(ctx: CrmCtx, linkId: string): Promise<string | null> {
  try {
    const { data } = await ctx.supabase
      .from("crm_party_contacts")
      .select("contact_id")
      .eq("id", linkId)
      .maybeSingle();
    return (data as { contact_id?: string } | null)?.contact_id ?? null;
  } catch {
    return null;
  }
}

function permissionDenied(): ActionResult<never> {
  return { success: false, error: "Insufficient permissions" };
}

function validationError(error: { issues?: Array<{ message: string }>; message: string }) {
  return error.issues?.[0]?.message ?? error.message;
}

/** A refused input; crm_* codes (e.g. a NIP with a wrong check digit) get a message. */
function invalidInput(error: {
  issues?: Array<{ message: string }>;
  message: string;
}): Promise<ActionResult<never>> {
  return friendlyCrmResult({ success: false as const, error: validationError(error) });
}

function mapError(error: unknown): ActionResult<never> {
  const mapped = mapEntitlementError(error);
  if (mapped) return { success: false, error: mapped.message };
  return { success: false, error: "Unexpected error" };
}

const contractorLookupSchema = z.object({
  role: z
    .enum(["supplier", "client", "contractor", "vendor", "partner", "receiver", "payer", "other"])
    .optional(),
  query: z.string().trim().max(200).nullable().optional(),
  number: z.number().int().positive().nullable().optional(),
  name: z.string().trim().max(200).nullable().optional(),
  taxId: z.string().trim().max(80).nullable().optional(),
  email: z.string().trim().max(200).nullable().optional(),
  phone: z.string().trim().max(80).nullable().optional(),
  limit: z.number().int().min(1).max(50).optional(),
});

function validateCrmImageFile(file: unknown): ActionResult<{ file: File; extension: string }> {
  if (!(file instanceof File) || file.size === 0) {
    return { success: false, error: "Image file is required" };
  }
  if (file.size > CRM_ASSET_MAX_BYTES) {
    return { success: false, error: "File too large. Maximum size is 5 MB." };
  }
  const extension = CRM_IMAGE_EXTENSIONS[file.type];
  if (!extension) {
    return { success: false, error: "Invalid file type. Only image files are allowed." };
  }
  return { success: true, data: { file, extension } };
}

function storagePath(orgId: string, folder: "parties" | "contacts", entityId: string, ext: string) {
  return `${orgId}/${folder}/${entityId}/${crypto.randomUUID()}.${ext}`;
}

async function signedUrl(
  supabase: Awaited<ReturnType<typeof createClient>>,
  bucket: string,
  path: string | null
): Promise<ActionResult<{ signedUrl: string | null }>> {
  if (!path) return { success: true, data: { signedUrl: null } };
  const { data, error } = await supabase.storage
    .from(bucket)
    .createSignedUrl(path, CRM_ASSET_SIGNED_URL_TTL_SECONDS);
  if (error || !data?.signedUrl) return { success: true, data: { signedUrl: null } };
  return { success: true, data: { signedUrl: data.signedUrl } };
}

export async function listCrmPartiesForDataViewAction(
  params: DataViewListParams,
  orgId: string
): Promise<ActionResult<PaginatedResult<CrmPartyListRow>>> {
  try {
    const ctx = await getAuthedContext();
    if (!ctx || ctx.orgId !== orgId) return { success: false, error: "Unauthorized" };
    if (!checkPermission(ctx.context.user.permissionSnapshot, CRM_PARTIES_READ))
      return permissionDenied();
    return CrmPartiesService.listForDataView(ctx.supabase, ctx.orgId, params);
  } catch (error) {
    return mapError(error);
  }
}

export async function searchCrmContractorsForLookupAction(
  input: z.infer<typeof contractorLookupSchema>
): Promise<ActionResult<CrmContractorLookupOption[]>> {
  try {
    const ctx = await getAuthedContext();
    if (!ctx) return { success: false, error: "Unauthorized" };
    if (!checkPermission(ctx.context.user.permissionSnapshot, CRM_PARTIES_READ))
      return permissionDenied();

    const parsed = contractorLookupSchema.safeParse(input);
    if (!parsed.success) return invalidInput(parsed.error);

    const result = await CrmPartiesService.searchContractors(ctx.supabase, ctx.orgId, parsed.data);
    if ("error" in result) return { success: false, error: result.error };

    const withLogos = await Promise.all(
      result.data.map(async (party) => {
        const logo = await signedUrl(
          ctx.supabase,
          CRM_PARTY_LOGOS_BUCKET,
          party.logo_storage_path ?? null
        );
        return {
          ...party,
          logo_signed_url: logo.success ? logo.data.signedUrl : null,
        };
      })
    );

    return { success: true, data: withLogos };
  } catch (error) {
    return mapError(error);
  }
}

export async function getCrmPartyDetailAction(
  partyId: string,
  orgId: string
): Promise<ActionResult<CrmPartyDetail>> {
  try {
    const ctx = await getAuthedContext();
    if (!ctx || ctx.orgId !== orgId) return { success: false, error: "Unauthorized" };
    if (!checkPermission(ctx.context.user.permissionSnapshot, CRM_PARTIES_READ))
      return permissionDenied();
    return CrmPartiesService.getDetail(ctx.supabase, ctx.orgId, partyId);
  } catch (error) {
    return mapError(error);
  }
}

export async function createCrmPartyAction(
  input: CreateCrmPartyInput
): Promise<ActionResult<CrmPartyDetail>> {
  try {
    const ctx = await getAuthedContext();
    if (!ctx) return { success: false, error: "Unauthorized" };
    if (!checkPermission(ctx.context.user.permissionSnapshot, CRM_PARTIES_CREATE))
      return permissionDenied();
    const parsed = createCrmPartySchema.safeParse(input);
    if (!parsed.success) return invalidInput(parsed.error);
    // Roles left out: the default roles from the CRM settings.
    const roles = parsed.data.roles?.length
      ? parsed.data.roles
      : (await CrmSettingsService.getOrDefaults(ctx.supabase, ctx.orgId)).default_party_roles;
    return friendlyCrmResult(
      withActivity(
        CrmPartiesService.create(ctx.supabase, ctx.orgId, ctx.userId, { ...parsed.data, roles }),
        ({ data }) =>
          crmActivity(ctx, "crm.party.created", {
            type: "crm_party",
            id: data.id,
            name: data.display_name,
          })
      )
    );
  } catch (error) {
    return mapError(error);
  }
}

export async function updateCrmPartyAction(
  input: UpdateCrmPartyInput
): Promise<ActionResult<CrmPartyDetail>> {
  try {
    const ctx = await getAuthedContext();
    if (!ctx) return { success: false, error: "Unauthorized" };
    if (!checkPermission(ctx.context.user.permissionSnapshot, CRM_PARTIES_UPDATE))
      return permissionDenied();
    const parsed = updateCrmPartySchema.safeParse(input);
    if (!parsed.success) return invalidInput(parsed.error);
    return friendlyCrmResult(
      withActivity(
        CrmPartiesService.update(ctx.supabase, ctx.orgId, ctx.userId, parsed.data),
        ({ data }) =>
          crmActivity(
            ctx,
            "crm.party.updated",
            { type: "crm_party", id: data.id, name: data.display_name },
            {
              updated_fields: changedFields(parsed.data),
            }
          )
      )
    );
  } catch (error) {
    return mapError(error);
  }
}

const partyIdSchema = z.string().uuid();

/**
 * Archives a counterparty (status "archived"): it leaves the lists and
 * pickers, keeps its documents and number, and can be restored.
 */
export async function archiveCrmPartyAction(
  partyId: string
): Promise<ActionResult<CrmPartyDetail>> {
  try {
    const ctx = await getAuthedContext();
    if (!ctx) return { success: false, error: "Unauthorized" };
    if (!checkPermission(ctx.context.user.permissionSnapshot, CRM_PARTIES_DELETE))
      return permissionDenied();
    const parsed = partyIdSchema.safeParse(partyId);
    if (!parsed.success) return invalidInput(parsed.error);
    return friendlyCrmResult(
      withActivity(
        CrmPartiesService.archive(ctx.supabase, ctx.orgId, ctx.userId, parsed.data),
        ({ data }) =>
          crmActivity(ctx, "crm.party.archived", {
            type: "crm_party",
            id: data.id,
            name: data.display_name,
          })
      )
    );
  } catch (error) {
    return mapError(error);
  }
}

export async function restoreCrmPartyAction(
  partyId: string
): Promise<ActionResult<CrmPartyDetail>> {
  try {
    const ctx = await getAuthedContext();
    if (!ctx) return { success: false, error: "Unauthorized" };
    if (!checkPermission(ctx.context.user.permissionSnapshot, CRM_PARTIES_DELETE))
      return permissionDenied();
    const parsed = partyIdSchema.safeParse(partyId);
    if (!parsed.success) return invalidInput(parsed.error);
    return friendlyCrmResult(
      withActivity(
        CrmPartiesService.restore(ctx.supabase, ctx.orgId, ctx.userId, parsed.data),
        ({ data }) =>
          crmActivity(ctx, "crm.party.restored", {
            type: "crm_party",
            id: data.id,
            name: data.display_name,
          })
      )
    );
  } catch (error) {
    return mapError(error);
  }
}

/** Where a counterparty is used (products, documents, settings), before archiving. */
export async function getCrmPartyUsageAction(
  partyId: string
): Promise<ActionResult<CrmPartyUsage>> {
  try {
    const ctx = await getAuthedContext();
    if (!ctx) return { success: false, error: "Unauthorized" };
    if (!checkPermission(ctx.context.user.permissionSnapshot, CRM_PARTIES_READ))
      return permissionDenied();
    const parsed = partyIdSchema.safeParse(partyId);
    if (!parsed.success) return invalidInput(parsed.error);
    return CrmPartiesService.getUsage(ctx.supabase, ctx.orgId, parsed.data);
  } catch (error) {
    return mapError(error);
  }
}

export async function uploadCrmPartyLogoAction(
  formData: FormData
): Promise<ActionResult<{ logoStoragePath: string; signedUrl: string | null }>> {
  try {
    const ctx = await getAuthedContext();
    if (!ctx) return { success: false, error: "Unauthorized" };
    if (!checkPermission(ctx.context.user.permissionSnapshot, CRM_PARTIES_UPDATE))
      return permissionDenied();

    const partyId = String(formData.get("party_id") ?? "");
    const parsedId = updateCrmPartySchema.pick({ id: true }).safeParse({ id: partyId });
    if (!parsedId.success) return { success: false, error: validationError(parsedId.error) };

    const image = validateCrmImageFile(formData.get("file"));
    if (image.success === false) return { success: false, error: image.error };

    const detail = await CrmPartiesService.getDetail(ctx.supabase, ctx.orgId, parsedId.data.id);
    if (detail.success === false) return { success: false, error: detail.error };

    const path = storagePath(ctx.orgId, "parties", parsedId.data.id, image.data.extension);
    const fileBuffer = await image.data.file.arrayBuffer();
    const { error: uploadError } = await ctx.supabase.storage
      .from(CRM_PARTY_LOGOS_BUCKET)
      .upload(path, fileBuffer, {
        contentType: image.data.file.type,
        cacheControl: "3600",
        upsert: false,
      });
    if (uploadError) return { success: false, error: uploadError.message };

    const updated = await withActivity(
      CrmPartiesService.update(ctx.supabase, ctx.orgId, ctx.userId, {
        id: parsedId.data.id,
        logo_storage_path: path,
      }),
      ({ data }) =>
        crmActivity(
          ctx,
          "crm.party.updated",
          { type: "crm_party", id: data.id, name: data.display_name },
          { updated_fields: ["logo"] }
        )
    );
    if (updated.success === false) {
      await ctx.supabase.storage.from(CRM_PARTY_LOGOS_BUCKET).remove([path]);
      return { success: false, error: updated.error };
    }

    if (detail.data.logo_storage_path && detail.data.logo_storage_path !== path) {
      await ctx.supabase.storage
        .from(CRM_PARTY_LOGOS_BUCKET)
        .remove([detail.data.logo_storage_path]);
    }

    const url = await signedUrl(ctx.supabase, CRM_PARTY_LOGOS_BUCKET, path);
    return {
      success: true,
      data: {
        logoStoragePath: path,
        signedUrl: url.success ? url.data.signedUrl : null,
      },
    };
  } catch (error) {
    return mapError(error);
  }
}

export async function getCrmPartyLogoSignedUrlAction(
  partyId: string
): Promise<ActionResult<{ signedUrl: string | null }>> {
  try {
    const ctx = await getAuthedContext();
    if (!ctx) return { success: false, error: "Unauthorized" };
    if (!checkPermission(ctx.context.user.permissionSnapshot, CRM_PARTIES_READ))
      return permissionDenied();

    const parsedId = updateCrmPartySchema.pick({ id: true }).safeParse({ id: partyId });
    if (!parsedId.success) return { success: false, error: validationError(parsedId.error) };

    const detail = await CrmPartiesService.getDetail(ctx.supabase, ctx.orgId, parsedId.data.id);
    if (detail.success === false) return { success: false, error: detail.error };
    return signedUrl(ctx.supabase, CRM_PARTY_LOGOS_BUCKET, detail.data.logo_storage_path);
  } catch (error) {
    return mapError(error);
  }
}

export async function linkCrmPartyContactAction(
  input: LinkCrmPartyContactInput
): Promise<ActionResult<CrmPartyDetail>> {
  try {
    const ctx = await getAuthedContext();
    if (!ctx) return { success: false, error: "Unauthorized" };
    if (!checkPermission(ctx.context.user.permissionSnapshot, CRM_PARTIES_UPDATE))
      return permissionDenied();
    const parsed = linkCrmPartyContactSchema.safeParse(input);
    if (!parsed.success) return invalidInput(parsed.error);
    return friendlyCrmResult(
      withActivity(
        CrmPartiesService.linkContact(ctx.supabase, ctx.orgId, parsed.data),
        async ({ data }) =>
          crmActivity(
            ctx,
            "crm.party.contact_linked",
            { type: "crm_party", id: data.id, name: data.display_name },
            {
              contact_id: parsed.data.contact_id,
              contact_name:
                data.contacts.find((c) => c.contact_id === parsed.data.contact_id)
                  ?.contact_display_name ?? (await contactName(ctx, parsed.data.contact_id)),
            }
          )
      )
    );
  } catch (error) {
    return mapError(error);
  }
}

export async function unlinkCrmPartyContactAction(
  input: UnlinkCrmPartyContactInput
): Promise<ActionResult<CrmPartyDetail>> {
  try {
    const ctx = await getAuthedContext();
    if (!ctx) return { success: false, error: "Unauthorized" };
    if (!checkPermission(ctx.context.user.permissionSnapshot, CRM_PARTIES_UPDATE))
      return permissionDenied();
    const parsed = unlinkCrmPartyContactSchema.safeParse(input);
    if (!parsed.success) return invalidInput(parsed.error);
    const linkedContactId = await linkedContactOf(ctx, parsed.data.link_id);
    const linkedContactName = linkedContactId ? await contactName(ctx, linkedContactId) : "";
    return friendlyCrmResult(
      withActivity(
        CrmPartiesService.unlinkContact(ctx.supabase, ctx.orgId, parsed.data),
        ({ data }) =>
          crmActivity(
            ctx,
            "crm.party.contact_unlinked",
            { type: "crm_party", id: data.id, name: data.display_name },
            {
              contact_name: linkedContactName,
              ...(linkedContactId ? { contact_id: linkedContactId } : {}),
            }
          )
      )
    );
  } catch (error) {
    return mapError(error);
  }
}

export async function addCrmPartyAddressAction(
  input: CreateCrmPartyAddressInput
): Promise<ActionResult<CrmPartyDetail>> {
  try {
    const ctx = await getAuthedContext();
    if (!ctx) return { success: false, error: "Unauthorized" };
    if (!checkPermission(ctx.context.user.permissionSnapshot, CRM_PARTIES_UPDATE))
      return permissionDenied();
    const parsed = createCrmPartyAddressSchema.safeParse(input);
    if (!parsed.success) return invalidInput(parsed.error);
    return friendlyCrmResult(
      withActivity(CrmPartiesService.addAddress(ctx.supabase, ctx.orgId, parsed.data), ({ data }) =>
        crmActivity(
          ctx,
          "crm.party.address_added",
          { type: "crm_party", id: data.id, name: data.display_name },
          {
            address_type: parsed.data.address_type,
          }
        )
      )
    );
  } catch (error) {
    return mapError(error);
  }
}

export async function deleteCrmPartyAddressAction(
  input: DeleteCrmPartyAddressInput
): Promise<ActionResult<CrmPartyDetail>> {
  try {
    const ctx = await getAuthedContext();
    if (!ctx) return { success: false, error: "Unauthorized" };
    if (!checkPermission(ctx.context.user.permissionSnapshot, CRM_PARTIES_UPDATE))
      return permissionDenied();
    const parsed = deleteCrmPartyAddressSchema.safeParse(input);
    if (!parsed.success) return invalidInput(parsed.error);
    return friendlyCrmResult(
      withActivity(
        CrmPartiesService.deleteAddress(ctx.supabase, ctx.orgId, parsed.data),
        ({ data }) =>
          crmActivity(ctx, "crm.party.address_deleted", {
            type: "crm_party",
            id: data.id,
            name: data.display_name,
          })
      )
    );
  } catch (error) {
    return mapError(error);
  }
}

export async function updateCrmPartyAddressAction(
  input: UpdateCrmPartyAddressInput
): Promise<ActionResult<CrmPartyDetail>> {
  try {
    const ctx = await getAuthedContext();
    if (!ctx) return { success: false, error: "Unauthorized" };
    if (!checkPermission(ctx.context.user.permissionSnapshot, CRM_PARTIES_UPDATE))
      return permissionDenied();
    const parsed = updateCrmPartyAddressSchema.safeParse(input);
    if (!parsed.success) return invalidInput(parsed.error);
    return friendlyCrmResult(
      withActivity(
        CrmPartiesService.updateAddress(ctx.supabase, ctx.orgId, parsed.data),
        ({ data }) =>
          crmActivity(
            ctx,
            "crm.party.address_updated",
            { type: "crm_party", id: data.id, name: data.display_name },
            { address_type: parsed.data.address_type }
          )
      )
    );
  } catch (error) {
    return mapError(error);
  }
}

/** Changes a person's role, the primary flag or the note on a counterparty. */
export async function updateCrmPartyContactLinkAction(
  input: UpdateCrmPartyContactLinkInput
): Promise<ActionResult<CrmPartyDetail>> {
  try {
    const ctx = await getAuthedContext();
    if (!ctx) return { success: false, error: "Unauthorized" };
    if (!checkPermission(ctx.context.user.permissionSnapshot, CRM_PARTIES_UPDATE))
      return permissionDenied();
    const parsed = updateCrmPartyContactLinkSchema.safeParse(input);
    if (!parsed.success) return invalidInput(parsed.error);
    return friendlyCrmResult(
      withActivity(
        CrmPartiesService.updateContactLink(ctx.supabase, ctx.orgId, parsed.data),
        ({ data }) => {
          const link = data.contacts.find((c) => c.id === parsed.data.link_id);
          return crmActivity(
            ctx,
            "crm.party.contact_updated",
            { type: "crm_party", id: data.id, name: data.display_name },
            {
              contact_name: link?.contact_display_name ?? "",
              ...(link ? { contact_id: link.contact_id } : {}),
            }
          );
        }
      )
    );
  } catch (error) {
    return mapError(error);
  }
}

/** A new person, saved and linked to the counterparty in one step. */
export async function createCrmPartyContactAction(
  input: CreateCrmPartyContactInput
): Promise<ActionResult<CrmPartyDetail>> {
  try {
    const ctx = await getAuthedContext();
    if (!ctx) return { success: false, error: "Unauthorized" };
    const snapshot = ctx.context.user.permissionSnapshot;
    if (
      !checkPermission(snapshot, CRM_PARTIES_UPDATE) ||
      !checkPermission(snapshot, CRM_CONTACTS_CREATE)
    )
      return permissionDenied();
    const parsed = createCrmPartyContactSchema.safeParse(input);
    if (!parsed.success) return invalidInput(parsed.error);

    const result = await friendlyCrmResult(
      withActivity(
        CrmPartiesService.createContact(ctx.supabase, ctx.orgId, parsed.data),
        ({ data }) => {
          const link = data.party.contacts.find((c) => c.contact_id === data.contactId);
          return crmActivity(
            ctx,
            "crm.party.contact_linked",
            { type: "crm_party", id: data.party.id, name: data.party.display_name },
            { contact_id: data.contactId, contact_name: link?.contact_display_name ?? "" }
          );
        }
      )
    );
    if (result.success === false) return result;
    return { success: true, data: result.data.party };
  } catch (error) {
    return mapError(error);
  }
}

/**
 * An employee as a person of the counterparty. Their contact is created from
 * their account the first time.
 */
export async function linkCrmPartyMemberAction(
  input: LinkCrmPartyMemberInput
): Promise<ActionResult<CrmPartyDetail>> {
  try {
    const ctx = await getAuthedContext();
    if (!ctx) return { success: false, error: "Unauthorized" };
    if (!checkPermission(ctx.context.user.permissionSnapshot, CRM_PARTIES_UPDATE))
      return permissionDenied();
    const parsed = linkCrmPartyMemberSchema.safeParse(input);
    if (!parsed.success) return invalidInput(parsed.error);

    const result = await friendlyCrmResult(
      withActivity(
        CrmPartiesService.linkMember(ctx.supabase, ctx.orgId, parsed.data),
        ({ data }) => {
          const link = data.party.contacts.find((c) => c.contact_id === data.contactId);
          return crmActivity(
            ctx,
            "crm.party.contact_linked",
            { type: "crm_party", id: data.party.id, name: data.party.display_name },
            { contact_id: data.contactId, contact_name: link?.contact_display_name ?? "" }
          );
        }
      )
    );
    if (result.success === false) return result;
    return { success: true, data: result.data.party };
  } catch (error) {
    return mapError(error);
  }
}

/** Employees to pick as a person of a counterparty or its account manager. */
export async function searchCrmOrgMembersAction(
  input: CrmMemberSearchInput
): Promise<ActionResult<CrmOrgMemberOption[]>> {
  try {
    const ctx = await getAuthedContext();
    if (!ctx) return { success: false, error: "Unauthorized" };
    const snapshot = ctx.context.user.permissionSnapshot;
    if (
      !checkPermission(snapshot, CRM_PARTIES_READ) &&
      !checkPermission(snapshot, CRM_CONTACTS_READ)
    )
      return permissionDenied();
    const parsed = crmMemberSearchSchema.safeParse(input);
    if (!parsed.success) return invalidInput(parsed.error);
    return CrmPartiesService.searchOrgMembers(
      ctx.supabase,
      ctx.orgId,
      parsed.data.query,
      parsed.data.limit
    );
  } catch (error) {
    return mapError(error);
  }
}

/** Links a person to a counterparty from the person's side. */
export async function linkCrmContactToPartyAction(
  input: LinkCrmPartyContactInput
): Promise<ActionResult<CrmContactDetail>> {
  const linked = await linkCrmPartyContactAction(input);
  if (linked.success === false) return linked;
  return contactAfterLinkChange(input.contact_id);
}

/** Unlinks a person from a counterparty from the person's side. */
export async function unlinkCrmContactFromPartyAction(
  input: UnlinkCrmPartyContactInput & { contact_id: string }
): Promise<ActionResult<CrmContactDetail>> {
  const unlinked = await unlinkCrmPartyContactAction({
    party_id: input.party_id,
    link_id: input.link_id,
  });
  if (unlinked.success === false) return unlinked;
  return contactAfterLinkChange(input.contact_id);
}

async function contactAfterLinkChange(contactId: string): Promise<ActionResult<CrmContactDetail>> {
  try {
    const ctx = await getAuthedContext();
    if (!ctx) return { success: false, error: "Unauthorized" };
    if (!checkPermission(ctx.context.user.permissionSnapshot, CRM_CONTACTS_READ))
      return permissionDenied();
    const parsed = partyIdSchema.safeParse(contactId);
    if (!parsed.success) return invalidInput(parsed.error);
    return CrmContactsService.getDetail(ctx.supabase, ctx.orgId, parsed.data);
  } catch (error) {
    return mapError(error);
  }
}

/**
 * Company data by NIP (VAT white list) or EU VAT number (VIES), to fill the
 * counterparty form. Cached for a day; the white list allows ~100 a day.
 */
export async function lookupCrmRegistryAction(
  input: CrmRegistryLookupInput
): Promise<ActionResult<RegistryLookupResult>> {
  try {
    const ctx = await getAuthedContext();
    if (!ctx) return { success: false, error: "Unauthorized" };
    const snapshot = ctx.context.user.permissionSnapshot;
    if (
      !checkPermission(snapshot, CRM_PARTIES_CREATE) &&
      !checkPermission(snapshot, CRM_PARTIES_QUICK_CREATE) &&
      !checkPermission(snapshot, CRM_PARTIES_UPDATE)
    )
      return permissionDenied();
    const parsed = crmRegistryLookupSchema.safeParse(input);
    if (!parsed.success) return invalidInput(parsed.error);
    return friendlyCrmResult(
      CrmRegistryService.lookup(ctx.supabase, ctx.orgId, parsed.data.tax_id)
    );
  } catch (error) {
    return mapError(error);
  }
}

/** Counterparties with the same NIP or a very similar name, before saving. */
export async function findCrmPartyDuplicatesAction(
  input: FindCrmPartyDuplicatesInput
): Promise<ActionResult<CrmPartyDuplicate[]>> {
  try {
    const ctx = await getAuthedContext();
    if (!ctx) return { success: false, error: "Unauthorized" };
    if (!checkPermission(ctx.context.user.permissionSnapshot, CRM_PARTIES_READ))
      return permissionDenied();
    const parsed = findCrmPartyDuplicatesSchema.safeParse(input);
    if (!parsed.success) return invalidInput(parsed.error);
    return CrmPartiesService.findDuplicates(ctx.supabase, ctx.orgId, parsed.data);
  } catch (error) {
    return mapError(error);
  }
}

/**
 * Merges a duplicate into another counterparty. Needs both editing and
 * archiving rights: the duplicate ends up archived.
 */
export async function mergeCrmPartiesAction(
  input: MergeCrmPartiesInput
): Promise<ActionResult<CrmPartyDetail>> {
  try {
    const ctx = await getAuthedContext();
    if (!ctx) return { success: false, error: "Unauthorized" };
    const snapshot = ctx.context.user.permissionSnapshot;
    if (
      !checkPermission(snapshot, CRM_PARTIES_UPDATE) ||
      !checkPermission(snapshot, CRM_PARTIES_DELETE)
    )
      return permissionDenied();
    const parsed = mergeCrmPartiesSchema.safeParse(input);
    if (!parsed.success) return invalidInput(parsed.error);
    const sourceName = await displayName(ctx, "crm_parties", parsed.data.source_id);
    return friendlyCrmResult(
      withActivity(CrmPartiesService.merge(ctx.supabase, ctx.orgId, parsed.data), ({ data }) =>
        crmActivity(
          ctx,
          "crm.party.merged",
          { type: "crm_party", id: data.id, name: data.display_name },
          { merged_party_id: parsed.data.source_id, merged_party_name: sourceName }
        )
      )
    );
  } catch (error) {
    return mapError(error);
  }
}

async function saveBankAccount(
  input: CreateCrmPartyBankAccountInput | UpdateCrmPartyBankAccountInput,
  schema: typeof createCrmPartyBankAccountSchema | typeof updateCrmPartyBankAccountSchema
): Promise<ActionResult<CrmPartyDetail>> {
  try {
    const ctx = await getAuthedContext();
    if (!ctx) return { success: false, error: "Unauthorized" };
    if (!checkPermission(ctx.context.user.permissionSnapshot, CRM_PARTIES_UPDATE))
      return permissionDenied();
    const parsed = schema.safeParse(input);
    if (!parsed.success) return invalidInput(parsed.error);
    return friendlyCrmResult(
      withActivity(
        CrmPartiesService.saveBankAccount(ctx.supabase, ctx.orgId, parsed.data),
        ({ data }) =>
          crmActivity(
            ctx,
            "crm.party.updated",
            { type: "crm_party", id: data.id, name: data.display_name },
            { updated_fields: ["bank_accounts"] }
          )
      )
    );
  } catch (error) {
    return mapError(error);
  }
}

export async function addCrmPartyBankAccountAction(
  input: CreateCrmPartyBankAccountInput
): Promise<ActionResult<CrmPartyDetail>> {
  return saveBankAccount(input, createCrmPartyBankAccountSchema);
}

export async function updateCrmPartyBankAccountAction(
  input: UpdateCrmPartyBankAccountInput
): Promise<ActionResult<CrmPartyDetail>> {
  return saveBankAccount(input, updateCrmPartyBankAccountSchema);
}

export async function deleteCrmPartyBankAccountAction(
  input: DeleteCrmPartyBankAccountInput
): Promise<ActionResult<CrmPartyDetail>> {
  try {
    const ctx = await getAuthedContext();
    if (!ctx) return { success: false, error: "Unauthorized" };
    if (!checkPermission(ctx.context.user.permissionSnapshot, CRM_PARTIES_UPDATE))
      return permissionDenied();
    const parsed = deleteCrmPartyBankAccountSchema.safeParse(input);
    if (!parsed.success) return invalidInput(parsed.error);
    return friendlyCrmResult(
      withActivity(
        CrmPartiesService.deleteBankAccount(ctx.supabase, ctx.orgId, parsed.data),
        ({ data }) =>
          crmActivity(
            ctx,
            "crm.party.updated",
            { type: "crm_party", id: data.id, name: data.display_name },
            { updated_fields: ["bank_accounts"] }
          )
      )
    );
  } catch (error) {
    return mapError(error);
  }
}

export async function listCrmContactsForDataViewAction(
  params: DataViewListParams,
  orgId: string
): Promise<ActionResult<PaginatedResult<CrmContactListRow>>> {
  try {
    const ctx = await getAuthedContext();
    if (!ctx || ctx.orgId !== orgId) return { success: false, error: "Unauthorized" };
    if (!checkPermission(ctx.context.user.permissionSnapshot, CRM_CONTACTS_READ))
      return permissionDenied();
    return CrmContactsService.listForDataView(ctx.supabase, ctx.orgId, params);
  } catch (error) {
    return mapError(error);
  }
}

export async function getCrmContactDetailAction(
  contactId: string,
  orgId: string
): Promise<ActionResult<CrmContactDetail>> {
  try {
    const ctx = await getAuthedContext();
    if (!ctx || ctx.orgId !== orgId) return { success: false, error: "Unauthorized" };
    if (!checkPermission(ctx.context.user.permissionSnapshot, CRM_CONTACTS_READ))
      return permissionDenied();
    return CrmContactsService.getDetail(ctx.supabase, ctx.orgId, contactId);
  } catch (error) {
    return mapError(error);
  }
}

export async function createCrmContactAction(
  input: CreateCrmContactInput
): Promise<ActionResult<CrmContactDetail>> {
  try {
    const ctx = await getAuthedContext();
    if (!ctx) return { success: false, error: "Unauthorized" };
    if (!checkPermission(ctx.context.user.permissionSnapshot, CRM_CONTACTS_CREATE))
      return permissionDenied();
    const parsed = createCrmContactSchema.safeParse(input);
    if (!parsed.success) return invalidInput(parsed.error);
    // Visibility left out: the default from the CRM settings.
    const visibility =
      parsed.data.visibility_scope ??
      (await CrmSettingsService.getOrDefaults(ctx.supabase, ctx.orgId)).default_contact_visibility;
    return friendlyCrmResult(
      withActivity(
        CrmContactsService.create(ctx.supabase, ctx.orgId, ctx.userId, ctx.activeBranchId, {
          ...parsed.data,
          visibility_scope: visibility,
        }),
        ({ data }) =>
          crmActivity(
            ctx,
            "crm.contact.created",
            { type: "crm_contact", id: data.id, name: data.display_name, branchId: data.branch_id },
            {
              visibility_scope: data.visibility_scope,
            }
          )
      )
    );
  } catch (error) {
    return mapError(error);
  }
}

export async function updateCrmContactAction(
  input: UpdateCrmContactInput
): Promise<ActionResult<CrmContactDetail>> {
  try {
    const ctx = await getAuthedContext();
    if (!ctx) return { success: false, error: "Unauthorized" };
    if (!checkPermission(ctx.context.user.permissionSnapshot, CRM_CONTACTS_UPDATE))
      return permissionDenied();
    const parsed = updateCrmContactSchema.safeParse(input);
    if (!parsed.success) return invalidInput(parsed.error);
    return friendlyCrmResult(
      withActivity(
        CrmContactsService.update(ctx.supabase, ctx.orgId, ctx.userId, parsed.data),
        ({ data }) =>
          crmActivity(
            ctx,
            "crm.contact.updated",
            { type: "crm_contact", id: data.id, name: data.display_name, branchId: data.branch_id },
            {
              updated_fields: changedFields(parsed.data),
            }
          )
      )
    );
  } catch (error) {
    return mapError(error);
  }
}

export async function deleteCrmContactAction(contactId: string): Promise<ActionResult<void>> {
  try {
    const ctx = await getAuthedContext();
    if (!ctx) return { success: false, error: "Unauthorized" };
    if (!checkPermission(ctx.context.user.permissionSnapshot, CRM_CONTACTS_DELETE))
      return permissionDenied();
    const name = await contactName(ctx, contactId);
    return friendlyCrmResult(
      withActivity(
        CrmContactsService.softDelete(ctx.supabase, ctx.orgId, ctx.userId, contactId),
        () => crmActivity(ctx, "crm.contact.deleted", { type: "crm_contact", id: contactId, name })
      )
    );
  } catch (error) {
    return mapError(error);
  }
}

export async function uploadCrmContactAvatarAction(
  formData: FormData
): Promise<ActionResult<{ avatarStoragePath: string; signedUrl: string | null }>> {
  try {
    const ctx = await getAuthedContext();
    if (!ctx) return { success: false, error: "Unauthorized" };
    if (!checkPermission(ctx.context.user.permissionSnapshot, CRM_CONTACTS_UPDATE))
      return permissionDenied();

    const contactId = String(formData.get("contact_id") ?? "");
    const parsedId = updateCrmContactSchema.pick({ id: true }).safeParse({ id: contactId });
    if (!parsedId.success) return { success: false, error: validationError(parsedId.error) };

    const image = validateCrmImageFile(formData.get("file"));
    if (image.success === false) return { success: false, error: image.error };

    const detail = await CrmContactsService.getDetail(ctx.supabase, ctx.orgId, parsedId.data.id);
    if (detail.success === false) return { success: false, error: detail.error };

    const path = storagePath(ctx.orgId, "contacts", parsedId.data.id, image.data.extension);
    const fileBuffer = await image.data.file.arrayBuffer();
    const { error: uploadError } = await ctx.supabase.storage
      .from(CRM_CONTACT_AVATARS_BUCKET)
      .upload(path, fileBuffer, {
        contentType: image.data.file.type,
        cacheControl: "3600",
        upsert: false,
      });
    if (uploadError) return { success: false, error: uploadError.message };

    const updated = await withActivity(
      CrmContactsService.update(ctx.supabase, ctx.orgId, ctx.userId, {
        id: parsedId.data.id,
        avatar_storage_path: path,
      }),
      ({ data }) =>
        crmActivity(
          ctx,
          "crm.contact.updated",
          { type: "crm_contact", id: data.id, name: data.display_name, branchId: data.branch_id },
          { updated_fields: ["avatar"] }
        )
    );
    if (updated.success === false) {
      await ctx.supabase.storage.from(CRM_CONTACT_AVATARS_BUCKET).remove([path]);
      return { success: false, error: updated.error };
    }

    if (detail.data.avatar_storage_path && detail.data.avatar_storage_path !== path) {
      await ctx.supabase.storage
        .from(CRM_CONTACT_AVATARS_BUCKET)
        .remove([detail.data.avatar_storage_path]);
    }

    const url = await signedUrl(ctx.supabase, CRM_CONTACT_AVATARS_BUCKET, path);
    return {
      success: true,
      data: {
        avatarStoragePath: path,
        signedUrl: url.success ? url.data.signedUrl : null,
      },
    };
  } catch (error) {
    return mapError(error);
  }
}

export async function getCrmContactAvatarSignedUrlAction(
  contactId: string
): Promise<ActionResult<{ signedUrl: string | null }>> {
  try {
    const ctx = await getAuthedContext();
    if (!ctx) return { success: false, error: "Unauthorized" };
    if (!checkPermission(ctx.context.user.permissionSnapshot, CRM_CONTACTS_READ))
      return permissionDenied();

    const parsedId = updateCrmContactSchema.pick({ id: true }).safeParse({ id: contactId });
    if (!parsedId.success) return { success: false, error: validationError(parsedId.error) };

    const detail = await CrmContactsService.getDetail(ctx.supabase, ctx.orgId, parsedId.data.id);
    if (detail.success === false) return { success: false, error: detail.error };
    return signedUrl(ctx.supabase, CRM_CONTACT_AVATARS_BUCKET, detail.data.avatar_storage_path);
  } catch (error) {
    return mapError(error);
  }
}

/** Counts for the CRM start page (from the dashboard query). */
export async function getCrmOverviewAction(): Promise<
  ActionResult<{ parties: number; contacts: number }>
> {
  const result = await getCrmDashboardAction();
  if (!result.success) return result;
  return {
    success: true,
    data: { parties: result.data.parties, contacts: result.data.contacts },
  };
}

/** Counts and short lists for the CRM dashboard in one query. */
export async function getCrmDashboardAction(): Promise<ActionResult<CrmDashboard>> {
  try {
    const ctx = await getAuthedContext();
    if (!ctx) return { success: false, error: "Unauthorized" };
    if (!checkPermission(ctx.context.user.permissionSnapshot, CRM_READ)) return permissionDenied();
    return friendlyCrmResult(CrmDashboardService.get(ctx.supabase, ctx.orgId));
  } catch (error) {
    return mapError(error);
  }
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

export async function getCrmSettingsAction(): Promise<ActionResult<CrmSettings>> {
  try {
    const ctx = await getAuthedContext();
    if (!ctx) return { success: false, error: "Unauthorized" };
    if (!checkPermission(ctx.context.user.permissionSnapshot, CRM_READ)) return permissionDenied();
    return CrmSettingsService.get(ctx.supabase, ctx.orgId);
  } catch (error) {
    return mapError(error);
  }
}

export async function updateCrmSettingsAction(
  input: CrmSettingsInput
): Promise<ActionResult<CrmSettings>> {
  try {
    const ctx = await getAuthedContext();
    if (!ctx) return { success: false, error: "Unauthorized" };
    if (!checkPermission(ctx.context.user.permissionSnapshot, CRM_SETTINGS_MANAGE))
      return permissionDenied();
    const parsed = crmSettingsSchema.safeParse(input);
    if (!parsed.success) return invalidInput(parsed.error);
    return friendlyCrmResult(
      CrmSettingsService.save(ctx.supabase, ctx.orgId, ctx.userId, parsed.data)
    );
  } catch (error) {
    return mapError(error);
  }
}

// ---------------------------------------------------------------------------
// CSV export and import
// ---------------------------------------------------------------------------

export type CrmCsvFile = { filename: string; csv: string; rows: number };

function csvFileName(name: string) {
  return `${name}-${new Date().toISOString().slice(0, 10)}.csv`;
}

export async function exportCrmPartiesCsvAction(): Promise<ActionResult<CrmCsvFile>> {
  try {
    const ctx = await getAuthedContext();
    if (!ctx) return { success: false, error: "Unauthorized" };
    if (!checkPermission(ctx.context.user.permissionSnapshot, CRM_PARTIES_READ))
      return permissionDenied();
    const result = await CrmImportExportService.exportParties(ctx.supabase, ctx.orgId);
    if ("error" in result)
      return friendlyCrmResult({ success: false as const, error: result.error });
    return {
      success: true,
      data: {
        filename: csvFileName("kontrahenci"),
        csv: partiesToCsv(result.data),
        rows: result.data.length,
      },
    };
  } catch (error) {
    return mapError(error);
  }
}

export async function exportCrmContactsCsvAction(): Promise<ActionResult<CrmCsvFile>> {
  try {
    const ctx = await getAuthedContext();
    if (!ctx) return { success: false, error: "Unauthorized" };
    if (!checkPermission(ctx.context.user.permissionSnapshot, CRM_CONTACTS_READ))
      return permissionDenied();
    const result = await CrmImportExportService.exportContacts(ctx.supabase, ctx.orgId);
    if ("error" in result)
      return friendlyCrmResult({ success: false as const, error: result.error });
    return {
      success: true,
      data: {
        filename: csvFileName("osoby"),
        csv: contactsToCsv(result.data),
        rows: result.data.length,
      },
    };
  } catch (error) {
    return mapError(error);
  }
}

/** What a file would import: rows ready, rows refused (with the reason) and ignored columns. */
export type CrmImportPreview = {
  total: number;
  ready: number;
  errors: CrmImportRowError[];
  unknownColumns: string[];
};

/** The import's own result: the check of the file plus what the database did with each row. */
export type CrmImportResult = CrmImportPreview & { summary: CrmImportSummary | null };

function previewOf(plan: {
  total: number;
  rows: unknown[];
  errors: CrmImportRowError[];
  unknownColumns: string[];
}): CrmImportPreview {
  return {
    total: plan.total,
    ready: plan.rows.length,
    errors: plan.errors,
    unknownColumns: plan.unknownColumns,
  };
}

/** Database messages of failed rows as CRM codes (no raw SQL to the user). */
function withRowCodes(summary: CrmImportSummary): CrmImportSummary {
  return {
    ...summary,
    results: summary.results.map((result) =>
      result.status === "error"
        ? { ...result, error: crmErrorCode(result.error) ?? "crm_invalid" }
        : result
    ),
  };
}

async function partyImport(
  input: CrmImportInput,
  commit: boolean
): Promise<ActionResult<CrmImportResult>> {
  const ctx = await getAuthedContext();
  if (!ctx) return { success: false, error: "Unauthorized" };
  const snapshot = ctx.context.user.permissionSnapshot;
  if (!checkPermission(snapshot, CRM_PARTIES_CREATE)) return permissionDenied();
  const parsed = crmImportSchema.safeParse(input);
  if (!parsed.success) return invalidInput(parsed.error);
  if (parsed.data.on_duplicate === "update" && !checkPermission(snapshot, CRM_PARTIES_UPDATE))
    return permissionDenied();

  const settings = await CrmSettingsService.getOrDefaults(ctx.supabase, ctx.orgId);
  const plan = planPartyImport(parsed.data.csv, settings.default_party_roles);
  const preview = previewOf(plan);
  if (!commit || plan.rows.length === 0)
    return { success: true, data: { ...preview, summary: null } };

  const result = await CrmImportExportService.importParties(
    ctx.supabase,
    ctx.orgId,
    plan.rows,
    parsed.data.on_duplicate
  );
  if ("error" in result) return friendlyCrmResult({ success: false as const, error: result.error });
  return { success: true, data: { ...preview, summary: withRowCodes(result.data) } };
}

async function contactImport(
  input: CrmImportInput,
  commit: boolean
): Promise<ActionResult<CrmImportResult>> {
  const ctx = await getAuthedContext();
  if (!ctx) return { success: false, error: "Unauthorized" };
  const snapshot = ctx.context.user.permissionSnapshot;
  if (!checkPermission(snapshot, CRM_CONTACTS_CREATE)) return permissionDenied();
  const parsed = crmImportSchema.safeParse(input);
  if (!parsed.success) return invalidInput(parsed.error);
  if (parsed.data.on_duplicate === "update" && !checkPermission(snapshot, CRM_CONTACTS_UPDATE))
    return permissionDenied();

  const settings = await CrmSettingsService.getOrDefaults(ctx.supabase, ctx.orgId);
  const plan = planContactImport(parsed.data.csv, {
    defaultVisibility: settings.default_contact_visibility,
    branchId: ctx.activeBranchId ?? null,
    customRoles: settings.contact_roles,
  });
  const preview = previewOf(plan);
  if (!commit || plan.rows.length === 0)
    return { success: true, data: { ...preview, summary: null } };

  const result = await CrmImportExportService.importContacts(
    ctx.supabase,
    ctx.orgId,
    plan.rows,
    parsed.data.on_duplicate
  );
  if ("error" in result) return friendlyCrmResult({ success: false as const, error: result.error });
  return { success: true, data: { ...preview, summary: withRowCodes(result.data) } };
}

/** Checks a counterparty CSV without saving anything. */
export async function previewCrmPartiesImportAction(
  input: CrmImportInput
): Promise<ActionResult<CrmImportResult>> {
  try {
    return await partyImport(input, false);
  } catch (error) {
    return mapError(error);
  }
}

/** Imports the valid rows of a counterparty CSV; the same NIP is skipped or updated. */
export async function importCrmPartiesAction(
  input: CrmImportInput
): Promise<ActionResult<CrmImportResult>> {
  try {
    return await partyImport(input, true);
  } catch (error) {
    return mapError(error);
  }
}

/** Checks a people CSV without saving anything. */
export async function previewCrmContactsImportAction(
  input: CrmImportInput
): Promise<ActionResult<CrmImportResult>> {
  try {
    return await contactImport(input, false);
  } catch (error) {
    return mapError(error);
  }
}

/** Imports the valid rows of a people CSV; the same e-mail is skipped or updated. */
export async function importCrmContactsAction(
  input: CrmImportInput
): Promise<ActionResult<CrmImportResult>> {
  try {
    return await contactImport(input, true);
  } catch (error) {
    return mapError(error);
  }
}

// ---------------------------------------------------------------------------
// vCard
// ---------------------------------------------------------------------------

export async function getCrmContactVCardAction(
  contactId: string
): Promise<ActionResult<{ filename: string; vcard: string }>> {
  try {
    const ctx = await getAuthedContext();
    if (!ctx) return { success: false, error: "Unauthorized" };
    if (!checkPermission(ctx.context.user.permissionSnapshot, CRM_CONTACTS_READ))
      return permissionDenied();
    const parsedId = z.string().uuid().safeParse(contactId);
    if (!parsedId.success) return invalidInput(parsedId.error);

    const result = await CrmContactsService.getDetail(ctx.supabase, ctx.orgId, parsedId.data);
    if ("error" in result)
      return friendlyCrmResult({ success: false as const, error: result.error });
    const contact = result.data;
    const organization =
      contact.parties.find((party) => party.is_primary)?.party_display_name ??
      contact.parties[0]?.party_display_name ??
      null;
    return {
      success: true,
      data: {
        filename: vCardFileName(contact.display_name),
        vcard: contactToVCard({ ...contact, organization }),
      },
    };
  } catch (error) {
    return mapError(error);
  }
}
