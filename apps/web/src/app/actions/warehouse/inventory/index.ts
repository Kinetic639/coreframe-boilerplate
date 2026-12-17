"use server";

import { z } from "zod";
import { createClient } from "@/utils/supabase/server";
import { eventService } from "@/server/services/event.service";
import {
  WAREHOUSE_PRODUCTS_READ,
  WAREHOUSE_PRODUCTS_MANAGE,
  WAREHOUSE_PRODUCTS_ARCHIVE,
  WAREHOUSE_INVENTORY_READ,
  WAREHOUSE_INVENTORY_OPERATE,
  WAREHOUSE_PROCUREMENT_MANAGE,
  WAREHOUSE_PRICING_MANAGE,
  WAREHOUSE_REPORTS_READ,
  WAREHOUSE_IMPORTS_MANAGE,
  CRM_PARTIES_READ,
  CRM_PARTIES_CREATE,
  CRM_PARTIES_QUICK_CREATE,
  BRANCHES_READ,
} from "@/lib/constants/permissions";
import { InventoryProductsService } from "@/server/services/inventory-products.service";
import { InventoryProductGroupsService } from "@/server/services/inventory-product-groups.service";
import { InventoryProductImportsService } from "@/server/services/inventory-product-imports.service";
import { InventoryBalancesService } from "@/server/services/inventory-balances.service";
import { InventoryMovementsService } from "@/server/services/inventory-movements.service";
import {
  InventoryReceivingService,
  summarizeReceiptAttribution,
} from "@/server/services/inventory-receiving.service";
import { InventoryMovementImportsService } from "@/server/services/inventory-movement-imports.service";
import { InventoryEnterpriseService } from "@/server/services/inventory-enterprise.service";
import { CrmPartiesService } from "@/server/services/crm-parties.service";
import { WarehouseItemSuppliersService } from "@/server/services/warehouse-item-suppliers.service";
import { productGroupRequirementError, resolveProductGroup } from "@/lib/warehouse/product-groups";
import type { InventoryProductGroupEffective } from "@/lib/warehouse/inventory-types";
import {
  OrganizationEntityNumbersService,
  type OrganizationEntityNumberLookup,
} from "@/server/services/organization.service";
import { friendlyCrmResult } from "@/server/crm/friendly-error";
import { quickCreateCrmPartySchema, type QuickCreateCrmPartyInput } from "@/lib/validations/crm";
import {
  emitInventoryEvent,
  hasPermission,
  mapUnexpected,
  normalizeListParams,
  requireActiveBranch,
  requireWarehouseContext,
  userIdFrom,
} from "./action-context";
import { recordActivity, withActivity } from "@/server/audit/record-activity";
import {
  archiveInventoryProductSchema,
  archiveInventoryTagSchema,
  archiveInventoryTaxRateSchema,
  archiveInventoryUnitConversionSchema,
  archiveInventoryUnitSchema,
  addCollectionItemSchema,
  addInventoryVariantCodeSchema,
  removeInventoryVariantCodeSchema,
  createProductGroupSchema,
  updateProductGroupSchema,
  archiveProductGroupSchema,
  setProductGroupSchema,
  acceptBranchTransferSchema,
  assignInventoryVariantGalleryImageSchema,
  adjustStockSchema,
  checkInventorySkuCollisionsSchema,
  createBranchTransferSchema,
  sendBranchTransferSchema,
  cancelBranchTransferSchema,
  createAllocationSchema,
  createCollectionSchema,
  createCustomFieldSchema,
  archiveCustomFieldSchema,
  createDraftMovementSchema,
  createEnhancedInventoryProductSchema,
  archiveInventoryProductsSchema,
  createInventoryExportJobSchema,
  createInventoryImportJobSchema,
  createMovementImportProductsSchema,
  createMovementImportUnitsSchema,
  listMovementImportSourcesSchema,
  createInventoryMasterDataSchema,
  createInventoryProductSchema,
  createInventorySkuTemplateSchema,
  createInventoryTagSchema,
  createInventoryTaxRateSchema,
  archiveInventorySkuTemplateSchema,
  createInventoryUnitSchema,
  createLotSchema,
  createOptionGroupSchema,
  createOptionValueSchema,
  createProductUnitConversionSchema,
  createPurchaseOrderSchema,
  createReservationSchema,
  createSerialSchema,
  createUnitConversionSchema,
  createValuationSnapshotSchema,
  dataViewListParamsSchema,
  declineBranchTransferSchema,
  generateVariantsSchema,
  getByIdSchema,
  issueStockSchema,
  postMovementSchema,
  productCsvTextSchema,
  productCsvImportSchema,
  previewInventorySkuSchema,
  receivePurchaseOrderSchema,
  receiveStockSchema,
  releaseAllocationSchema,
  releaseReservationSchema,
  reverseMovementSchema,
  setCustomFieldValueSchema,
  transferStockSchema,
  previewMovementImportFromSourceSchema,
  updateVariantPricingSchema,
  updateInventoryVariantSchema,
  quickEditVariantSchema,
  updateInventoryVariantOptionsSchema,
  updateInventoryProductSchema,
  saveInventoryProductSchema,
  updateInventoryProductImagesSchema,
  updateCustomFieldSchema,
  updateInventorySkuTemplateSchema,
} from "./schemas";
import { validateInventoryImageFile, validateInventoryImageVariant } from "./image-upload-policy";
import { imageVariantPath } from "@/lib/media/image-variant-paths";
import { WarehouseStockService } from "@/server/services/warehouse-stock.service";
import {
  movementCrmPartyId,
  movementRequiresCrmCounterparty,
} from "@/lib/warehouse/movement-counterparty";
import { splitByWarehouse, warehousesOf } from "@/lib/warehouse/split-by-warehouse";

/** A product change made through one of its variants: one "product updated" entry. */
async function productUpdatedActivity(
  supabase: Awaited<ReturnType<typeof createClient>>,
  scope: { orgId: string; userId: string | null | undefined },
  ref: { productId?: string | null; variantId?: string | null },
  fields: string[]
) {
  let productId = ref.productId ?? null;
  if (!productId && ref.variantId) {
    const { data } = await supabase
      .from("inventory_variants")
      .select("product_id")
      .eq("id", ref.variantId)
      .maybeSingle();
    productId = (data as { product_id?: string } | null)?.product_id ?? null;
  }
  if (!productId) return null;
  return {
    actionKey: "warehouse.inventory.product.updated",
    actorUserId: scope.userId ?? null,
    organizationId: scope.orgId,
    entityType: "inventory_product",
    entityId: productId,
    metadata: { product_id: productId, updated_fields: fields },
  };
}

/** A document draft created, saved or cancelled. */
function movementDraftActivity(
  actionKey: string,
  scope: { orgId: string; branchId: string | null; userId: string },
  movementId: string,
  movementNumber?: string | null
) {
  return {
    actionKey,
    actorUserId: scope.userId,
    organizationId: scope.orgId,
    branchId: scope.branchId,
    entityType: "inventory_movement",
    entityId: movementId,
    metadata: { movement_id: movementId, movement_number: movementNumber || undefined },
  };
}

export async function listInventoryProductsAction(rawInput: unknown) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return { success: false, error: auth.error };
    if (!hasPermission(auth, WAREHOUSE_PRODUCTS_READ)) {
      return { success: false, error: "Unauthorized" };
    }

    const parsed = dataViewListParamsSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false, error: parsed.error.errors[0].message };

    const supabase = await createClient("products.list-products");
    return InventoryProductsService.listProducts(
      supabase,
      auth.context.app.activeOrgId,
      normalizeListParams(parsed.data),
      auth.context.app.activeBranchId
    );
  } catch (error) {
    return mapUnexpected(error);
  }
}

export async function getInventoryProductAction(rawInput: unknown) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return { success: false, error: auth.error };
    if (!hasPermission(auth, WAREHOUSE_PRODUCTS_READ)) {
      return { success: false, error: "Unauthorized" };
    }

    const parsed = getByIdSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false, error: parsed.error.errors[0].message };

    const supabase = await createClient("products.get-product");
    return InventoryProductsService.getProductDetail(
      supabase,
      auth.context.app.activeOrgId,
      parsed.data.id,
      auth.context.app.activeBranchId
    );
  } catch (error) {
    return mapUnexpected(error);
  }
}

export async function createInventoryProductAction(rawInput: unknown) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;
    if (!hasPermission(auth, WAREHOUSE_PRODUCTS_MANAGE)) {
      return { success: false, error: "Unauthorized" };
    }

    const parsed = createInventoryProductSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false, error: parsed.error.errors[0].message };

    const userId = userIdFrom(auth);
    if (!userId) return { success: false, error: "User identity unavailable" };

    const supabase = await createClient("products.create-product");
    const result = await InventoryProductsService.createProduct(
      supabase,
      auth.context.app.activeOrgId,
      {
        name: parsed.data.name!,
        product_type: parsed.data.product_type!,
        base_unit_id: parsed.data.base_unit_id!,
        sku: parsed.data.sku ?? null,
        description: parsed.data.description ?? null,
        returnable: parsed.data.returnable,
        brand_name: parsed.data.brand_name,
        manufacturer_name: parsed.data.manufacturer_name,
        length_value: parsed.data.length_value,
        width_value: parsed.data.width_value,
        height_value: parsed.data.height_value,
        dimension_unit: parsed.data.dimension_unit,
        weight_value: parsed.data.weight_value,
        weight_unit: parsed.data.weight_unit,
        sales_description: parsed.data.sales_description,
        purchase_description: parsed.data.purchase_description,
        preferred_supplier_id: parsed.data.preferred_supplier_id,
        sales_account_code: parsed.data.sales_account_code,
        purchase_account_code: parsed.data.purchase_account_code,
        tax_code: parsed.data.tax_code,
        tax_rate_percent: parsed.data.tax_rate_percent,
      },
      userId
    );

    if (result.success) {
      await eventService.emit({
        actionKey: "warehouse.inventory.product.created",
        actorType: "user",
        actorUserId: userId,
        organizationId: auth.context.app.activeOrgId,
        branchId: auth.context.app.activeBranchId ?? null,
        entityType: "inventory_product",
        entityId: result.data.product_id,
        eventTier: "baseline",
        metadata: {
          product_id: result.data.product_id,
          variant_id: result.data.variant_id,
          sku: result.data.sku,
        },
      });
    }

    return result;
  } catch (error) {
    return mapUnexpected(error);
  }
}

function hasCustomFieldValue(field: {
  value_text?: string | null;
  value_number?: number | null;
  value_date?: string | null;
  value_boolean?: boolean | null;
  value_json?: unknown;
}) {
  if (typeof field.value_text === "string" && field.value_text.trim()) return true;
  if (typeof field.value_number === "number") return true;
  if (field.value_date) return true;
  if (field.value_boolean === true) return true;
  if (Array.isArray(field.value_json)) return field.value_json.length > 0;
  return field.value_json != null;
}

/**
 * What a new product gets after it is created: its group, its CRM suppliers
 * (exactly one primary) and its other codes. A step that fails does not undo
 * the product; it comes back as a warning to show.
 */
async function completeNewProduct(
  supabase: Awaited<ReturnType<typeof createClient>>,
  orgId: string,
  userId: string,
  input: {
    productId: string;
    variantId: string | null;
    groupId: string | null;
    suppliers: Array<{
      party_id?: string;
      is_primary?: boolean;
      supplier_sku?: string | null;
      lead_time_days?: number | null;
      minimum_order_quantity?: number | null;
      purchase_price?: number | null;
      currency_code?: string | null;
    }>;
    otherCodes: string[];
  }
): Promise<string[]> {
  const warnings: string[] = [];

  if (input.groupId) {
    const grouped = await InventoryProductGroupsService.setProductGroup(
      supabase,
      orgId,
      input.productId,
      input.groupId,
      userId
    );
    if ("error" in grouped) warnings.push(`Nie przypisano grupy: ${grouped.error}`);
  }

  const seen = new Set<string>();
  const suppliers = input.suppliers.filter((supplier) => {
    if (!supplier.party_id || seen.has(supplier.party_id)) return false;
    seen.add(supplier.party_id);
    return true;
  });
  const primaryIndex = Math.max(
    suppliers.findIndex((supplier) => supplier.is_primary),
    0
  );
  for (const [index, supplier] of suppliers.entries()) {
    const linked = await WarehouseItemSuppliersService.create(supabase, orgId, userId, {
      item_id: input.productId,
      party_id: supplier.party_id!,
      is_primary: index === primaryIndex,
      supplier_sku: supplier.supplier_sku?.trim() || undefined,
      lead_time_days: supplier.lead_time_days ?? null,
      minimum_order_quantity: supplier.minimum_order_quantity ?? null,
      purchase_price: supplier.purchase_price ?? null,
      currency_code: supplier.currency_code?.trim().toUpperCase() || undefined,
    });
    if ("error" in linked) warnings.push(`Nie dodano dostawcy: ${linked.error}`);
  }

  if (input.variantId) {
    for (const code of [...new Set(input.otherCodes.map((item) => item.trim()).filter(Boolean))]) {
      const added = await InventoryProductsService.addVariantCode(
        supabase,
        orgId,
        { product_id: input.productId, variant_id: input.variantId, code, note: null },
        userId
      );
      if ("error" in added) warnings.push(`Nie dodano kodu ${code}: ${added.error}`);
    }
  }

  return warnings;
}

export async function createEnhancedInventoryProductAction(rawInput: unknown) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;
    if (!hasPermission(auth, WAREHOUSE_PRODUCTS_MANAGE)) {
      return { success: false, error: "Unauthorized" };
    }

    const parsed = createEnhancedInventoryProductSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false, error: parsed.error.errors[0].message };

    if (
      parsed.data.track_inventory &&
      (parsed.data.opening_location_id ||
        parsed.data.variants.some((variant) => variant.opening_quantity))
    ) {
      if (!hasPermission(auth, WAREHOUSE_INVENTORY_OPERATE)) {
        return { success: false, error: "Opening stock requires inventory operate permission" };
      }
      const branch = requireActiveBranch(auth);
      if (!branch.success) return branch;
    }

    const userId = userIdFrom(auth);
    if (!userId) return { success: false, error: "User identity unavailable" };

    const suppliers = parsed.data.suppliers ?? [];
    if (suppliers.length > 0 && !hasPermission(auth, CRM_PARTIES_READ)) {
      return { success: false, error: "Brak uprawnień do kontrahentów z CRM" };
    }

    const supabase = await createClient("products.create-enhanced-product");
    const orgId = auth.context.app.activeOrgId;

    // The group's rules are checked before anything is saved.
    let group: InventoryProductGroupEffective | null = null;
    if (parsed.data.group_id) {
      const groups = await InventoryProductGroupsService.list(supabase, orgId);
      if (!groups.success || !("data" in groups)) {
        return { success: false, error: "error" in groups ? groups.error : "Nie wczytano grup" };
      }
      group = resolveProductGroup(groups.data, parsed.data.group_id);
      if (!group) {
        return { success: false, error: "Wybrana grupa nie istnieje albo została usunięta" };
      }
      const groupName = groups.data.find((item) => item.id === group!.group_id)?.name ?? "";
      const groupError = productGroupRequirementError(group, groupName, {
        supplierCount: suppliers.length,
        filledFieldIds: (parsed.data.custom_fields ?? [])
          .filter((field) => field.entity_type === "product" && hasCustomFieldValue(field))
          .map((field) => field.field_id!),
      });
      if (groupError) return { success: false, error: groupError };
    }

    const result = await InventoryProductsService.createEnhancedProduct(
      supabase,
      auth.context.app.activeOrgId,
      {
        name: parsed.data.name!,
        product_type: parsed.data.product_type!,
        base_unit_id: parsed.data.base_unit_id!,
        sku: parsed.data.sku ?? null,
        description: parsed.data.description ?? null,
        returnable: parsed.data.returnable,
        brand_name: parsed.data.brand_name,
        manufacturer_name: parsed.data.manufacturer_name,
        length_value: parsed.data.length_value,
        width_value: parsed.data.width_value,
        height_value: parsed.data.height_value,
        dimension_unit: parsed.data.dimension_unit,
        weight_value: parsed.data.weight_value,
        weight_unit: parsed.data.weight_unit,
        sales_description: parsed.data.sales_description,
        purchase_description: parsed.data.purchase_description,
        preferred_supplier_id: parsed.data.preferred_supplier_id,
        sales_account_code: parsed.data.sales_account_code,
        purchase_account_code: parsed.data.purchase_account_code,
        tax_code: parsed.data.tax_code,
        tax_rate_percent: parsed.data.tax_rate_percent,
        attributes: (parsed.data.attributes ?? []).map((attribute) => ({
          name: attribute.name!,
          values: attribute.values ?? [],
        })),
        variants: (parsed.data.variants ?? []).map((variant) => ({
          sku: variant.sku!,
          name: variant.name!,
          options: variant.options,
          option_value_ids: variant.option_value_ids,
          barcode: variant.barcode,
          upc: variant.upc,
          ean: variant.ean,
          isbn: variant.isbn,
          mpn: variant.mpn,
          purchase_price: variant.purchase_price,
          sales_price: variant.sales_price,
          price_currency: variant.price_currency,
          reorder_point: variant.reorder_point,
          opening_quantity: variant.opening_quantity,
          opening_unit_cost: variant.opening_unit_cost,
          default_supplier_id: variant.default_supplier_id,
        })),
        track_inventory: parsed.data.track_inventory,
        opening_location_id: parsed.data.opening_location_id,
        branch_id: auth.context.app.activeBranchId ?? null,
        tags: parsed.data.tags,
        unit_conversions: parsed.data.unit_conversions.map((conversion) => ({
          from_unit_id: conversion.from_unit_id!,
          to_unit_id: conversion.to_unit_id!,
          factor: conversion.factor!,
          rounding_mode: conversion.rounding_mode,
        })),
        custom_fields: (parsed.data.custom_fields ?? [])
          .filter((field) => field.field_id && field.entity_type)
          .map((field) => ({
            field_id: field.field_id!,
            entity_type: field.entity_type!,
            variant_sku: field.variant_sku,
            value_text: field.value_text,
            value_number: field.value_number,
            value_date: field.value_date,
            value_boolean: field.value_boolean,
            value_json: field.value_json,
          })),
      },
      userId
    );

    if (result.success) {
      await eventService.emit({
        actionKey: "warehouse.inventory.product.created",
        actorType: "user",
        actorUserId: userId,
        organizationId: auth.context.app.activeOrgId,
        branchId: auth.context.app.activeBranchId ?? null,
        entityType: "inventory_product",
        entityId: result.data.product_id,
        eventTier: "enhanced",
        metadata: {
          product_id: result.data.product_id,
          variant_ids: result.data.variant_ids,
          sku: result.data.sku,
          group_id: group?.group_id ?? null,
        },
      });

      const warnings = await completeNewProduct(supabase, orgId, userId, {
        productId: result.data.product_id,
        variantId: result.data.variant_ids[0] ?? null,
        groupId: group?.group_id ?? null,
        suppliers,
        otherCodes: parsed.data.other_codes ?? [],
      });
      return { ...result, data: { ...result.data, warnings } };
    }

    return result;
  } catch (error) {
    return mapUnexpected(error);
  }
}

export async function uploadInventoryItemImageAction(formData: FormData) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;
    if (!hasPermission(auth, WAREHOUSE_PRODUCTS_MANAGE)) {
      return { success: false, error: "Unauthorized" };
    }

    const productId = String(formData.get("product_id") ?? "");
    const variantId = String(formData.get("variant_id") ?? "") || null;
    const isPrimary = String(formData.get("is_primary") ?? "false") === "true";
    const file = formData.get("file");
    if (!productId) return { success: false, error: "Product id is required" };
    if (!(file instanceof File)) return { success: false, error: "Image file is required" };

    const userId = userIdFrom(auth);
    if (!userId) return { success: false, error: "User identity unavailable" };

    const supabase = await createClient("products.upload-item-image");
    const validation = await validateInventoryImageFile(file);
    if (!validation.success) return validation;

    const target = await InventoryProductsService.verifyImageTarget(
      supabase,
      auth.context.app.activeOrgId,
      productId,
      variantId
    );
    if (!target.success) return target;

    const safeName = `${crypto.randomUUID()}.${validation.data.extension}`;
    const path = `${auth.context.app.activeOrgId}/${productId}/${variantId ?? "product"}/${safeName}`;
    const { error: uploadError } = await supabase.storage
      .from("inventory-item-images")
      .upload(path, file, {
        upsert: false,
        contentType: validation.data.mime_type,
        // The path is new for every upload, so the file never changes under it.
        cacheControl: "31536000",
      });
    if (uploadError) return { success: false, error: uploadError.message };

    // Small versions made in the browser go next to the photo under a fixed name
    // ("<uuid>.thumb.webp"), which the tables and tiles load instead of the full
    // file. One that fails to upload is skipped: the UI then shows the full file.
    const storedPaths = [path];
    for (const variant of ["thumb", "card"] as const) {
      const entry = formData.get(variant);
      const contentType = await validateInventoryImageVariant(entry);
      if (!contentType || !(entry instanceof File)) continue;
      const variantPath = imageVariantPath(path, variant, contentType);
      const { error: variantError } = await supabase.storage
        .from("inventory-item-images")
        .upload(variantPath, entry, { upsert: false, contentType, cacheControl: "31536000" });
      if (!variantError) storedPaths.push(variantPath);
    }

    const { data: urlData } = supabase.storage.from("inventory-item-images").getPublicUrl(path);
    const record = await InventoryProductsService.addImageRecord(
      supabase,
      auth.context.app.activeOrgId,
      {
        product_id: productId,
        variant_id: variantId,
        storage_path: path,
        public_url: urlData.publicUrl,
        file_name: validation.data.file_name,
        content_type: validation.data.mime_type,
        file_size: validation.data.file_size,
        is_primary: isPrimary,
        actor_user_id: userId,
      }
    );
    if (!record.success) {
      await supabase.storage.from("inventory-item-images").remove(storedPaths);
      return record;
    }
    await emitInventoryEvent(auth, userId, {
      actionKey: "warehouse.inventory.product.image.uploaded",
      entityType: "inventory_product_image",
      entityId: record.data.id,
      metadata: {
        product_id: productId,
        variant_id: variantId,
        image_id: record.data.id,
        is_primary: isPrimary,
        file_name: validation.data.file_name,
        content_type: validation.data.mime_type,
        file_size: validation.data.file_size,
      },
    });
    return record;
  } catch (error) {
    return mapUnexpected(error);
  }
}

const registerImageSchema = z.object({
  product_id: z.string().uuid(),
  variant_id: z.string().uuid().nullable().optional(),
  storage_path: z.string().min(1).max(512),
  file_name: z.string().max(255).optional(),
  is_primary: z.boolean().optional(),
});

/**
 * Records on a product a photo the browser already sent to storage
 * (uploadInventoryImage), the way task attachments are recorded. Only a file
 * the same user put under "<org>/uploads/<user>/" is accepted, and its content
 * is checked like a file sent through uploadInventoryItemImageAction.
 */
export async function registerInventoryItemImageAction(rawInput: unknown) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;
    if (!hasPermission(auth, WAREHOUSE_PRODUCTS_MANAGE)) {
      return { success: false, error: "Unauthorized" };
    }
    const parsed = registerImageSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false, error: "Invalid input" };
    const input = parsed.data;
    const userId = userIdFrom(auth);
    if (!userId) return { success: false, error: "User identity unavailable" };
    const orgId = auth.context.app.activeOrgId;
    const folder = `${orgId}/uploads/${userId}/`;
    const name = input.storage_path.slice(folder.length);
    if (!input.storage_path.startsWith(folder) || !/^[0-9a-f-]{36}\.[a-z]{3,4}$/.test(name)) {
      return { success: false, error: "Invalid image path" };
    }

    const supabase = await createClient("products.register-item-image");
    const bucket = supabase.storage.from("inventory-item-images");
    const target = await InventoryProductsService.verifyImageTarget(
      supabase,
      orgId,
      input.product_id,
      input.variant_id ?? null
    );
    if (!target.success) return target;

    const { data: blob, error: downloadError } = await bucket.download(input.storage_path);
    if (downloadError || !blob) return { success: false, error: "Image not found in storage" };
    const validation = await validateInventoryImageFile(
      new File([blob], input.file_name || name, { type: blob.type })
    );
    const storedPaths = [
      input.storage_path,
      imageVariantPath(input.storage_path, "thumb"),
      imageVariantPath(input.storage_path, "card"),
    ];
    if (!validation.success) {
      await bucket.remove(storedPaths);
      return validation;
    }

    const { data: urlData } = bucket.getPublicUrl(input.storage_path);
    const record = await InventoryProductsService.addImageRecord(supabase, orgId, {
      product_id: input.product_id,
      variant_id: input.variant_id ?? null,
      storage_path: input.storage_path,
      public_url: urlData.publicUrl,
      file_name: validation.data.file_name,
      content_type: validation.data.mime_type,
      file_size: validation.data.file_size,
      is_primary: input.is_primary ?? false,
      actor_user_id: userId,
    });
    if (!record.success) return record;
    await emitInventoryEvent(auth, userId, {
      actionKey: "warehouse.inventory.product.image.uploaded",
      entityType: "inventory_product_image",
      entityId: record.data.id,
      metadata: {
        product_id: input.product_id,
        variant_id: input.variant_id ?? null,
        image_id: record.data.id,
        is_primary: input.is_primary ?? false,
        file_name: validation.data.file_name,
        content_type: validation.data.mime_type,
        file_size: validation.data.file_size,
      },
    });
    return record;
  } catch (error) {
    return mapUnexpected(error);
  }
}

export async function assignInventoryVariantGalleryImageAction(rawInput: unknown) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;
    if (!hasPermission(auth, WAREHOUSE_PRODUCTS_MANAGE)) {
      return { success: false, error: "Unauthorized" };
    }

    const parsed = assignInventoryVariantGalleryImageSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false, error: parsed.error.errors[0].message };

    const userId = userIdFrom(auth);
    if (!userId) return { success: false, error: "User identity unavailable" };

    const supabase = await createClient("products.assign-variant-gallery-image");
    const result = await InventoryProductsService.assignExistingImageToVariant(
      supabase,
      auth.context.app.activeOrgId,
      {
        product_id: parsed.data.product_id,
        variant_id: parsed.data.variant_id,
        image_id: parsed.data.image_id,
        sort_order: parsed.data.sort_order ?? 0,
        is_primary: parsed.data.is_primary ?? false,
        actor_user_id: userId,
      }
    );
    if (result.success) {
      await emitInventoryEvent(auth, userId, {
        actionKey: "warehouse.inventory.product.image.assigned",
        entityType: "inventory_product_image",
        entityId: parsed.data.image_id,
        metadata: {
          product_id: parsed.data.product_id,
          variant_id: parsed.data.variant_id,
          image_id: parsed.data.image_id,
          is_primary: parsed.data.is_primary ?? false,
          sort_order: parsed.data.sort_order ?? 0,
        },
      });
    }
    return result;
  } catch (error) {
    return mapUnexpected(error);
  }
}

/**
 * Removes the stored files (the photo and its small versions) of image rows
 * that were just deleted, unless another live row still points at the same
 * file (a variant gallery shares the product's photo). Best effort: a file that
 * cannot be removed only costs storage, so the save itself never fails on it.
 */
/**
 * Parts created while importing a delivery get the delivery's sender (a CRM
 * counterparty) as their primary supplier. Only counterparties of this
 * organization are linked; a failure here never fails the import, the part
 * just stays without a supplier.
 */
async function linkImportSuppliers(
  supabase: Awaited<ReturnType<typeof createClient>>,
  orgId: string,
  userId: string,
  links: Array<{ product_id: string; party_id: string }>
) {
  if (links.length === 0) return;
  const partyIds = [...new Set(links.map((link) => link.party_id))];
  const { data: parties, error } = await supabase
    .from("crm_parties")
    .select("id")
    .eq("organization_id", orgId)
    .is("deleted_at", null)
    .in("id", partyIds);
  if (error) return;
  const known = new Set(((parties ?? []) as Array<{ id: string }>).map((party) => party.id));
  const rows = links
    .filter((link) => known.has(link.party_id))
    .map((link) => ({
      organization_id: orgId,
      item_id: link.product_id,
      party_id: link.party_id,
      is_primary: true,
      created_by: userId,
    }));
  if (rows.length === 0) return;
  await supabase.from("warehouse_item_suppliers").insert(rows);
}

async function removeDeletedImageFiles(
  supabase: Awaited<ReturnType<typeof createClient>>,
  orgId: string,
  imageIds: string[]
) {
  if (imageIds.length === 0) return;
  try {
    const { data: deleted } = await supabase
      .from("inventory_item_images")
      .select("storage_path")
      .eq("organization_id", orgId)
      .in("id", imageIds)
      .not("deleted_at", "is", null);
    const paths = [
      ...new Set(
        ((deleted ?? []) as Array<{ storage_path: string | null }>)
          .map((row) => row.storage_path)
          .filter((path): path is string => !!path && path.startsWith(`${orgId}/`))
      ),
    ];
    if (paths.length === 0) return;
    const { data: stillUsed } = await supabase
      .from("inventory_item_images")
      .select("storage_path")
      .eq("organization_id", orgId)
      .in("storage_path", paths)
      .is("deleted_at", null);
    const used = new Set(
      ((stillUsed ?? []) as Array<{ storage_path: string }>).map((row) => row.storage_path)
    );
    const files = paths
      .filter((path) => !used.has(path))
      .flatMap((path) => [
        path,
        imageVariantPath(path, "thumb"),
        imageVariantPath(path, "card"),
        imageVariantPath(path, "thumb", "image/jpeg"),
        imageVariantPath(path, "card", "image/jpeg"),
      ]);
    if (files.length > 0) await supabase.storage.from("inventory-item-images").remove(files);
  } catch {
    // Leftover files are swept by scripts/image-backfill; nothing to tell the user.
  }
}

/** Adds another code (old supplier code, OE number) to a product's variant. */
export async function addInventoryVariantCodeAction(rawInput: unknown) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;
    if (!hasPermission(auth, WAREHOUSE_PRODUCTS_MANAGE)) {
      return { success: false as const, error: "Unauthorized" };
    }
    const parsed = addInventoryVariantCodeSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false as const, error: parsed.error.errors[0].message };

    const userId = userIdFrom(auth);
    const supabase = await createClient("products.add-variant-code");
    const result = await InventoryProductsService.addVariantCode(
      supabase,
      auth.context.app.activeOrgId,
      {
        product_id: parsed.data.product_id,
        variant_id: parsed.data.variant_id,
        code: parsed.data.code,
        note: parsed.data.note,
      },
      userId
    );
    if (result.success) {
      await emitInventoryEvent(auth, userId, {
        actionKey: "warehouse.inventory.product.code.added",
        entityType: "inventory_product",
        entityId: parsed.data.product_id,
        metadata: {
          product_id: parsed.data.product_id,
          variant_id: parsed.data.variant_id,
          code_id: result.data.id,
          code: result.data.code,
        },
      });
    }
    return result;
  } catch (error) {
    return mapUnexpected(error);
  }
}

/** Removes another code from a product's variant (kept in history). */
export async function removeInventoryVariantCodeAction(rawInput: unknown) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;
    if (!hasPermission(auth, WAREHOUSE_PRODUCTS_MANAGE)) {
      return { success: false as const, error: "Unauthorized" };
    }
    const parsed = removeInventoryVariantCodeSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false as const, error: parsed.error.errors[0].message };

    const userId = userIdFrom(auth);
    const supabase = await createClient("products.remove-variant-code");
    const result = await InventoryProductsService.removeVariantCode(
      supabase,
      auth.context.app.activeOrgId,
      { product_id: parsed.data.product_id, code_id: parsed.data.code_id },
      userId
    );
    if (result.success) {
      await emitInventoryEvent(auth, userId, {
        actionKey: "warehouse.inventory.product.code.removed",
        entityType: "inventory_product",
        entityId: parsed.data.product_id,
        metadata: { product_id: parsed.data.product_id, code_id: parsed.data.code_id },
      });
    }
    return result;
  } catch (error) {
    return mapUnexpected(error);
  }
}

export async function updateInventoryProductImagesAction(rawInput: unknown) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;
    if (!hasPermission(auth, WAREHOUSE_PRODUCTS_MANAGE)) {
      return { success: false, error: "Unauthorized" };
    }

    const parsed = updateInventoryProductImagesSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false, error: parsed.error.errors[0].message };

    const userId = userIdFrom(auth);
    const supabase = await createClient("products.update-product-images");
    const deletedIds = parsed.data.images
      .filter((image) => image.deleted)
      .map((image) => image.id!);
    const deletedCount = deletedIds.length;
    if (parsed.data.variant_id) {
      const result = await InventoryProductsService.updateVariantImages(
        supabase,
        auth.context.app.activeOrgId,
        parsed.data.product_id,
        parsed.data.variant_id,
        parsed.data.images.map((image) => ({
          id: image.id!,
          sort_order: image.sort_order,
          is_primary: image.is_primary,
          deleted: image.deleted,
        }))
      );
      if (result.success) {
        await removeDeletedImageFiles(supabase, auth.context.app.activeOrgId, deletedIds);
        await emitInventoryEvent(auth, userId, {
          actionKey: "warehouse.inventory.product.images.updated",
          entityType: "inventory_product",
          entityId: parsed.data.product_id,
          metadata: {
            product_id: parsed.data.product_id,
            variant_id: parsed.data.variant_id,
            image_count: parsed.data.images.length,
            deleted_count: deletedCount,
          },
        });
      }
      return result;
    }

    const result = await InventoryProductsService.updateProductImages(
      supabase,
      auth.context.app.activeOrgId,
      parsed.data.product_id,
      parsed.data.images.map((image) => ({
        id: image.id!,
        sort_order: image.sort_order,
        is_primary: image.is_primary,
        deleted: image.deleted,
      }))
    );
    if (result.success) {
      await removeDeletedImageFiles(supabase, auth.context.app.activeOrgId, deletedIds);
      await emitInventoryEvent(auth, userId, {
        actionKey: "warehouse.inventory.product.images.updated",
        entityType: "inventory_product",
        entityId: parsed.data.product_id,
        metadata: {
          product_id: parsed.data.product_id,
          image_count: parsed.data.images.length,
          deleted_count: deletedCount,
        },
      });
    }
    return result;
  } catch (error) {
    return mapUnexpected(error);
  }
}

export async function checkInventorySkuCollisionsAction(rawInput: unknown) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;
    if (!hasPermission(auth, WAREHOUSE_PRODUCTS_READ)) {
      return { success: false, error: "Unauthorized" };
    }

    const parsed = checkInventorySkuCollisionsSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false, error: parsed.error.errors[0].message };

    const supabase = await createClient("products.check-sku-collisions");
    return InventoryProductsService.checkSkuCollisions(
      supabase,
      auth.context.app.activeOrgId,
      parsed.data.skus,
      parsed.data.exclude_variant_ids
    );
  } catch (error) {
    return mapUnexpected(error);
  }
}

export async function createInventorySkuTemplateAction(rawInput: unknown) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;
    if (!hasPermission(auth, WAREHOUSE_PRODUCTS_MANAGE)) {
      return { success: false, error: "Unauthorized" };
    }

    const parsed = createInventorySkuTemplateSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false, error: parsed.error.errors[0].message };
    const userId = userIdFrom(auth);
    if (!userId) return { success: false, error: "User identity unavailable" };

    const supabase = await createClient("products.create-sku-template");
    const result = await InventoryProductsService.createSkuTemplate(
      supabase,
      auth.context.app.activeOrgId,
      {
        name: parsed.data.name,
        description: parsed.data.description,
        rules: parsed.data.rules,
        is_default: parsed.data.is_default,
      },
      userId
    );
    if (result.success) {
      await emitInventoryEvent(auth, userId, {
        actionKey: "warehouse.inventory.settings.sku_template.created",
        entityType: "inventory_sku_template",
        entityId: result.data.id,
        metadata: {
          sku_template_id: result.data.id,
          name: result.data.name,
          is_default: result.data.is_default,
        },
      });
    }
    return result;
  } catch (error) {
    return mapUnexpected(error);
  }
}

export async function previewInventoryProductsCsvImportAction(rawInput: unknown) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;
    if (
      !hasPermission(auth, WAREHOUSE_IMPORTS_MANAGE) &&
      !hasPermission(auth, WAREHOUSE_PRODUCTS_MANAGE)
    ) {
      return { success: false, error: "Unauthorized" };
    }

    const parsed = productCsvTextSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false, error: parsed.error.errors[0].message };

    const supabase = await createClient("products.preview-products-csv-import");
    return InventoryProductImportsService.previewProductCsvImport(
      supabase,
      auth.context.app.activeOrgId,
      parsed.data.csv
    );
  } catch (error) {
    return mapUnexpected(error);
  }
}

export async function importInventoryProductsCsvAction(rawInput: unknown) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;
    if (
      !hasPermission(auth, WAREHOUSE_IMPORTS_MANAGE) &&
      !hasPermission(auth, WAREHOUSE_PRODUCTS_MANAGE)
    ) {
      return { success: false, error: "Unauthorized" };
    }

    const parsed = productCsvImportSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false, error: parsed.error.errors[0].message };
    const userId = userIdFrom(auth);
    if (!userId) return { success: false, error: "User identity unavailable" };

    const supabase = await createClient("products.import-products-csv");
    const result = await InventoryProductImportsService.importProductsFromCsv(
      supabase,
      auth.context.app.activeOrgId,
      parsed.data.csv,
      userId,
      parsed.data.mode
    );
    if (result.success) {
      await emitInventoryEvent(auth, userId, {
        actionKey: "warehouse.inventory.import.completed",
        entityType: "inventory_import_job",
        entityId: result.data.job_id,
        metadata: {
          job_id: result.data.job_id,
          imported_products: result.data.imported_products,
          imported_variants: result.data.imported_variants,
          skipped_rows: result.data.skipped_rows,
          mode: parsed.data.mode,
        },
      });
    }
    return result;
  } catch (error) {
    return mapUnexpected(error);
  }
}

export async function updateInventorySkuTemplateAction(rawInput: unknown) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;
    if (!hasPermission(auth, WAREHOUSE_PRODUCTS_MANAGE))
      return { success: false, error: "Unauthorized" };
    const parsed = updateInventorySkuTemplateSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false, error: parsed.error.errors[0].message };
    const userId = userIdFrom(auth);
    if (!userId) return { success: false, error: "User identity unavailable" };
    const supabase = await createClient("products.update-sku-template");
    const result = await InventoryProductsService.updateSkuTemplate(
      supabase,
      auth.context.app.activeOrgId,
      {
        id: parsed.data.id!,
        name: parsed.data.name,
        description: parsed.data.description,
        rules: parsed.data.rules,
        is_default: parsed.data.is_default,
      },
      userId
    );
    if (result.success) {
      await emitInventoryEvent(auth, userId, {
        actionKey: "warehouse.inventory.settings.sku_template.updated",
        entityType: "inventory_sku_template",
        entityId: result.data.id,
        metadata: {
          sku_template_id: result.data.id,
          name: result.data.name,
          is_default: result.data.is_default,
          updated_fields: Object.keys(parsed.data).filter((key) => key !== "id"),
        },
      });
    }
    return result;
  } catch (error) {
    return mapUnexpected(error);
  }
}

export async function archiveInventorySkuTemplateAction(rawInput: unknown) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;
    if (!hasPermission(auth, WAREHOUSE_PRODUCTS_MANAGE))
      return { success: false, error: "Unauthorized" };
    const parsed = archiveInventorySkuTemplateSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false, error: parsed.error.errors[0].message };
    const userId = userIdFrom(auth);
    if (!userId) return { success: false, error: "User identity unavailable" };
    const supabase = await createClient("products.archive-sku-template");
    const result = await InventoryProductsService.archiveSkuTemplate(
      supabase,
      auth.context.app.activeOrgId,
      parsed.data.id!,
      userId
    );
    if (result.success) {
      await emitInventoryEvent(auth, userId, {
        actionKey: "warehouse.inventory.settings.sku_template.archived",
        entityType: "inventory_sku_template",
        entityId: parsed.data.id!,
        metadata: { sku_template_id: parsed.data.id! },
      });
    }
    return result;
  } catch (error) {
    return mapUnexpected(error);
  }
}

export async function exportInventoryProductsCsvAction() {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;
    if (!hasPermission(auth, WAREHOUSE_PRODUCTS_READ)) {
      return { success: false, error: "Unauthorized" };
    }

    const userId = userIdFrom(auth);
    if (!userId) return { success: false, error: "User identity unavailable" };

    const supabase = await createClient("products.export-products-csv");
    const result = await InventoryProductImportsService.exportProductsCsv(
      supabase,
      auth.context.app.activeOrgId,
      userId
    );
    if (result.success) {
      await emitInventoryEvent(auth, userId, {
        actionKey: "warehouse.inventory.export.completed",
        entityType: "inventory_export_job",
        entityId: result.data.job_id,
        metadata: { job_id: result.data.job_id, file_name: result.data.file_name },
      });
    }
    return result;
  } catch (error) {
    return mapUnexpected(error);
  }
}

export async function createInventoryUnitAction(rawInput: unknown) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;
    if (!hasPermission(auth, WAREHOUSE_PRODUCTS_MANAGE)) {
      return { success: false, error: "Unauthorized" };
    }

    const parsed = createInventoryUnitSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false, error: parsed.error.errors[0].message };

    const userId = userIdFrom(auth);
    if (!userId) return { success: false, error: "User identity unavailable" };

    const supabase = await createClient("products.create-unit");
    const result = await InventoryProductsService.createUnit(
      supabase,
      auth.context.app.activeOrgId,
      {
        code: parsed.data.code!,
        name: parsed.data.name!,
        unit_kind: parsed.data.unit_kind!,
        precision: parsed.data.precision,
      },
      userId
    );
    if (result.success) {
      await emitInventoryEvent(auth, userId, {
        actionKey: "warehouse.inventory.settings.unit.created",
        entityType: "inventory_unit",
        entityId: result.data.id,
        metadata: {
          unit_id: result.data.id,
          code: result.data.code,
          name: result.data.name,
          unit_kind: parsed.data.unit_kind!,
        },
      });
    }
    return result;
  } catch (error) {
    return mapUnexpected(error);
  }
}

export async function archiveInventoryUnitAction(rawInput: unknown) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;
    if (!hasPermission(auth, WAREHOUSE_PRODUCTS_MANAGE)) {
      return { success: false, error: "Unauthorized" };
    }

    const parsed = archiveInventoryUnitSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false, error: parsed.error.errors[0].message };

    const userId = userIdFrom(auth);
    if (!userId) return { success: false, error: "User identity unavailable" };

    const supabase = await createClient("products.archive-unit");
    const result = await InventoryProductsService.archiveUnit(
      supabase,
      auth.context.app.activeOrgId,
      parsed.data.id,
      userId
    );
    if (result.success) {
      await emitInventoryEvent(auth, userId, {
        actionKey: "warehouse.inventory.settings.unit.archived",
        entityType: "inventory_unit",
        entityId: parsed.data.id,
        metadata: { unit_id: parsed.data.id },
      });
    }
    return result;
  } catch (error) {
    return mapUnexpected(error);
  }
}

export async function createInventoryTaxRateAction(rawInput: unknown) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;
    if (!hasPermission(auth, WAREHOUSE_PRODUCTS_MANAGE)) {
      return { success: false, error: "Unauthorized" };
    }

    const parsed = createInventoryTaxRateSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false, error: parsed.error.errors[0].message };

    const userId = userIdFrom(auth);
    if (!userId) return { success: false, error: "User identity unavailable" };

    const supabase = await createClient("products.create-tax-rate");
    const result = await InventoryProductsService.createTaxRate(
      supabase,
      auth.context.app.activeOrgId,
      {
        name: parsed.data.name,
        code: parsed.data.code,
        rate_percent: parsed.data.rate_percent,
        is_default: parsed.data.is_default,
      },
      userId
    );
    if (result.success) {
      await emitInventoryEvent(auth, userId, {
        actionKey: "warehouse.inventory.settings.tax_rate.created",
        entityType: "inventory_tax_rate",
        entityId: result.data.id,
        metadata: {
          tax_rate_id: result.data.id,
          code: result.data.code,
          name: result.data.name,
          rate_percent: result.data.rate_percent,
          is_default: result.data.is_default,
        },
      });
    }
    return result;
  } catch (error) {
    return mapUnexpected(error);
  }
}

export async function archiveInventoryTaxRateAction(rawInput: unknown) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;
    if (!hasPermission(auth, WAREHOUSE_PRODUCTS_MANAGE)) {
      return { success: false, error: "Unauthorized" };
    }

    const parsed = archiveInventoryTaxRateSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false, error: parsed.error.errors[0].message };

    const userId = userIdFrom(auth);
    if (!userId) return { success: false, error: "User identity unavailable" };

    const supabase = await createClient("products.archive-tax-rate");
    const result = await InventoryProductsService.archiveTaxRate(
      supabase,
      auth.context.app.activeOrgId,
      parsed.data.id,
      userId
    );
    if (result.success) {
      await emitInventoryEvent(auth, userId, {
        actionKey: "warehouse.inventory.settings.tax_rate.archived",
        entityType: "inventory_tax_rate",
        entityId: parsed.data.id,
        metadata: { tax_rate_id: parsed.data.id },
      });
    }
    return result;
  } catch (error) {
    return mapUnexpected(error);
  }
}

export async function createInventoryTagAction(rawInput: unknown) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;
    if (!hasPermission(auth, WAREHOUSE_PRODUCTS_MANAGE)) {
      return { success: false, error: "Unauthorized" };
    }

    const parsed = createInventoryTagSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false, error: parsed.error.errors[0].message };

    const userId = userIdFrom(auth);
    if (!userId) return { success: false, error: "User identity unavailable" };

    const supabase = await createClient("products.create-tag");
    const result = await InventoryProductsService.createTag(
      supabase,
      auth.context.app.activeOrgId,
      {
        name: parsed.data.name,
        color: parsed.data.color,
      },
      userId
    );
    if (result.success) {
      await emitInventoryEvent(auth, userId, {
        actionKey: "warehouse.inventory.settings.tag.created",
        entityType: "inventory_tag",
        entityId: result.data.id,
        metadata: {
          tag_id: result.data.id,
          name: result.data.name,
          color: result.data.color,
        },
      });
    }
    return result;
  } catch (error) {
    return mapUnexpected(error);
  }
}

export async function archiveInventoryTagAction(rawInput: unknown) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;
    if (!hasPermission(auth, WAREHOUSE_PRODUCTS_MANAGE)) {
      return { success: false, error: "Unauthorized" };
    }

    const parsed = archiveInventoryTagSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false, error: parsed.error.errors[0].message };

    const userId = userIdFrom(auth);
    const supabase = await createClient("products.archive-tag");
    const result = await InventoryProductsService.archiveTag(
      supabase,
      auth.context.app.activeOrgId,
      parsed.data.id
    );
    if (result.success) {
      await emitInventoryEvent(auth, userId, {
        actionKey: "warehouse.inventory.settings.tag.archived",
        entityType: "inventory_tag",
        entityId: parsed.data.id,
        metadata: { tag_id: parsed.data.id },
      });
    }
    return result;
  } catch (error) {
    return mapUnexpected(error);
  }
}

export async function createInventoryBrandAction(rawInput: unknown) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;
    if (!hasPermission(auth, WAREHOUSE_PRODUCTS_MANAGE)) {
      return { success: false, error: "Unauthorized" };
    }

    const parsed = createInventoryMasterDataSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false, error: parsed.error.errors[0].message };

    const userId = userIdFrom(auth);
    if (!userId) return { success: false, error: "User identity unavailable" };

    const supabase = await createClient("products.create-brand");
    return InventoryProductsService.createBrand(
      supabase,
      auth.context.app.activeOrgId,
      parsed.data.name,
      userId
    );
  } catch (error) {
    return mapUnexpected(error);
  }
}

export async function createInventoryManufacturerAction(rawInput: unknown) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;
    if (!hasPermission(auth, WAREHOUSE_PRODUCTS_MANAGE)) {
      return { success: false, error: "Unauthorized" };
    }

    const parsed = createInventoryMasterDataSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false, error: parsed.error.errors[0].message };

    const userId = userIdFrom(auth);
    if (!userId) return { success: false, error: "User identity unavailable" };

    const supabase = await createClient("products.create-manufacturer");
    return InventoryProductsService.createManufacturer(
      supabase,
      auth.context.app.activeOrgId,
      parsed.data.name,
      userId
    );
  } catch (error) {
    return mapUnexpected(error);
  }
}

export async function updateInventoryProductAction(rawInput: unknown) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;
    if (!hasPermission(auth, WAREHOUSE_PRODUCTS_MANAGE)) {
      return { success: false, error: "Unauthorized" };
    }

    const parsed = updateInventoryProductSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false, error: parsed.error.errors[0].message };

    const userId = userIdFrom(auth);
    if (!userId) return { success: false, error: "User identity unavailable" };

    const supabase = await createClient("products.update-product");
    const result = await InventoryProductsService.updateProduct(
      supabase,
      auth.context.app.activeOrgId,
      {
        id: parsed.data.id!,
        name: parsed.data.name,
        description: parsed.data.description,
        status: parsed.data.status,
        product_type: parsed.data.product_type,
        base_unit_id: parsed.data.base_unit_id,
        returnable: parsed.data.returnable,
        brand_name: parsed.data.brand_name,
        manufacturer_name: parsed.data.manufacturer_name,
        length_value: parsed.data.length_value,
        width_value: parsed.data.width_value,
        height_value: parsed.data.height_value,
        dimension_unit: parsed.data.dimension_unit,
        weight_value: parsed.data.weight_value,
        weight_unit: parsed.data.weight_unit,
        sales_description: parsed.data.sales_description,
        purchase_description: parsed.data.purchase_description,
        preferred_supplier_id: parsed.data.preferred_supplier_id,
        sales_account_code: parsed.data.sales_account_code,
        purchase_account_code: parsed.data.purchase_account_code,
        tax_code: parsed.data.tax_code,
        tax_rate_percent: parsed.data.tax_rate_percent,
        tags: parsed.data.tags,
        unit_conversions: parsed.data.unit_conversions?.map((conversion) => ({
          from_unit_id: conversion.from_unit_id!,
          to_unit_id: conversion.to_unit_id!,
          factor: conversion.factor!,
          rounding_mode: conversion.rounding_mode,
        })),
      },
      userId
    );

    if (result.success) {
      await eventService.emit({
        actionKey: "warehouse.inventory.product.updated",
        actorType: "user",
        actorUserId: userId,
        organizationId: auth.context.app.activeOrgId,
        branchId: auth.context.app.activeBranchId ?? null,
        entityType: "inventory_product",
        entityId: parsed.data.id,
        eventTier: "baseline",
        metadata: {
          product_id: parsed.data.id,
          updated_fields: Object.keys(parsed.data).filter((k) => k !== "id"),
        },
      });
    }

    return result;
  } catch (error) {
    return mapUnexpected(error);
  }
}

/**
 * Saves the product edit form in one call: the product (as
 * updateInventoryProductAction) and then the custom field values of the
 * product and its variants, a few at a time, under the same permission check.
 */
export async function saveInventoryProductAction(rawInput: unknown) {
  try {
    const parsed = saveInventoryProductSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false, error: parsed.error.errors[0].message };
    const { custom_field_values: values = [], ...product } = parsed.data;

    const updated = await updateInventoryProductAction(product);
    if (!updated.success || values.length === 0) return updated;

    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;
    const orgId = auth.context.app.activeOrgId;
    const supabase = await createClient("products.save-product");

    // Values may target only this product and its own variants.
    const variantTargets = [
      ...new Set(values.map((value) => value.variant_id).filter((id): id is string => !!id)),
    ];
    if (variantTargets.length > 0) {
      const { data: variants, error } = await supabase
        .from("inventory_variants")
        .select("id")
        .eq("organization_id", orgId)
        .eq("product_id", product.id!)
        .in("id", variantTargets);
      if (error) return { success: false, error: error.message };
      if ((variants ?? []).length !== variantTargets.length)
        return { success: false, error: "Custom field target is invalid" };
    }
    if (
      values.some(
        (value) =>
          value.lot_id ||
          value.serial_id ||
          (value.product_id ? value.product_id !== product.id : !value.variant_id)
      )
    ) {
      return { success: false, error: "Custom field target is invalid" };
    }

    const userId = userIdFrom(auth);
    const CONCURRENCY = 8;
    for (let start = 0; start < values.length; start += CONCURRENCY) {
      const results = await Promise.all(
        values.slice(start, start + CONCURRENCY).map((value) =>
          InventoryEnterpriseService.setCustomFieldValue(supabase, orgId, {
            field_id: value.field_id!,
            product_id: value.product_id,
            variant_id: value.variant_id,
            value_text: value.value_text,
            value_number: value.value_number,
            value_date: value.value_date,
            value_boolean: value.value_boolean,
            value_json: value.value_json,
            actor_user_id: userId,
          })
        )
      );
      const failed = results.find((result) => !result.success);
      if (failed) return failed;
    }
    return updated;
  } catch (error) {
    return mapUnexpected(error);
  }
}

/**
 * Archives the products ticked in the list, one by one (each with its own
 * audit event); says how many went and which did not.
 */
export async function archiveInventoryProductsAction(rawInput: unknown) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;
    if (!hasPermission(auth, WAREHOUSE_PRODUCTS_ARCHIVE)) {
      return { success: false as const, error: "Unauthorized" };
    }
    const parsed = archiveInventoryProductsSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false as const, error: parsed.error.errors[0].message };
    const userId = userIdFrom(auth);
    if (!userId) return { success: false as const, error: "User identity unavailable" };

    const supabase = await createClient("products.archive-products");
    const failed: Array<{ id: string; error: string }> = [];
    let archived = 0;
    for (const id of [...new Set(parsed.data.ids)]) {
      const result = await InventoryProductsService.archiveProduct(
        supabase,
        auth.context.app.activeOrgId,
        id,
        userId
      );
      if (!result.success) {
        failed.push({ id, error: (result as { error: string }).error });
        continue;
      }
      archived += 1;
      await eventService.emit({
        actionKey: "warehouse.inventory.product.archived",
        actorType: "user",
        actorUserId: userId,
        organizationId: auth.context.app.activeOrgId,
        branchId: auth.context.app.activeBranchId ?? null,
        entityType: "inventory_product",
        entityId: id,
        eventTier: "enhanced",
        metadata: { product_id: id, bulk: true },
      });
    }
    return { success: true as const, data: { archived, failed } };
  } catch (error) {
    return mapUnexpected(error);
  }
}

export async function archiveInventoryProductAction(rawInput: unknown) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;
    if (!hasPermission(auth, WAREHOUSE_PRODUCTS_ARCHIVE)) {
      return { success: false, error: "Unauthorized" };
    }

    const parsed = archiveInventoryProductSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false, error: parsed.error.errors[0].message };

    const userId = userIdFrom(auth);
    if (!userId) return { success: false, error: "User identity unavailable" };

    const supabase = await createClient("products.archive-product");
    const result = await InventoryProductsService.archiveProduct(
      supabase,
      auth.context.app.activeOrgId,
      parsed.data.id,
      userId
    );

    if (result.success) {
      await eventService.emit({
        actionKey: "warehouse.inventory.product.archived",
        actorType: "user",
        actorUserId: userId,
        organizationId: auth.context.app.activeOrgId,
        branchId: auth.context.app.activeBranchId ?? null,
        entityType: "inventory_product",
        entityId: parsed.data.id,
        eventTier: "enhanced",
        metadata: { product_id: parsed.data.id },
      });
    }

    return result;
  } catch (error) {
    return mapUnexpected(error);
  }
}

/** Jednostki and magazyny of the whole organization, as MMJ targets (U4). */
export async function listTransferTargetsAction() {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;
    if (!hasPermission(auth, WAREHOUSE_INVENTORY_OPERATE)) {
      return { success: false, error: "Unauthorized" };
    }
    const supabase = await createClient("products.list-transfer-targets");
    return WarehouseStockService.documentUnits(supabase, auth.context.app.activeOrgId, null);
  } catch (error) {
    return mapUnexpected(error);
  }
}

/** Jednostki and magazyny of the active branch, for a document's magazyn (U3). */
export async function listDocumentWarehousesAction() {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;
    if (!hasPermission(auth, WAREHOUSE_INVENTORY_READ)) {
      return { success: false, error: "Unauthorized" };
    }
    const branch = requireActiveBranch(auth);
    if (!branch.success) return branch;
    const supabase = await createClient("products.list-document-warehouses");
    return WarehouseStockService.documentUnits(
      supabase,
      auth.context.app.activeOrgId,
      branch.branchId
    );
  } catch (error) {
    return mapUnexpected(error);
  }
}

const warehouseStockSchema = z.object({
  warehouseId: z.string().uuid(),
  variantIds: z.array(z.string().uuid()).max(500),
});

/**
 * What one magazyn of the active branch holds of the given parts (2026-12-09):
 * an issue may take only that much, the editor shows it per line.
 */
export async function getWarehouseStockAction(rawInput: unknown) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;
    if (!hasPermission(auth, WAREHOUSE_INVENTORY_READ)) {
      return { success: false as const, error: "Unauthorized" };
    }
    const branch = requireActiveBranch(auth);
    if (!branch.success) return branch;
    const parsed = warehouseStockSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false as const, error: "Invalid input" };
    const supabase = await createClient("products.warehouse-stock");
    return WarehouseStockService.inWarehouse(
      supabase,
      auth.context.app.activeOrgId,
      branch.branchId,
      parsed.data.warehouseId,
      parsed.data.variantIds
    );
  } catch (error) {
    return mapUnexpected(error);
  }
}

const productAvailabilitySchema = z.object({ productId: z.string().uuid() });

/**
 * Zakładka Dostępność (2026-12-09): one product on every branch of the
 * organization, per magazyn. Needs stock read; the database function checks it
 * again for the organization.
 */
export async function getProductAvailabilityAction(rawInput: unknown) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;
    if (!hasPermission(auth, WAREHOUSE_INVENTORY_READ)) {
      return { success: false as const, error: "Unauthorized" };
    }
    const parsed = productAvailabilitySchema.safeParse(rawInput);
    if (!parsed.success) return { success: false as const, error: "Invalid input" };
    const supabase = await createClient("products.availability");
    return WarehouseStockService.productAvailability(
      supabase,
      auth.context.app.activeOrgId,
      parsed.data.productId
    );
  } catch (error) {
    return mapUnexpected(error);
  }
}

export async function listInventoryBalancesAction(rawInput: unknown) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;
    if (!hasPermission(auth, WAREHOUSE_INVENTORY_READ)) {
      return { success: false, error: "Unauthorized" };
    }

    const branch = requireActiveBranch(auth);
    if (!branch.success) return branch;

    const parsed = dataViewListParamsSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false, error: parsed.error.errors[0].message };

    const supabase = await createClient("products.list-balances");
    return InventoryBalancesService.listBalances(
      supabase,
      auth.context.app.activeOrgId,
      branch.branchId,
      normalizeListParams(parsed.data)
    );
  } catch (error) {
    return mapUnexpected(error);
  }
}

export async function getInventoryBalanceAction(rawInput: unknown) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;
    if (!hasPermission(auth, WAREHOUSE_INVENTORY_READ)) {
      return { success: false, error: "Unauthorized" };
    }
    const branch = requireActiveBranch(auth);
    if (!branch.success) return branch;

    const parsed = getByIdSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false, error: parsed.error.errors[0].message };

    const supabase = await createClient("products.get-balance");
    return InventoryBalancesService.getBalanceDetail(
      supabase,
      auth.context.app.activeOrgId,
      branch.branchId,
      parsed.data.id
    );
  } catch (error) {
    return mapUnexpected(error);
  }
}

export async function listInventoryMovementsAction(rawInput: unknown) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;
    if (!hasPermission(auth, WAREHOUSE_INVENTORY_READ)) {
      return { success: false, error: "Unauthorized" };
    }
    const branch = requireActiveBranch(auth);
    if (!branch.success) return branch;

    const parsed = dataViewListParamsSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false, error: parsed.error.errors[0].message };

    const supabase = await createClient("products.list-movements");
    return InventoryMovementsService.listMovements(
      supabase,
      auth.context.app.activeOrgId,
      branch.branchId,
      normalizeListParams(parsed.data)
    );
  } catch (error) {
    return mapUnexpected(error);
  }
}

export async function getInventoryMovementAction(rawInput: unknown) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;
    if (!hasPermission(auth, WAREHOUSE_INVENTORY_READ)) {
      return { success: false, error: "Unauthorized" };
    }
    const branch = requireActiveBranch(auth);
    if (!branch.success) return branch;

    const input = rawInput as { id?: string; identifier?: string };
    const identifier = input?.identifier || input?.id;
    if (!identifier || typeof identifier !== "string") {
      return { success: false, error: "Movement identifier is required" };
    }

    const supabase = await createClient("products.get-movement");
    return InventoryMovementsService.getMovementDetail(
      supabase,
      auth.context.app.activeOrgId,
      branch.branchId,
      identifier
    );
  } catch (error) {
    return mapUnexpected(error);
  }
}

export async function createDraftMovementAction(rawInput: unknown) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;
    if (!hasPermission(auth, WAREHOUSE_INVENTORY_OPERATE)) {
      return { success: false, error: "Unauthorized" };
    }
    const branch = requireActiveBranch(auth);
    if (!branch.success) return branch;

    const userId = userIdFrom(auth);
    if (!userId) return { success: false, error: "User identity unavailable" };

    const parsed = createDraftMovementSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false, error: parsed.error.errors[0].message };

    const supabase = await createClient("products.create-draft-movement");
    const receivingLocationId = await receivingDestinationFor(
      supabase,
      auth.context.app.activeOrgId,
      branch.branchId,
      parsed.data.movement_type_code!
    );
    const lineWarehouses = await matcherLineWarehouses(
      supabase,
      auth.context.app.activeOrgId,
      branch.branchId,
      parsed.data.lines!
    );
    if (
      warehousesOf(
        parsed.data.lines!.map((line) => ({
          warehouse_id:
            (line.source_line_id && lineWarehouses.get(line.source_line_id)) ||
            parsed.data.warehouse_id ||
            null,
        }))
      ).length > 1
    ) {
      // One document = one magazyn: a delivery of several magazyny is posted
      // at once, as one PZ per magazyn, not kept as one draft.
      return { success: false, error: "draft_several_warehouses" };
    }
    if (
      await missingWarehouse(
        supabase,
        auth.context.app.activeOrgId,
        branch.branchId,
        parsed.data.lines!.map((line) => ({
          warehouse_id:
            (line.source_line_id && lineWarehouses.get(line.source_line_id)) ||
            parsed.data.warehouse_id ||
            null,
        }))
      )
    ) {
      return { success: false, error: "warehouse_required" };
    }
    const created = InventoryMovementsService.createDraft(
      supabase,
      auth.context.app.activeOrgId,
      branch.branchId,
      {
        movement_type_code: parsed.data.movement_type_code!,
        lines: parsed.data.lines!.map((line) => ({
          warehouse_id:
            (line.source_line_id && lineWarehouses.get(line.source_line_id)) ||
            parsed.data.warehouse_id ||
            null,
          destination_warehouse_id: parsed.data.destination_warehouse_id ?? null,
          variant_id: line.variant_id!,
          source_location_id: line.source_location_id ?? null,
          destination_location_id: receivingLocationId ?? line.destination_location_id ?? null,
          unit_id: line.unit_id!,
          quantity: line.quantity!,
          unit_cost: line.unit_cost ?? null,
          total_cost: line.total_cost ?? null,
          currency: line.currency ?? null,
          note: line.note ?? null,
        })),
        operation_date: parsed.data.operation_date ?? null,
        document_date: parsed.data.document_date ?? null,
        sender_name: parsed.data.sender_name ?? null,
        sender_details: (parsed.data.sender_details as any) ?? null,
        recipient_name: parsed.data.recipient_name ?? null,
        recipient_details: (parsed.data.recipient_details as any) ?? null,
        external_reference: parsed.data.external_reference ?? null,
        note: parsed.data.note ?? null,
        idempotency_key: parsed.data.idempotency_key ?? null,
      },
      userId
    );
    return withActivity(created, (result) =>
      movementDraftActivity(
        "warehouse.inventory.movement.draft_created",
        { orgId: auth.context.app.activeOrgId, branchId: branch.branchId, userId },
        result.data.movement_id,
        result.data.draft_number
      )
    );
  } catch (error) {
    return mapUnexpected(error);
  }
}

export async function finalizePostingAction(rawInput: unknown) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;
    if (!hasPermission(auth, WAREHOUSE_INVENTORY_OPERATE)) {
      return { success: false, error: "Unauthorized" };
    }

    const parsed = postMovementSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false, error: parsed.error.errors[0].message };

    const userId = userIdFrom(auth);
    if (!userId) return { success: false, error: "User identity unavailable" };

    const supabase = await createClient("products.finalize-posting");
    const { data: header } = await supabase
      .from("inventory_movement_headers")
      .select("organization_id, movement_type_code, sender_details, recipient_details")
      .eq("id", parsed.data.id)
      .maybeSingle();
    if (header) {
      const h = header as {
        organization_id: string;
        movement_type_code: string | null;
        sender_details: unknown;
        recipient_details: unknown;
      };
      const refusal = await counterpartyRefusal(
        supabase,
        h.organization_id,
        h.movement_type_code,
        h.sender_details,
        h.recipient_details
      );
      if (refusal) return { success: false, error: refusal };
    }
    const result = await InventoryMovementsService.finalizePosting(
      supabase,
      parsed.data.id,
      userId
    );
    // The activity event is written by the database when the document is posted
    // (trigger inventory_movement_activity_event), for every posting path.
    return result;
  } catch (error) {
    return mapUnexpected(error);
  }
}

export async function cancelMovementAction(rawInput: unknown) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;
    if (!hasPermission(auth, WAREHOUSE_INVENTORY_OPERATE)) {
      return { success: false, error: "Unauthorized" };
    }

    const parsed = postMovementSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false, error: parsed.error.errors[0].message };

    const userId = userIdFrom(auth);
    if (!userId) return { success: false, error: "User identity unavailable" };

    const supabase = await createClient("products.cancel-movement");
    return withActivity(
      InventoryMovementsService.cancelMovement(supabase, parsed.data.id, userId),
      async () => {
        const { data } = await supabase
          .from("inventory_movement_headers")
          .select("branch_id, document_number, draft_number")
          .eq("id", parsed.data.id)
          .maybeSingle();
        const row = data as {
          branch_id?: string | null;
          document_number?: string | null;
          draft_number?: string | null;
        } | null;
        return movementDraftActivity(
          "warehouse.inventory.movement.cancelled",
          {
            orgId: auth.context.app.activeOrgId,
            branchId: row?.branch_id ?? auth.context.app.activeBranchId ?? null,
            userId,
          },
          parsed.data.id,
          row?.document_number ?? row?.draft_number
        );
      }
    );
  } catch (error) {
    return mapUnexpected(error);
  }
}

const reverseMovementWithReasonSchema = z.object({
  id: z.string().uuid(),
  reason: z.string().trim().min(1).max(500),
});

/** Storno of a posted movement in the active branch, with a required reason. */
export async function reverseMovementAction(rawInput: unknown) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;
    if (!hasPermission(auth, WAREHOUSE_INVENTORY_OPERATE)) {
      return { success: false, error: "unauthorized" };
    }
    const branch = requireActiveBranch(auth);
    if (!branch.success) return branch;

    const parsed = reverseMovementWithReasonSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false, error: "reason_required" };
    const userId = userIdFrom(auth);
    if (!userId) return { success: false, error: "unauthorized" };

    const supabase = await createClient("products.reverse-movement");
    const { data: header } = await supabase
      .from("inventory_movement_headers")
      .select("id")
      .eq("id", parsed.data.id!)
      .eq("organization_id", auth.context.app.activeOrgId)
      .eq("branch_id", branch.branchId)
      .maybeSingle();
    if (!header) return { success: false, error: "not_found" };

    return InventoryMovementsService.reverseMovement(
      supabase,
      parsed.data.id!,
      userId,
      parsed.data.reason!
    );
  } catch (error) {
    return mapUnexpected(error);
  }
}

const receiptCorrectionSchema = z.object({
  movement_id: z.string().uuid(),
  reason: z.string().trim().min(1).max(500),
  lines: z
    .array(z.object({ original_line_id: z.string().uuid(), quantity: z.number().positive() }))
    .min(1)
    .max(500),
});

/** KPZ: correct a posted PZ of the active branch downwards, line by line. */
export async function postReceiptCorrectionAction(rawInput: unknown) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;
    if (!hasPermission(auth, WAREHOUSE_INVENTORY_OPERATE)) {
      return { success: false, error: "unauthorized" };
    }
    const branch = requireActiveBranch(auth);
    if (!branch.success) return branch;

    const parsed = receiptCorrectionSchema.safeParse(rawInput);
    if (!parsed.success) {
      return {
        success: false,
        error: parsed.error.errors.some((e) => e.path[0] === "reason")
          ? "reason_required"
          : "invalid_input",
      };
    }
    const userId = userIdFrom(auth);
    if (!userId) return { success: false, error: "unauthorized" };

    const supabase = await createClient("products.post-receipt-correction");
    return InventoryMovementsService.postReceiptCorrection(supabase, {
      actorUserId: userId,
      organizationId: auth.context.app.activeOrgId,
      branchId: branch.branchId,
      movementId: parsed.data.movement_id!,
      reason: parsed.data.reason!,
      lines: parsed.data.lines!.map((l) => ({
        originalLineId: l.original_line_id!,
        quantity: l.quantity!,
      })),
    });
  } catch (error) {
    return mapUnexpected(error);
  }
}

/** KWZ: correct a posted WZ of the active branch (customer return), line by line. */
export async function postIssueCorrectionAction(rawInput: unknown) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;
    if (!hasPermission(auth, WAREHOUSE_INVENTORY_OPERATE)) {
      return { success: false, error: "unauthorized" };
    }
    const branch = requireActiveBranch(auth);
    if (!branch.success) return branch;

    const parsed = receiptCorrectionSchema.safeParse(rawInput);
    if (!parsed.success) {
      return {
        success: false,
        error: parsed.error.errors.some((e) => e.path[0] === "reason")
          ? "reason_required"
          : "invalid_input",
      };
    }
    const userId = userIdFrom(auth);
    if (!userId) return { success: false, error: "unauthorized" };

    const supabase = await createClient("products.post-issue-correction");
    return InventoryMovementsService.postIssueCorrection(supabase, {
      actorUserId: userId,
      organizationId: auth.context.app.activeOrgId,
      branchId: branch.branchId,
      movementId: parsed.data.movement_id!,
      reason: parsed.data.reason!,
      lines: parsed.data.lines!.map((l) => ({
        originalLineId: l.original_line_id!,
        quantity: l.quantity!,
      })),
    });
  } catch (error) {
    return mapUnexpected(error);
  }
}

/** ZWU: unused parts of a WU (261) come back from the repair order. */
export async function postRepairOrderReturnAction(rawInput: unknown) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;
    if (!hasPermission(auth, WAREHOUSE_INVENTORY_OPERATE)) {
      return { success: false, error: "unauthorized" };
    }
    const branch = requireActiveBranch(auth);
    if (!branch.success) return branch;

    const parsed = receiptCorrectionSchema.safeParse(rawInput);
    if (!parsed.success) {
      return {
        success: false,
        error: parsed.error.errors.some((e) => e.path[0] === "reason")
          ? "reason_required"
          : "invalid_input",
      };
    }
    const userId = userIdFrom(auth);
    if (!userId) return { success: false, error: "unauthorized" };

    const supabase = await createClient("products.post-repair-order-return");
    return InventoryMovementsService.postIssueCorrection(
      supabase,
      {
        actorUserId: userId,
        organizationId: auth.context.app.activeOrgId,
        branchId: branch.branchId,
        movementId: parsed.data.movement_id!,
        reason: parsed.data.reason!,
        lines: parsed.data.lines!.map((l) => ({
          originalLineId: l.original_line_id!,
          quantity: l.quantity!,
        })),
      },
      "inventory_post_repair_order_return"
    );
  } catch (error) {
    return mapUnexpected(error);
  }
}

export async function addLinesToDraftAction(rawInput: unknown) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;
    if (!hasPermission(auth, WAREHOUSE_INVENTORY_OPERATE)) {
      return { success: false, error: "Unauthorized" };
    }
    const branch = requireActiveBranch(auth);
    if (!branch.success) return branch;
    const userId = userIdFrom(auth);
    if (!userId) return { success: false, error: "User identity unavailable" };

    const parsed = z
      .object({
        movement_id: z.string().uuid(),
        lines: z
          .array(
            z.object({
              variant_id: z.string().uuid(),
              unit_id: z.string().uuid(),
              quantity: z.number().positive(),
              source_location_id: z.string().uuid().nullable().optional(),
              destination_location_id: z.string().uuid().nullable().optional(),
              note: z.string().nullable().optional(),
            })
          )
          .min(1),
      })
      .safeParse(rawInput);
    if (!parsed.success) return { success: false, error: parsed.error.errors[0].message };

    const supabase = await createClient("products.add-lines-to-draft");
    const orgId = auth.context.app.activeOrgId;

    const { data: header, error: headerError } = await supabase
      .from("inventory_movement_headers")
      .select("id, status, organization_id, branch_id")
      .eq("id", parsed.data.movement_id)
      .eq("organization_id", orgId)
      .eq("branch_id", branch.branchId)
      .maybeSingle();

    if (headerError) return { success: false, error: headerError.message };
    if (!header) return { success: false, error: "Movement not found" };
    if ((header as any).status !== "draft")
      return { success: false, error: "Can only add lines to draft movements" };

    const { data: maxLine } = await supabase
      .from("inventory_movement_lines")
      .select("line_number")
      .eq("movement_id", parsed.data.movement_id)
      .is("deleted_at", null)
      .order("line_number", { ascending: false })
      .limit(1)
      .maybeSingle();

    let nextLineNumber = ((maxLine as any)?.line_number ?? 0) + 1;

    for (const line of parsed.data.lines) {
      await supabase.from("inventory_movement_lines").insert({
        organization_id: orgId,
        branch_id: branch.branchId,
        movement_id: parsed.data.movement_id,
        line_number: nextLineNumber++,
        variant_id: line.variant_id,
        unit_id: line.unit_id,
        quantity: line.quantity,
        source_location_id: line.source_location_id ?? null,
        destination_location_id: line.destination_location_id ?? null,
        note: line.note ?? null,
      });
    }

    return { success: true as const };
  } catch (error) {
    return mapUnexpected(error);
  }
}

export async function removeLineFromDraftAction(rawInput: unknown) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;
    if (!hasPermission(auth, WAREHOUSE_INVENTORY_OPERATE)) {
      return { success: false, error: "Unauthorized" };
    }
    const branch = requireActiveBranch(auth);
    if (!branch.success) return branch;

    const parsed = z
      .object({ movement_id: z.string().uuid(), line_id: z.string().uuid() })
      .safeParse(rawInput);
    if (!parsed.success) return { success: false, error: parsed.error.errors[0].message };

    const supabase = await createClient("products.remove-line-from-draft");
    const orgId = auth.context.app.activeOrgId;

    const { data: header } = await supabase
      .from("inventory_movement_headers")
      .select("id, status")
      .eq("id", parsed.data.movement_id)
      .eq("organization_id", orgId)
      .eq("branch_id", branch.branchId)
      .maybeSingle();

    if (!header) return { success: false, error: "Movement not found" };
    if ((header as any).status !== "draft")
      return { success: false, error: "Can only remove lines from draft movements" };

    const { error } = await supabase
      .from("inventory_movement_lines")
      .update({ deleted_at: new Date().toISOString() })
      .eq("id", parsed.data.line_id)
      .eq("movement_id", parsed.data.movement_id)
      .eq("organization_id", orgId)
      .eq("branch_id", branch.branchId);

    if (error) return { success: false, error: error.message };
    return { success: true as const };
  } catch (error) {
    return mapUnexpected(error);
  }
}

async function saveDraftMovement(rawInput: unknown) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;
    if (!hasPermission(auth, WAREHOUSE_INVENTORY_OPERATE)) {
      return { success: false, error: "Unauthorized" };
    }
    const branch = requireActiveBranch(auth);
    if (!branch.success) return branch;
    const userId = userIdFrom(auth);
    if (!userId) return { success: false, error: "User identity unavailable" };

    const parsed = z
      .object({
        movement_id: z.string().uuid(),
        // The document's magazyn (U3); omitted = the draft keeps its own.
        warehouse_id: z.string().uuid().nullable().optional(),
        destination_warehouse_id: z.string().uuid().nullable().optional(),
        document_date: z.string().nullable().optional(),
        operation_date: z.string().nullable().optional(),
        sender_name: z.string().max(200).nullable().optional(),
        sender_details: z
          .object({
            name: z.string(),
            nip: z.string().optional(),
            phone: z.string().optional(),
            street: z.string().optional(),
            postalCode: z.string().optional(),
            city: z.string().optional(),
          })
          .nullable()
          .optional(),
        recipient_name: z.string().max(200).nullable().optional(),
        recipient_details: z
          .object({
            name: z.string(),
            nip: z.string().optional(),
            phone: z.string().optional(),
            street: z.string().optional(),
            postalCode: z.string().optional(),
            city: z.string().optional(),
          })
          .nullable()
          .optional(),
        external_reference: z.string().max(200).nullable().optional(),
        note: z.string().max(1000).nullable().optional(),
        lines: z
          .array(
            z.object({
              variant_id: z.string().uuid(),
              unit_id: z.string().uuid(),
              quantity: z.number().positive(),
              source_location_id: z.string().uuid().nullable().optional(),
              destination_location_id: z.string().uuid().nullable().optional(),
              note: z.string().nullable().optional(),
            })
          )
          .min(1, "At least one line required"),
      })
      .safeParse(rawInput);
    if (!parsed.success) return { success: false, error: parsed.error.errors[0].message };

    const supabase = await createClient("products.save-draft-movement");
    // A saved draft keeps the magazyn it was created with (e.g. from a
    // Matcher session) unless the editor names another one.
    const { data: current } = await supabase
      .from("inventory_movement_headers")
      .select("warehouse_id, destination_warehouse_id")
      .eq("id", parsed.data.movement_id)
      .maybeSingle();
    const draftWarehouse =
      parsed.data.warehouse_id !== undefined
        ? parsed.data.warehouse_id
        : ((current as { warehouse_id: string | null } | null)?.warehouse_id ?? null);
    const draftDestination =
      parsed.data.destination_warehouse_id !== undefined
        ? parsed.data.destination_warehouse_id
        : ((current as { destination_warehouse_id: string | null } | null)
            ?.destination_warehouse_id ?? null);
    return InventoryMovementsService.saveDraft(
      supabase,
      parsed.data.movement_id,
      {
        document_date: parsed.data.document_date,
        operation_date: parsed.data.operation_date,
        sender_name: parsed.data.sender_name,
        sender_details: parsed.data.sender_details,
        recipient_name: parsed.data.recipient_name,
        recipient_details: parsed.data.recipient_details,
        external_reference: parsed.data.external_reference,
        note: parsed.data.note,
        lines: parsed.data.lines.map((l) => ({
          variant_id: l.variant_id,
          unit_id: l.unit_id,
          quantity: l.quantity,
          source_location_id: l.source_location_id ?? null,
          destination_location_id: l.destination_location_id ?? null,
          note: l.note ?? null,
          warehouse_id: draftWarehouse,
          destination_warehouse_id: draftDestination,
        })),
      },
      userId
    );
  } catch (error) {
    return mapUnexpected(error);
  }
}

export async function saveDraftMovementAction(rawInput: unknown) {
  const result = await saveDraftMovement(rawInput);
  if (!result.success) return result;
  const auth = await requireWarehouseContext();
  if (auth.success) {
    const movementId = (result as { data?: { movement_id?: string } }).data?.movement_id;
    const userId = userIdFrom(auth);
    if (movementId && userId) {
      recordActivity(
        movementDraftActivity(
          "warehouse.inventory.movement.draft_saved",
          {
            orgId: auth.context.app.activeOrgId,
            branchId: auth.context.app.activeBranchId ?? null,
            userId,
          },
          movementId
        )
      );
    }
  }
  return result;
}

/** Saves the draft and posts it: the posting is the entry, not the save. */
export async function saveAndPostDraftMovementAction(rawInput: unknown) {
  const saveResult = await saveDraftMovement(rawInput);
  if (!saveResult.success) return saveResult;
  const data = (saveResult as any).data as { movement_id: string };
  return finalizePostingAction({ id: data.movement_id });
}

export async function createAndPostMovementAction(rawInput: unknown) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;
    if (!hasPermission(auth, WAREHOUSE_INVENTORY_OPERATE)) {
      return { success: false, error: "Unauthorized" };
    }
    const branch = requireActiveBranch(auth);
    if (!branch.success) return branch;
    const userId = userIdFrom(auth);
    if (!userId) return { success: false, error: "User identity unavailable" };

    const parsed = createDraftMovementSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false, error: parsed.error.errors[0].message };

    const supabase = await createClient("products.create-and-post-movement");
    const receivingLocationId = await receivingDestinationFor(
      supabase,
      auth.context.app.activeOrgId,
      branch.branchId,
      parsed.data.movement_type_code!
    );
    const lineWarehouses = await matcherLineWarehouses(
      supabase,
      auth.context.app.activeOrgId,
      branch.branchId,
      parsed.data.lines!
    );
    const movementInput = {
      movement_type_code: parsed.data.movement_type_code!,
      lines: parsed.data.lines!.map((line) => ({
        warehouse_id:
          (line.source_line_id && lineWarehouses.get(line.source_line_id)) ||
          parsed.data.warehouse_id ||
          null,
        destination_warehouse_id: parsed.data.destination_warehouse_id ?? null,
        variant_id: line.variant_id!,
        unit_id: line.unit_id!,
        quantity: line.quantity!,
        source_location_id: line.source_location_id ?? null,
        destination_location_id: receivingLocationId ?? line.destination_location_id ?? null,
        unit_cost: line.unit_cost ?? null,
        total_cost: line.total_cost ?? null,
        currency: line.currency ?? null,
        note: line.note ?? null,
      })),
      operation_date: parsed.data.operation_date ?? null,
      document_date: parsed.data.document_date ?? null,
      sender_name: parsed.data.sender_name ?? null,
      sender_details: (parsed.data.sender_details as any) ?? null,
      recipient_name: parsed.data.recipient_name ?? null,
      recipient_details: (parsed.data.recipient_details as any) ?? null,
      external_reference: parsed.data.external_reference ?? null,
      note: parsed.data.note ?? null,
      idempotency_key: parsed.data.idempotency_key ?? null,
    };

    // A PZ into the receiving zone reserves its parts in the same
    // transaction: a line from a Matcher session under its block's internal
    // order (ZW, created when new) and through that order's repair order; a
    // line delivered for a ZL (any import source that knows it) for that
    // order's line. Either both or neither.
    const attribution = receivingLocationId
      ? parsed.data.lines!.flatMap((line, index) =>
          (line.source_type === "svwms_wdd_matcher" && line.source_line_id) ||
          (line.source_order_number && line.source_product_code)
            ? [
                {
                  lineIndex: index + 1,
                  zlNumber: line.source_order_number ?? null,
                  productCode: line.source_product_code ?? null,
                  sourceLineId:
                    line.source_type === "svwms_wdd_matcher" ? (line.source_line_id ?? null) : null,
                },
              ]
            : []
        )
      : [];

    if (
      await missingWarehouse(
        supabase,
        auth.context.app.activeOrgId,
        branch.branchId,
        movementInput.lines
      )
    ) {
      return { success: false, error: "warehouse_required" };
    }

    const counterpartyError = await counterpartyRefusal(
      supabase,
      auth.context.app.activeOrgId,
      movementInput.movement_type_code,
      movementInput.sender_details,
      movementInput.recipient_details
    );
    if (counterpartyError) return { success: false, error: counterpartyError };

    // One document = one magazyn (U3): a PZ whose lines belong to several
    // magazyny becomes one PZ per magazyn, all posted in one transaction.
    if (warehousesOf(movementInput.lines).length > 1) {
      if (movementInput.movement_type_code !== "101") {
        return { success: false, error: "document_several_warehouses" };
      }
      const { lines: allLines, ...headerInput } = movementInput;
      const parts = splitByWarehouse(allLines, attribution);
      const result = await InventoryMovementsService.createAndFinalizeReceipts(
        supabase,
        auth.context.app.activeOrgId,
        branch.branchId,
        headerInput,
        parts.map((p) => ({ lines: p.lines, attribution: p.attribution })),
        userId
      );
      if (!result.success) return result;
      const docs = (result as { data: Array<Record<string, any>> }).data;
      const summaries = docs.map((d) => summarizeReceiptAttribution(d.attribution));
      const first = docs[0];
      return {
        success: true,
        data: {
          movement_id: first.movement_id,
          document_number: first.document_number,
          status: first.status,
          route_key: first.route_key,
          documents: docs.map((d) => ({
            movement_id: d.movement_id as string,
            document_number: d.document_number as string,
            route_key: d.route_key as string,
          })),
          attribution:
            attribution.length > 0
              ? {
                  attributed: summaries.reduce((n, x) => n + x.attributed, 0),
                  internalOrders: [...new Set(summaries.flatMap((x) => x.internalOrders))],
                  skipped: summaries.reduce((n, x) => n + x.skipped, 0),
                  skippedReasons: summaries.reduce<Record<string, number>>((acc, x) => {
                    for (const [k, v] of Object.entries(x.skippedReasons))
                      acc[k] = (acc[k] ?? 0) + v;
                    return acc;
                  }, {}),
                }
              : null,
        },
      };
    }

    if (attribution.length > 0) {
      const result = await InventoryMovementsService.createAndFinalizeReceipt(
        supabase,
        auth.context.app.activeOrgId,
        branch.branchId,
        movementInput,
        userId,
        attribution
      );
      if (!result.success) return result;
      const { attribution: raw, ...posted } = result.data as typeof result.data & {
        attribution?: unknown;
      };
      return {
        ...result,
        data: { ...posted, attribution: summarizeReceiptAttribution(raw) },
      };
    }

    return InventoryMovementsService.createAndFinalize(
      supabase,
      auth.context.app.activeOrgId,
      branch.branchId,
      movementInput,
      userId
    );
  } catch (error) {
    return mapUnexpected(error);
  }
}

/**
 * A movement leaving or entering the organization (PZ, KPZ) is posted only
 * with a counterparty chosen from the CRM (decision 2026-11-29): an active
 * party of this organization. Internal movements need none.
 */
async function counterpartyRefusal(
  supabase: Awaited<ReturnType<typeof createClient>>,
  orgId: string,
  typeCode: string | null | undefined,
  senderDetails: unknown,
  recipientDetails: unknown
): Promise<string | null> {
  if (!movementRequiresCrmCounterparty(typeCode)) return null;
  const partyId = movementCrmPartyId(
    senderDetails as { crmPartyId?: unknown } | null,
    recipientDetails as { crmPartyId?: unknown } | null
  );
  if (!partyId) return "counterparty_required";
  const { data, error } = await supabase
    .from("crm_parties")
    .select("id")
    .eq("organization_id", orgId)
    .eq("id", partyId)
    .eq("status", "active")
    .is("deleted_at", null)
    .maybeSingle();
  if (error) return error.message;
  return data ? null : "counterparty_not_found";
}

/**
 * The magazyn is obligatory (decision 2026-11-04): once the branch has
 * magazyny configured, every line of a new document names one -- its own
 * from the Matcher session or the document's.
 */
async function missingWarehouse(
  supabase: Awaited<ReturnType<typeof createClient>>,
  orgId: string,
  branchId: string,
  lines: Array<{ warehouse_id?: string | null }>
): Promise<boolean> {
  if (lines.every((l) => l.warehouse_id)) return false;
  try {
    const units = await WarehouseStockService.branchUnits(supabase, orgId, branchId);
    return units.success
      ? (units as { data: Array<{ warehouses: unknown[] }> }).data.some(
          (u) => u.warehouses.length > 0
        )
      : false;
  } catch {
    return false;
  }
}

/**
 * The AutoStacja magazyn of each line imported from a Matcher session (U2):
 * read on the server from the session -- the magazyn in the document, else
 * the default magazyn of the ZW's jednostka. Lines from elsewhere, or whose
 * magazyn is not configured in the branch, stay without magazyn.
 */
async function matcherLineWarehouses(
  supabase: Awaited<ReturnType<typeof createClient>>,
  orgId: string,
  branchId: string,
  lines: Array<{ source_type?: string | null; source_line_id?: string | null }>
): Promise<Map<string, string>> {
  const ids = lines
    .filter((l) => l.source_type === "svwms_wdd_matcher" && l.source_line_id)
    .map((l) => l.source_line_id as string);
  if (ids.length === 0) return new Map();
  // No magazyn is never a reason to refuse a delivery: the stock then stays
  // "without magazyn" and can be assigned later.
  try {
    const res = await WarehouseStockService.resolveMatcherLineWarehouses(
      supabase,
      orgId,
      branchId,
      ids
    );
    return res.success ? (res as { data: Map<string, string> }).data : new Map();
  } catch {
    return new Map();
  }
}

/**
 * Zone 5: a PZ (101) always lands in the branch's receiving zone, which
 * holds stock that is not yet available until it is put away. Returns the
 * receiving location to force as destination, or null when this is not a
 * 101 or the branch has no receiving location configured.
 */
async function receivingDestinationFor(
  supabase: Awaited<ReturnType<typeof createClient>>,
  orgId: string,
  branchId: string,
  movementTypeCode: string
): Promise<string | null> {
  if (movementTypeCode !== "101") return null;
  return InventoryReceivingService.getReceivingLocationId(supabase, orgId, branchId);
}

export async function searchPickerItemsAction(rawInput: unknown) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;
    if (!hasPermission(auth, WAREHOUSE_INVENTORY_READ)) {
      return { success: false, error: "Unauthorized" };
    }
    const branch = requireActiveBranch(auth);
    if (!branch.success) return branch;

    const parsed = z
      .object({
        query: z.string().optional(),
        source_location_id: z.string().uuid().nullable().optional(),
        limit: z.number().int().min(1).max(100).optional(),
      })
      .safeParse(rawInput);
    if (!parsed.success) return { success: false, error: parsed.error.errors[0].message };

    const supabase = await createClient("products.search-picker-items");
    return InventoryMovementsService.searchPickerItems(
      supabase,
      auth.context.app.activeOrgId,
      branch.branchId,
      {
        query: parsed.data.query,
        sourceLocationId: parsed.data.source_location_id,
        limit: parsed.data.limit,
      }
    );
  } catch (error) {
    return mapUnexpected(error);
  }
}

export async function listVariantsInLocationAction(rawInput: unknown) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;
    if (!hasPermission(auth, WAREHOUSE_INVENTORY_READ)) {
      return { success: false, error: "Unauthorized" };
    }
    const branch = requireActiveBranch(auth);
    if (!branch.success) return branch;

    const parsed = z
      .object({ location_id: z.string().uuid(), search: z.string().optional() })
      .safeParse(rawInput);
    if (!parsed.success) return { success: false, error: parsed.error.errors[0].message };

    const supabase = await createClient("products.list-variants-in-location");
    return InventoryMovementsService.listVariantsInLocation(
      supabase,
      auth.context.app.activeOrgId,
      branch.branchId,
      parsed.data.location_id,
      parsed.data.search
    );
  } catch (error) {
    return mapUnexpected(error);
  }
}

export async function listMovementTypesAction() {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;

    const supabase = await createClient("products.list-movement-types");
    return InventoryMovementsService.listMovementTypes(supabase, auth.context.app.activeOrgId);
  } catch (error) {
    return mapUnexpected(error);
  }
}

export async function quickReceiptAction(rawInput: unknown) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;
    if (!hasPermission(auth, WAREHOUSE_INVENTORY_OPERATE)) {
      return { success: false, error: "Unauthorized" };
    }
    const branch = requireActiveBranch(auth);
    if (!branch.success) return branch;
    const userId = userIdFrom(auth);
    if (!userId) return { success: false, error: "User identity unavailable" };

    const parsed = receiveStockSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false, error: parsed.error.errors[0].message };

    const supabase = await createClient("products.quick-receipt");
    const counterpartyError = await counterpartyRefusal(
      supabase,
      auth.context.app.activeOrgId,
      "101",
      parsed.data.sender_details,
      null
    );
    if (counterpartyError) return { success: false, error: counterpartyError };
    const draft = await InventoryMovementsService.createDraft(
      supabase,
      auth.context.app.activeOrgId,
      branch.branchId,
      {
        movement_type_code: "101",
        lines: [
          {
            variant_id: parsed.data.variant_id,
            destination_location_id: parsed.data.destination_location_id,
            unit_id: parsed.data.unit_id,
            quantity: parsed.data.quantity,
          },
        ],
        note: parsed.data.note,
        sender_name: parsed.data.sender_name ?? null,
        sender_details: (parsed.data.sender_details as any) ?? null,
        idempotency_key: crypto.randomUUID(),
      },
      userId
    );
    if (!draft.success) return draft;
    return InventoryMovementsService.finalizePosting(supabase, draft.data.movement_id, userId);
  } catch (error) {
    return mapUnexpected(error);
  }
}

export async function quickBinMoveAction(rawInput: unknown) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;
    if (!hasPermission(auth, WAREHOUSE_INVENTORY_OPERATE)) {
      return { success: false, error: "Unauthorized" };
    }
    const branch = requireActiveBranch(auth);
    if (!branch.success) return branch;
    const userId = userIdFrom(auth);
    if (!userId) return { success: false, error: "User identity unavailable" };

    const parsed = transferStockSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false, error: parsed.error.errors[0].message };

    const supabase = await createClient("products.quick-bin-move");
    const draft = await InventoryMovementsService.createDraft(
      supabase,
      auth.context.app.activeOrgId,
      branch.branchId,
      {
        movement_type_code: "801",
        lines: [
          {
            variant_id: parsed.data.variant_id,
            source_location_id: parsed.data.source_location_id,
            destination_location_id: parsed.data.destination_location_id,
            unit_id: parsed.data.unit_id,
            quantity: parsed.data.quantity,
          },
        ],
        note: parsed.data.note,
        idempotency_key: crypto.randomUUID(),
      },
      userId
    );
    if (!draft.success) return draft;
    return InventoryMovementsService.finalizePosting(supabase, draft.data.movement_id, userId);
  } catch (error) {
    return mapUnexpected(error);
  }
}

// Legacy aliases — these call the new v1 system
export const receiveStockAction = quickReceiptAction;
export const transferStockAction = quickBinMoveAction;

export async function issueStockAction(_rawInput: unknown) {
  return {
    success: false as const,
    error: "Issue movements not yet available in v1. Use the movements page.",
  };
}

export async function adjustStockAction(_rawInput: unknown) {
  return {
    success: false as const,
    error: "Adjustment movements not yet available in v1. Use the movements page.",
  };
}

// Legacy alias
export const postMovementAction = finalizePostingAction;

export async function createInventoryOptionGroupAction(rawInput: unknown) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;
    if (!hasPermission(auth, WAREHOUSE_PRODUCTS_MANAGE))
      return { success: false, error: "Unauthorized" };
    const parsed = createOptionGroupSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false, error: parsed.error.errors[0].message };
    const userId = userIdFrom(auth);
    const supabase = await createClient("products.create-option-group");
    return InventoryProductsService.createOptionGroup(supabase, auth.context.app.activeOrgId, {
      name: parsed.data.name!,
      display_order: parsed.data.display_order,
      actor_user_id: userId,
    });
  } catch (error) {
    return mapUnexpected(error);
  }
}

export async function createInventoryOptionValueAction(rawInput: unknown) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;
    if (!hasPermission(auth, WAREHOUSE_PRODUCTS_MANAGE))
      return { success: false, error: "Unauthorized" };
    const parsed = createOptionValueSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false, error: parsed.error.errors[0].message };
    const userId = userIdFrom(auth);
    const supabase = await createClient("products.create-option-value");
    return InventoryProductsService.createOptionValue(supabase, auth.context.app.activeOrgId, {
      option_group_id: parsed.data.option_group_id!,
      value: parsed.data.value!,
      display_order: parsed.data.display_order,
      actor_user_id: userId,
    });
  } catch (error) {
    return mapUnexpected(error);
  }
}

export async function generateInventoryVariantsAction(rawInput: unknown) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;
    if (!hasPermission(auth, WAREHOUSE_PRODUCTS_MANAGE))
      return { success: false, error: "Unauthorized" };
    const parsed = generateVariantsSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false, error: parsed.error.errors[0].message };
    const userId = userIdFrom(auth);
    const supabase = await createClient("products.generate-variants");
    const productId = parsed.data.product_id!;
    const result = InventoryProductsService.generateVariants(
      supabase,
      auth.context.app.activeOrgId,
      {
        product_id: parsed.data.product_id!,
        variants: (parsed.data.variants ?? []).map((variant) => ({
          sku: variant.sku!,
          name: variant.name!,
          option_value_ids: variant.option_value_ids ?? [],
          barcode: variant.barcode,
          purchase_price: variant.purchase_price,
          sales_price: variant.sales_price,
          price_currency: variant.price_currency,
        })),
        actor_user_id: userId,
      }
    );
    return withActivity(result, () =>
      productUpdatedActivity(
        supabase,
        { orgId: auth.context.app.activeOrgId, userId },
        { productId },
        ["variants"]
      )
    );
  } catch (error) {
    return mapUnexpected(error);
  }
}

export async function updateInventoryVariantPricingAction(rawInput: unknown) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;
    if (!hasPermission(auth, WAREHOUSE_PRICING_MANAGE))
      return { success: false, error: "Unauthorized" };
    const parsed = updateVariantPricingSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false, error: parsed.error.errors[0].message };
    const userId = userIdFrom(auth);
    const supabase = await createClient("products.update-variant-pricing");
    return InventoryProductsService.updateVariantPricing(
      supabase,
      auth.context.app.activeOrgId,
      parsed.data.variant_id!,
      {
        purchase_price: parsed.data.purchase_price,
        sales_price: parsed.data.sales_price,
        price_currency: parsed.data.price_currency,
        actor_user_id: userId,
      }
    );
  } catch (error) {
    return mapUnexpected(error);
  }
}

/**
 * One field of a product without variants, changed in place on its card:
 * sales or purchase price, EAN, or the reorder point in the active branch.
 */
export async function quickEditInventoryVariantAction(rawInput: unknown) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;
    if (!hasPermission(auth, WAREHOUSE_PRODUCTS_MANAGE))
      return { success: false as const, error: "Unauthorized" };
    const parsed = quickEditVariantSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false as const, error: parsed.error.errors[0].message };

    const { field, value } = parsed.data;
    let stored: string | number | null = value === "" ? null : value;
    if (field !== "barcode" && stored != null) {
      const number = Number(String(stored).replace(/\s/g, "").replace(",", "."));
      if (!Number.isFinite(number) || number < 0) {
        return { success: false as const, error: "Podaj liczbę 0 lub większą." };
      }
      stored = field === "reorder_point" ? number : Math.round(number * 100) / 100;
    }

    const userId = userIdFrom(auth);
    const supabase = await createClient("products.quick-edit-variant");
    const result = InventoryProductsService.quickEditVariant(
      supabase,
      auth.context.app.activeOrgId,
      {
        product_id: parsed.data.product_id,
        variant_id: parsed.data.variant_id,
        branch_id: auth.context.app.activeBranchId ?? null,
        field,
        value: stored,
        actor_user_id: userId,
      }
    );
    return withActivity(result, () =>
      productUpdatedActivity(
        supabase,
        { orgId: auth.context.app.activeOrgId, userId },
        { productId: parsed.data.product_id, variantId: parsed.data.variant_id },
        [field]
      )
    );
  } catch (error) {
    return mapUnexpected(error);
  }
}

export async function updateInventoryVariantAction(rawInput: unknown) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;
    if (!hasPermission(auth, WAREHOUSE_PRODUCTS_MANAGE))
      return { success: false, error: "Unauthorized" };
    const parsed = updateInventoryVariantSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false, error: parsed.error.errors[0].message };
    const userId = userIdFrom(auth);
    const supabase = await createClient("products.update-variant");

    const collisions = await InventoryProductsService.checkSkuCollisions(
      supabase,
      auth.context.app.activeOrgId,
      [parsed.data.sku],
      [parsed.data.variant_id!]
    );
    if (!collisions.success) return collisions;
    if (collisions.data.length > 0) {
      return {
        success: false,
        error: `SKU already exists: ${collisions.data.map((collision) => collision.sku).join(", ")}`,
      };
    }

    const result = InventoryProductsService.updateVariantDetails(
      supabase,
      auth.context.app.activeOrgId,
      parsed.data.variant_id!,
      {
        sku: parsed.data.sku,
        name: parsed.data.name,
        status: parsed.data.status,
        barcode: parsed.data.barcode,
        purchase_price: parsed.data.purchase_price,
        sales_price: parsed.data.sales_price,
        price_currency: parsed.data.price_currency,
        reorder_point: parsed.data.reorder_point,
        preferred_supplier_id: parsed.data.preferred_supplier_id,
        default_supplier_id: parsed.data.default_supplier_id,
        actor_user_id: userId,
      }
    );
    return withActivity(result, () =>
      productUpdatedActivity(
        supabase,
        { orgId: auth.context.app.activeOrgId, userId },
        { variantId: parsed.data.variant_id },
        ["variant"]
      )
    );
  } catch (error) {
    return mapUnexpected(error);
  }
}

export async function updateInventoryVariantOptionsAction(rawInput: unknown) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;
    if (!hasPermission(auth, WAREHOUSE_PRODUCTS_MANAGE))
      return { success: false, error: "Unauthorized" };
    const parsed = updateInventoryVariantOptionsSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false, error: parsed.error.errors[0].message };
    const userId = userIdFrom(auth);
    if (!userId) return { success: false, error: "User identity unavailable" };
    const supabase = await createClient("products.update-variant-options");
    const options = (parsed.data.options ?? [])
      .map((option) => ({
        name: option.name?.trim() ?? "",
        value: option.value?.trim() ?? "",
      }))
      .filter((option): option is { name: string; value: string } =>
        Boolean(option.name && option.value)
      );
    const result = InventoryProductsService.replaceVariantOptions(
      supabase,
      auth.context.app.activeOrgId,
      parsed.data.variant_id!,
      options,
      userId
    );
    return withActivity(result, () =>
      productUpdatedActivity(
        supabase,
        { orgId: auth.context.app.activeOrgId, userId },
        { variantId: parsed.data.variant_id },
        ["variant_options"]
      )
    );
  } catch (error) {
    return mapUnexpected(error);
  }
}

export async function createInventoryLotAction(rawInput: unknown) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;
    if (!hasPermission(auth, WAREHOUSE_INVENTORY_OPERATE))
      return { success: false, error: "Unauthorized" };
    const parsed = createLotSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false, error: parsed.error.errors[0].message };
    const userId = userIdFrom(auth);
    const supabase = await createClient("products.create-lot");
    return InventoryProductsService.createLot(supabase, auth.context.app.activeOrgId, {
      product_id: parsed.data.product_id!,
      variant_id: parsed.data.variant_id!,
      lot_number: parsed.data.lot_number!,
      manufactured_at: parsed.data.manufactured_at,
      expires_at: parsed.data.expires_at,
      supplier_reference: parsed.data.supplier_reference,
      actor_user_id: userId,
    });
  } catch (error) {
    return mapUnexpected(error);
  }
}

export async function createInventorySerialAction(rawInput: unknown) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;
    if (!hasPermission(auth, WAREHOUSE_INVENTORY_OPERATE))
      return { success: false, error: "Unauthorized" };
    const parsed = createSerialSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false, error: parsed.error.errors[0].message };
    const userId = userIdFrom(auth);
    const supabase = await createClient("products.create-serial");
    return InventoryProductsService.createSerial(supabase, auth.context.app.activeOrgId, {
      product_id: parsed.data.product_id!,
      variant_id: parsed.data.variant_id!,
      serial_number: parsed.data.serial_number!,
      lot_id: parsed.data.lot_id,
      current_branch_id: parsed.data.current_branch_id,
      current_location_id: parsed.data.current_location_id,
      actor_user_id: userId,
    });
  } catch (error) {
    return mapUnexpected(error);
  }
}

export async function createInventoryReservationAction(rawInput: unknown) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;
    if (!hasPermission(auth, WAREHOUSE_INVENTORY_OPERATE))
      return { success: false, error: "Unauthorized" };
    const branch = requireActiveBranch(auth);
    if (!branch.success) return branch;
    const parsed = createReservationSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false, error: parsed.error.errors[0].message };
    const userId = userIdFrom(auth);
    const supabase = await createClient("products.create-reservation");
    return InventoryEnterpriseService.createReservation(
      supabase,
      auth.context.app.activeOrgId,
      branch.branchId,
      {
        lines: (parsed.data.lines ?? []).map((line) => ({
          variant_id: line.variant_id!,
          location_id: line.location_id!,
          quantity: line.quantity!,
          lot_id: line.lot_id,
          serial_id: line.serial_id,
        })),
        reference_type: parsed.data.reference_type,
        reference_id: parsed.data.reference_id,
        reference_number: parsed.data.reference_number,
        expires_at: parsed.data.expires_at,
        notes: parsed.data.notes,
        actor_user_id: userId,
      }
    );
  } catch (error) {
    return mapUnexpected(error);
  }
}

export async function releaseInventoryReservationAction(rawInput: unknown) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;
    if (!hasPermission(auth, WAREHOUSE_INVENTORY_OPERATE))
      return { success: false, error: "Unauthorized" };
    const parsed = releaseReservationSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false, error: parsed.error.errors[0].message };
    const supabase = await createClient("products.release-reservation");
    return InventoryEnterpriseService.releaseReservation(
      supabase,
      parsed.data.id,
      userIdFrom(auth)
    );
  } catch (error) {
    return mapUnexpected(error);
  }
}

export async function createInventoryAllocationAction(rawInput: unknown) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;
    if (!hasPermission(auth, WAREHOUSE_INVENTORY_OPERATE))
      return { success: false, error: "Unauthorized" };
    const branch = requireActiveBranch(auth);
    if (!branch.success) return branch;
    const parsed = createAllocationSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false, error: parsed.error.errors[0].message };
    const userId = userIdFrom(auth);
    const supabase = await createClient("products.create-allocation");
    return InventoryEnterpriseService.createAllocation(
      supabase,
      auth.context.app.activeOrgId,
      branch.branchId,
      {
        lines: (parsed.data.lines ?? []).map((line) => ({
          variant_id: line.variant_id!,
          location_id: line.location_id!,
          quantity: line.quantity!,
          lot_id: line.lot_id,
          serial_id: line.serial_id,
          reservation_line_id: line.reservation_line_id,
        })),
        reservation_id: parsed.data.reservation_id,
        reference_type: parsed.data.reference_type,
        reference_id: parsed.data.reference_id,
        reference_number: parsed.data.reference_number,
        actor_user_id: userId,
      }
    );
  } catch (error) {
    return mapUnexpected(error);
  }
}

export async function releaseInventoryAllocationAction(rawInput: unknown) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;
    if (!hasPermission(auth, WAREHOUSE_INVENTORY_OPERATE))
      return { success: false, error: "Unauthorized" };
    const parsed = releaseAllocationSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false, error: parsed.error.errors[0].message };
    const supabase = await createClient("products.release-allocation");
    return InventoryEnterpriseService.releaseAllocation(supabase, parsed.data.id, userIdFrom(auth));
  } catch (error) {
    return mapUnexpected(error);
  }
}

export async function lookupCrmCounterpartyForMovementAction(input: {
  counterparty_number: number;
}) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return { success: false, error: auth.error };
    if (
      !hasPermission(auth, WAREHOUSE_INVENTORY_OPERATE) ||
      !hasPermission(auth, CRM_PARTIES_READ)
    ) {
      return { success: false, error: "Unauthorized" };
    }

    const parsed = z.object({ counterparty_number: z.number().int().positive() }).safeParse(input);
    if (!parsed.success) return { success: false, error: parsed.error.errors[0].message };

    const supabase = await createClient("products.lookup-crm-counterparty-for-movement");
    return CrmPartiesService.lookupByCounterpartyNumber(
      supabase,
      auth.context.app.activeOrgId,
      parsed.data.counterparty_number
    );
  } catch (error) {
    return mapUnexpected(error);
  }
}

export async function lookupOrganizationEntityNumberForMovementAction(input: { number: number }) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return { success: false, error: auth.error };
    if (!hasPermission(auth, WAREHOUSE_INVENTORY_OPERATE)) {
      return { success: false, error: "Unauthorized" };
    }

    const parsed = z.object({ number: z.number().int().positive() }).safeParse(input);
    if (!parsed.success) return { success: false, error: parsed.error.errors[0].message };

    const supabase = await createClient("products.lookup-organization-entity-number-for-m");
    const result = await OrganizationEntityNumbersService.lookup(
      supabase,
      auth.context.app.activeOrgId,
      parsed.data.number
    );
    if (!result.success) return result;

    if (result.data.entity_type === "branch" && !hasPermission(auth, BRANCHES_READ)) {
      return { success: false, error: "Unauthorized" };
    }
    if (result.data.entity_type === "crm_party" && !hasPermission(auth, CRM_PARTIES_READ)) {
      return { success: false, error: "Unauthorized" };
    }

    return result;
  } catch (error) {
    return mapUnexpected(error);
  }
}

/**
 * Adds a counterparty from a warehouse document (PZ) and returns it filled
 * like a number lookup. Needs the narrow crm.parties.quick_create (or full
 * crm.parties.create); a counterparty with the same NIP is returned as it is.
 */
export async function quickCreateCrmPartyForMovementAction(
  input: QuickCreateCrmPartyInput
): Promise<
  | { success: true; data: { lookup: OrganizationEntityNumberLookup; created: boolean } }
  | { success: false; error: string }
> {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return { success: false as const, error: auth.error };
    if (
      !hasPermission(auth, WAREHOUSE_INVENTORY_OPERATE) ||
      !hasPermission(auth, CRM_PARTIES_READ) ||
      !(hasPermission(auth, CRM_PARTIES_QUICK_CREATE) || hasPermission(auth, CRM_PARTIES_CREATE))
    ) {
      return { success: false as const, error: "Unauthorized" };
    }

    const parsed = quickCreateCrmPartySchema.safeParse(input);
    if (!parsed.success) {
      return friendlyCrmResult({
        success: false as const,
        error: parsed.error.errors[0]?.message ?? "crm_invalid",
      });
    }

    const supabase = await createClient("crm.quick-create-party");
    const orgId = auth.context.app.activeOrgId;
    const userId = userIdFrom(auth);
    const created = await friendlyCrmResult(
      withActivity(CrmPartiesService.quickCreate(supabase, orgId, parsed.data), ({ data }) =>
        data.created && userId
          ? {
              actionKey: "crm.party.created",
              actorUserId: userId,
              organizationId: orgId,
              branchId: auth.context.app.activeBranchId ?? null,
              entityType: "crm_party",
              entityId: data.party_id,
              metadata: { name: data.display_name, source: "warehouse_document" },
            }
          : null
      )
    );
    if ("error" in created) return { success: false as const, error: created.error };

    const { data: party, error } = await supabase
      .from("crm_parties")
      .select("counterparty_number")
      .eq("organization_id", orgId)
      .eq("id", created.data.party_id)
      .maybeSingle();
    if (error || !party) return { success: false as const, error: error?.message ?? "Not found" };

    const lookup = await OrganizationEntityNumbersService.resolveParty(
      supabase,
      orgId,
      created.data.party_id,
      (party as { counterparty_number: number }).counterparty_number
    );
    if ("error" in lookup) return { success: false as const, error: lookup.error };
    return { success: true as const, data: { lookup: lookup.data, created: created.data.created } };
  } catch (error) {
    return mapUnexpected(error);
  }
}

export async function searchOrganizationEntitiesForMovementAction(input: {
  query?: string;
  entityTypes?: Array<"branch" | "crm_party">;
  limit?: number;
}) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return { success: false, error: auth.error };
    if (!hasPermission(auth, WAREHOUSE_INVENTORY_OPERATE)) {
      return { success: false, error: "Unauthorized" };
    }

    const parsed = z
      .object({
        query: z.string().max(120).optional(),
        entityTypes: z
          .array(z.enum(["branch", "crm_party"]))
          .min(1)
          .max(2)
          .optional(),
        limit: z.number().int().min(1).max(50).optional(),
      })
      .safeParse(input);
    if (!parsed.success) return { success: false, error: parsed.error.errors[0].message };

    const entityTypes = parsed.data.entityTypes ?? ["branch", "crm_party"];
    if (entityTypes.includes("branch") && !hasPermission(auth, BRANCHES_READ)) {
      return { success: false, error: "Unauthorized" };
    }
    if (entityTypes.includes("crm_party") && !hasPermission(auth, CRM_PARTIES_READ)) {
      return { success: false, error: "Unauthorized" };
    }

    const supabase = await createClient("products.search-organization-entities-for-moveme");
    return OrganizationEntityNumbersService.search(
      supabase,
      auth.context.app.activeOrgId,
      parsed.data.query,
      entityTypes,
      parsed.data.limit
    );
  } catch (error) {
    return mapUnexpected(error);
  }
}

export async function createInventoryPurchaseOrderAction(rawInput: unknown) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;
    if (!hasPermission(auth, WAREHOUSE_PROCUREMENT_MANAGE)) {
      return { success: false, error: "Unauthorized" };
    }
    const branch = requireActiveBranch(auth);
    if (!branch.success) return branch;
    const parsed = createPurchaseOrderSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false, error: parsed.error.errors[0].message };
    const userId = userIdFrom(auth);
    const supabase = await createClient("products.create-purchase-order");
    return InventoryEnterpriseService.createPurchaseOrder(
      supabase,
      auth.context.app.activeOrgId,
      branch.branchId,
      {
        supplier_id: parsed.data.supplier_id!,
        expected_delivery_date: parsed.data.expected_delivery_date,
        delivery_location_id: parsed.data.delivery_location_id,
        currency: parsed.data.currency,
        notes: parsed.data.notes,
        lines: (parsed.data.lines ?? []).map((line) => ({
          variant_id: line.variant_id!,
          unit_id: line.unit_id!,
          quantity: line.quantity!,
          unit_cost: line.unit_cost,
        })),
        actor_user_id: userId,
      }
    );
  } catch (error) {
    return mapUnexpected(error);
  }
}

export async function receiveInventoryPurchaseOrderAction(rawInput: unknown) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;
    if (!hasPermission(auth, WAREHOUSE_PROCUREMENT_MANAGE)) {
      return { success: false, error: "Unauthorized" };
    }
    const parsed = receivePurchaseOrderSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false, error: parsed.error.errors[0].message };
    const supabase = await createClient("products.receive-purchase-order");
    return InventoryEnterpriseService.receivePurchaseOrder(supabase, {
      purchase_order_id: parsed.data.purchase_order_id!,
      lines: (parsed.data.lines ?? []).map((line) => ({
        purchase_order_line_id: line.purchase_order_line_id!,
        quantity: line.quantity!,
        destination_location_id: line.destination_location_id,
      })),
      actor_user_id: userIdFrom(auth),
    });
  } catch (error) {
    return mapUnexpected(error);
  }
}

export async function previewInventorySkuAction(rawInput: unknown) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;
    if (!hasPermission(auth, WAREHOUSE_PRODUCTS_READ))
      return { success: false, error: "Unauthorized" };
    const parsed = previewInventorySkuSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false, error: parsed.error.errors[0].message };
    const supabase = await createClient("products.preview-sku");
    return InventoryEnterpriseService.previewSku(supabase, auth.context.app.activeOrgId, {
      product_name: parsed.data.product_name!,
      product_type: parsed.data.product_type!,
    });
  } catch (error) {
    return mapUnexpected(error);
  }
}

export async function createInventoryUnitConversionAction(rawInput: unknown) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;
    if (!hasPermission(auth, WAREHOUSE_PRODUCTS_MANAGE))
      return { success: false, error: "Unauthorized" };
    const parsed = createUnitConversionSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false, error: parsed.error.errors[0].message };
    const userId = userIdFrom(auth);
    const supabase = await createClient("products.create-unit-conversion");
    const result = await InventoryEnterpriseService.createUnitConversion(
      supabase,
      auth.context.app.activeOrgId,
      {
        from_unit_id: parsed.data.from_unit_id!,
        to_unit_id: parsed.data.to_unit_id!,
        factor: parsed.data.factor!,
        actor_user_id: userId,
      }
    );
    if (result.success) {
      await emitInventoryEvent(auth, userId, {
        actionKey: "warehouse.inventory.settings.unit_conversion.created",
        entityType: "inventory_unit_conversion",
        entityId: result.data.id,
        metadata: {
          unit_conversion_id: result.data.id,
          from_unit_id: parsed.data.from_unit_id!,
          to_unit_id: parsed.data.to_unit_id!,
          factor: parsed.data.factor!,
        },
      });
    }
    return result;
  } catch (error) {
    return mapUnexpected(error);
  }
}

export async function archiveInventoryUnitConversionAction(rawInput: unknown) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;
    if (!hasPermission(auth, WAREHOUSE_PRODUCTS_MANAGE))
      return { success: false, error: "Unauthorized" };

    const parsed = archiveInventoryUnitConversionSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false, error: parsed.error.errors[0].message };

    const userId = userIdFrom(auth);
    if (!userId) return { success: false, error: "User identity unavailable" };

    const supabase = await createClient("products.archive-unit-conversion");
    const result = await InventoryProductsService.archiveUnitConversion(
      supabase,
      auth.context.app.activeOrgId,
      parsed.data.id,
      userId
    );
    if (result.success) {
      await emitInventoryEvent(auth, userId, {
        actionKey: "warehouse.inventory.settings.unit_conversion.archived",
        entityType: "inventory_unit_conversion",
        entityId: parsed.data.id,
        metadata: { unit_conversion_id: parsed.data.id },
      });
    }
    return result;
  } catch (error) {
    return mapUnexpected(error);
  }
}

export async function createInventoryProductUnitConversionAction(rawInput: unknown) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;
    if (!hasPermission(auth, WAREHOUSE_PRODUCTS_MANAGE))
      return { success: false, error: "Unauthorized" };
    const parsed = createProductUnitConversionSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false, error: parsed.error.errors[0].message };
    const supabase = await createClient("products.create-product-unit-conversion");
    return InventoryEnterpriseService.createProductUnitConversion(
      supabase,
      auth.context.app.activeOrgId,
      {
        product_id: parsed.data.product_id!,
        from_unit_id: parsed.data.from_unit_id!,
        to_unit_id: parsed.data.to_unit_id!,
        factor: parsed.data.factor!,
        rounding_mode: parsed.data.rounding_mode!,
        actor_user_id: userIdFrom(auth),
      }
    );
  } catch (error) {
    return mapUnexpected(error);
  }
}

export async function createInventoryCustomFieldAction(rawInput: unknown) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;
    if (!hasPermission(auth, WAREHOUSE_PRODUCTS_MANAGE))
      return { success: false, error: "Unauthorized" };
    const parsed = createCustomFieldSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false, error: parsed.error.errors[0].message };
    const userId = userIdFrom(auth);
    const supabase = await createClient("products.create-custom-field");
    const result = await InventoryEnterpriseService.createCustomField(
      supabase,
      auth.context.app.activeOrgId,
      {
        entity_type: parsed.data.entity_type!,
        name: parsed.data.name!,
        field_key: parsed.data.field_key!,
        field_type: parsed.data.field_type!,
        is_required: parsed.data.is_required,
        is_filterable: parsed.data.is_filterable,
        options: parsed.data.options,
        display_order: parsed.data.display_order,
        actor_user_id: userId,
      }
    );
    if (result.success) {
      await emitInventoryEvent(auth, userId, {
        actionKey: "warehouse.inventory.settings.custom_field.created",
        entityType: "inventory_custom_field",
        entityId: result.data.id,
        metadata: {
          custom_field_id: result.data.id,
          entity_type: parsed.data.entity_type!,
          field_key: parsed.data.field_key!,
          field_type: parsed.data.field_type!,
          name: parsed.data.name!,
        },
      });
    }
    return result;
  } catch (error) {
    return mapUnexpected(error);
  }
}

export async function archiveInventoryCustomFieldAction(rawInput: unknown) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;
    if (!hasPermission(auth, WAREHOUSE_PRODUCTS_MANAGE))
      return { success: false, error: "Unauthorized" };
    const parsed = archiveCustomFieldSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false, error: parsed.error.errors[0].message };
    const userId = userIdFrom(auth);
    const supabase = await createClient("products.archive-custom-field");
    const result = await InventoryEnterpriseService.archiveCustomField(
      supabase,
      auth.context.app.activeOrgId,
      parsed.data.id!,
      userId
    );
    if (result.success) {
      await emitInventoryEvent(auth, userId, {
        actionKey: "warehouse.inventory.settings.custom_field.archived",
        entityType: "inventory_custom_field",
        entityId: parsed.data.id!,
        metadata: { custom_field_id: parsed.data.id! },
      });
    }
    return result;
  } catch (error) {
    return mapUnexpected(error);
  }
}

export async function updateInventoryCustomFieldAction(rawInput: unknown) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;
    if (!hasPermission(auth, WAREHOUSE_PRODUCTS_MANAGE))
      return { success: false, error: "Unauthorized" };
    const parsed = updateCustomFieldSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false, error: parsed.error.errors[0].message };
    const userId = userIdFrom(auth);
    const supabase = await createClient("products.update-custom-field");
    const result = await InventoryEnterpriseService.updateCustomField(
      supabase,
      auth.context.app.activeOrgId,
      {
        id: parsed.data.id!,
        name: parsed.data.name,
        is_required: parsed.data.is_required,
        is_filterable: parsed.data.is_filterable,
        options: parsed.data.options,
        display_order: parsed.data.display_order,
      }
    );
    if (result.success) {
      await emitInventoryEvent(auth, userId, {
        actionKey: "warehouse.inventory.settings.custom_field.updated",
        entityType: "inventory_custom_field",
        entityId: parsed.data.id!,
        metadata: {
          custom_field_id: parsed.data.id!,
          updated_fields: Object.keys(parsed.data).filter((key) => key !== "id"),
        },
      });
    }
    return result;
  } catch (error) {
    return mapUnexpected(error);
  }
}

export async function setInventoryCustomFieldValueAction(rawInput: unknown) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;
    if (!hasPermission(auth, WAREHOUSE_PRODUCTS_MANAGE))
      return { success: false, error: "Unauthorized" };
    const parsed = setCustomFieldValueSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false, error: parsed.error.errors[0].message };
    const supabase = await createClient("products.set-custom-field-value");
    return InventoryEnterpriseService.setCustomFieldValue(supabase, auth.context.app.activeOrgId, {
      field_id: parsed.data.field_id!,
      product_id: parsed.data.product_id,
      variant_id: parsed.data.variant_id,
      lot_id: parsed.data.lot_id,
      serial_id: parsed.data.serial_id,
      value_text: parsed.data.value_text,
      value_number: parsed.data.value_number,
      value_date: parsed.data.value_date,
      value_boolean: parsed.data.value_boolean,
      value_json: parsed.data.value_json,
      actor_user_id: userIdFrom(auth),
    });
  } catch (error) {
    return mapUnexpected(error);
  }
}

export async function createInventoryCollectionAction(rawInput: unknown) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;
    if (!hasPermission(auth, WAREHOUSE_PRODUCTS_MANAGE))
      return { success: false, error: "Unauthorized" };
    const parsed = createCollectionSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false, error: parsed.error.errors[0].message };
    const supabase = await createClient("products.create-collection");
    return InventoryEnterpriseService.createCollection(supabase, auth.context.app.activeOrgId, {
      name: parsed.data.name!,
      description: parsed.data.description,
      collection_type: parsed.data.collection_type,
      filter_json: parsed.data.filter_json,
      actor_user_id: userIdFrom(auth),
    });
  } catch (error) {
    return mapUnexpected(error);
  }
}

export async function addInventoryCollectionItemAction(rawInput: unknown) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;
    if (!hasPermission(auth, WAREHOUSE_PRODUCTS_MANAGE))
      return { success: false, error: "Unauthorized" };
    const parsed = addCollectionItemSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false, error: parsed.error.errors[0].message };
    const supabase = await createClient("products.add-collection-item");
    return InventoryEnterpriseService.addCollectionItem(supabase, auth.context.app.activeOrgId, {
      collection_id: parsed.data.collection_id!,
      product_id: parsed.data.product_id!,
      actor_user_id: userIdFrom(auth),
    });
  } catch (error) {
    return mapUnexpected(error);
  }
}

export async function createInventoryImportJobAction(rawInput: unknown) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;
    if (!hasPermission(auth, WAREHOUSE_IMPORTS_MANAGE))
      return { success: false, error: "Unauthorized" };
    const parsed = createInventoryImportJobSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false, error: parsed.error.errors[0].message };
    const supabase = await createClient("products.create-import-job");
    return InventoryEnterpriseService.createImportJob(
      supabase,
      auth.context.app.activeOrgId,
      auth.context.app.activeBranchId ?? null,
      {
        import_type: parsed.data.import_type!,
        file_name: parsed.data.file_name,
        storage_path: parsed.data.storage_path,
        mapping: parsed.data.mapping,
        actor_user_id: userIdFrom(auth),
      }
    );
  } catch (error) {
    return mapUnexpected(error);
  }
}

export async function listMovementImportSourcesAction(rawInput?: unknown) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;
    if (
      !hasPermission(auth, WAREHOUSE_IMPORTS_MANAGE) ||
      !hasPermission(auth, WAREHOUSE_INVENTORY_OPERATE)
    ) {
      return { success: false, error: "Unauthorized" };
    }
    const branch = requireActiveBranch(auth);
    if (!branch.success) return branch;
    const parsed = listMovementImportSourcesSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false, error: parsed.error.errors[0].message };

    const supabase = await createClient("products.list-movement-import-sources");
    return InventoryMovementImportsService.listSources(
      supabase,
      auth.context.app.activeOrgId,
      branch.branchId,
      parsed.data.movement_type_code
    );
  } catch (error) {
    return mapUnexpected(error);
  }
}

export async function previewMovementImportFromSourceAction(rawInput: unknown) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;
    if (
      !hasPermission(auth, WAREHOUSE_IMPORTS_MANAGE) ||
      !hasPermission(auth, WAREHOUSE_INVENTORY_OPERATE)
    ) {
      return { success: false, error: "Unauthorized" };
    }
    const branch = requireActiveBranch(auth);
    if (!branch.success) return branch;

    const parsed = previewMovementImportFromSourceSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false, error: parsed.error.errors[0].message };

    const supabase = await createClient("products.preview-movement-import-from-source");
    return InventoryMovementImportsService.previewFromSource(
      supabase,
      auth.context.app.activeOrgId,
      branch.branchId,
      {
        source_type: parsed.data.source_type,
        source_input: parsed.data.source_input,
        movement_type_code: parsed.data.movement_type_code,
      }
    );
  } catch (error) {
    return mapUnexpected(error);
  }
}

export async function createMovementImportUnitsAction(rawInput: unknown) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;
    if (
      !hasPermission(auth, WAREHOUSE_IMPORTS_MANAGE) ||
      !hasPermission(auth, WAREHOUSE_PRODUCTS_MANAGE)
    ) {
      return { success: false, error: "Unauthorized" };
    }
    const branch = requireActiveBranch(auth);
    if (!branch.success) return branch;

    const parsed = createMovementImportUnitsSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false, error: parsed.error.errors[0].message };
    const userId = userIdFrom(auth);
    if (!userId) return { success: false, error: "User identity unavailable" };

    const supabase = await createClient("products.create-movement-import-units");
    const created: Array<{
      key: string;
      unit: {
        id: string;
        code: string;
        name: string;
      };
    }> = [];

    for (const unit of parsed.data.units) {
      const result = await InventoryProductsService.createUnit(
        supabase,
        auth.context.app.activeOrgId,
        {
          code: unit.code,
          name: unit.name,
          unit_kind: "count",
          precision: 0,
        },
        userId
      );
      if (!result.success) {
        return {
          success: false,
          error: "error" in result ? result.error : "Could not create import unit",
        };
      }
      created.push({ key: unit.key, unit: result.data });
    }

    if (created.length > 0) {
      recordActivity({
        actionKey: "warehouse.inventory.movement_import.items_created",
        actorUserId: userId,
        organizationId: auth.context.app.activeOrgId,
        entityType: "organization",
        entityId: auth.context.app.activeOrgId,
        metadata: { kind: "units", count: created.length },
      });
    }
    return { success: true, data: { created } };
  } catch (error) {
    return mapUnexpected(error);
  }
}

export async function createMovementImportProductsAction(rawInput: unknown) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;
    if (
      !hasPermission(auth, WAREHOUSE_IMPORTS_MANAGE) ||
      !hasPermission(auth, WAREHOUSE_PRODUCTS_MANAGE)
    ) {
      return { success: false, error: "Unauthorized" };
    }
    const branch = requireActiveBranch(auth);
    if (!branch.success) return branch;

    const parsed = createMovementImportProductsSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false, error: parsed.error.errors[0].message };
    const userId = userIdFrom(auth);
    if (!userId) return { success: false, error: "User identity unavailable" };

    const supabase = await createClient("products.create-movement-import-products");
    const created: Array<{
      key: string;
      variant: {
        id: string;
        sku: string;
        label: string;
        product_name: string;
        unit_id: string;
        unit_code: string;
      };
    }> = [];

    // One call creates the whole batch in one transaction; a SKU that exists
    // already comes back as that variant. The loop below stays for databases
    // without inventory_create_import_products.
    const batch = await InventoryProductsService.createImportProducts(
      supabase,
      auth.context.app.activeOrgId,
      parsed.data.products.map(({ key, sku, name, unit_id }) => ({ key, sku, name, unit_id })),
      userId
    );
    if (!batch.success) {
      return { success: false as const, error: (batch as { error: string }).error };
    }
    if (batch.data) {
      const requested = new Map(parsed.data.products.map((product) => [product.key, product]));
      // An existing part may keep another base unit than the import asked for.
      const otherUnitIds = [
        ...new Set(
          batch.data
            .filter((row) => row.unit_id !== requested.get(row.key)?.unit_id)
            .map((row) => row.unit_id)
        ),
      ];
      const unitCodes = new Map<string, string>();
      if (otherUnitIds.length > 0) {
        const { data: units } = await supabase
          .from("inventory_units")
          .select("id, code")
          .eq("organization_id", auth.context.app.activeOrgId)
          .in("id", otherUnitIds);
        for (const unit of (units ?? []) as Array<{ id: string; code: string }>) {
          unitCodes.set(unit.id, unit.code);
        }
      }
      await linkImportSuppliers(
        supabase,
        auth.context.app.activeOrgId,
        userId,
        batch.data.flatMap((row) => {
          const partyId = requested.get(row.key)?.supplier_party_id;
          return !row.existing && partyId
            ? [{ product_id: row.product_id, party_id: partyId }]
            : [];
        })
      );
      for (const row of batch.data) {
        const product = requested.get(row.key);
        if (!product) continue;
        created.push({
          key: row.key,
          variant: {
            id: row.variant_id,
            sku: row.sku,
            label: `${row.sku} - ${row.product_name}`,
            product_name: row.product_name,
            unit_id: row.unit_id,
            unit_code:
              row.unit_id === product.unit_id
                ? product.unit_code
                : (unitCodes.get(row.unit_id) ?? product.unit_code),
          },
        });
      }
      return { success: true, data: { created } };
    }

    for (const product of parsed.data.products) {
      const result = await InventoryProductsService.createEnhancedProduct(
        supabase,
        auth.context.app.activeOrgId,
        {
          name: product.name,
          product_type: "stocked",
          base_unit_id: product.unit_id,
          sku: product.sku,
          returnable: true,
          track_inventory: false,
          variants: [{ sku: product.sku, name: product.name }],
          attributes: [],
          tags: [],
          custom_fields: [],
          unit_conversions: [],
        },
        userId
      );
      if (!result.success) {
        return {
          success: false,
          error: "error" in result ? result.error : "Could not create import product",
        };
      }
      const variantId = result.data.variant_ids[0];
      if (!variantId) {
        return {
          success: false,
          error: `Created product ${product.sku} did not return a variant`,
        };
      }
      created.push({
        key: product.key,
        variant: {
          id: variantId,
          sku: result.data.sku ?? product.sku,
          label: `${product.sku} - ${product.name}`,
          product_name: product.name,
          unit_id: product.unit_id,
          unit_code: product.unit_code,
        },
      });
    }

    if (created.length > 0) {
      recordActivity({
        actionKey: "warehouse.inventory.movement_import.items_created",
        actorUserId: userId,
        organizationId: auth.context.app.activeOrgId,
        entityType: "organization",
        entityId: auth.context.app.activeOrgId,
        metadata: { kind: "products", count: created.length },
      });
    }
    return { success: true, data: { created } };
  } catch (error) {
    return mapUnexpected(error);
  }
}

export async function createInventoryExportJobAction(rawInput: unknown) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;
    if (
      !hasPermission(auth, WAREHOUSE_REPORTS_READ) &&
      !hasPermission(auth, WAREHOUSE_IMPORTS_MANAGE)
    ) {
      return { success: false, error: "Unauthorized" };
    }
    const parsed = createInventoryExportJobSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false, error: parsed.error.errors[0].message };
    const supabase = await createClient("products.create-export-job");
    return InventoryEnterpriseService.createExportJob(
      supabase,
      auth.context.app.activeOrgId,
      auth.context.app.activeBranchId ?? null,
      {
        export_type: parsed.data.export_type!,
        filters: parsed.data.filters,
        actor_user_id: userIdFrom(auth),
      }
    );
  } catch (error) {
    return mapUnexpected(error);
  }
}

export async function createInventoryValuationSnapshotAction(rawInput: unknown) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;
    if (!hasPermission(auth, WAREHOUSE_REPORTS_READ))
      return { success: false, error: "Unauthorized" };
    const parsed = createValuationSnapshotSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false, error: parsed.error.errors[0].message };
    const supabase = await createClient("products.create-valuation-snapshot");
    return InventoryEnterpriseService.createValuationSnapshot(
      supabase,
      auth.context.app.activeOrgId,
      auth.context.app.activeBranchId ?? null,
      parsed.data.snapshot_date
    );
  } catch (error) {
    return mapUnexpected(error);
  }
}

export async function listInventoryBranchTransfersAction() {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;
    if (!hasPermission(auth, WAREHOUSE_INVENTORY_READ))
      return { success: false, error: "Unauthorized" };
    const branch = requireActiveBranch(auth);
    if (!branch.success) return branch;
    const supabase = await createClient("products.list-branch-transfers");
    return InventoryEnterpriseService.listBranchTransfers(
      supabase,
      auth.context.app.activeOrgId,
      branch.branchId
    );
  } catch (error) {
    return mapUnexpected(error);
  }
}

export async function createInventoryBranchTransferAction(rawInput: unknown) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;
    if (!hasPermission(auth, WAREHOUSE_INVENTORY_OPERATE))
      return { success: false, error: "Unauthorized" };
    const branch = requireActiveBranch(auth);
    if (!branch.success) return branch;
    const parsed = createBranchTransferSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false, error: parsed.error.errors[0].message };
    const userId = userIdFrom(auth);
    const supabase = await createClient("products.create-branch-transfer");
    const result = await InventoryEnterpriseService.createBranchTransfer(
      supabase,
      auth.context.app.activeOrgId,
      branch.branchId,
      {
        destination_branch_id: parsed.data.destination_branch_id!,
        lines: (parsed.data.lines ?? []).map((line) => ({
          variant_id: line.variant_id!,
          source_location_id: line.source_location_id!,
          lot_id: line.lot_id,
          serial_id: line.serial_id,
          unit_id: line.unit_id!,
          quantity: line.quantity!,
        })),
        notes: parsed.data.notes,
        actor_user_id: userId,
      }
    );
    // The activity entry is written by the database (20261214110000).
    return result;
  } catch (error) {
    return mapUnexpected(error);
  }
}

export async function acceptInventoryBranchTransferAction(rawInput: unknown) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;
    if (!hasPermission(auth, WAREHOUSE_INVENTORY_OPERATE))
      return { success: false, error: "Unauthorized" };
    const parsed = acceptBranchTransferSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false, error: parsed.error.errors[0].message };
    const userId = userIdFrom(auth);
    const supabase = await createClient("products.accept-branch-transfer");
    const result = await InventoryEnterpriseService.acceptBranchTransfer(
      supabase,
      parsed.data.id!,
      parsed.data.destination_location_id!,
      userId,
      (parsed.data.line_acceptances ?? null) as Array<{
        transfer_line_id: string;
        accepted_quantity: number;
      }> | null
    );
    return result;
  } catch (error) {
    return mapUnexpected(error);
  }
}

export async function sendInventoryBranchTransferAction(rawInput: unknown) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;
    if (!hasPermission(auth, WAREHOUSE_INVENTORY_OPERATE))
      return { success: false, error: "Unauthorized" };
    const parsed = sendBranchTransferSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false, error: parsed.error.errors[0].message };
    const userId = userIdFrom(auth);
    const supabase = await createClient("products.send-branch-transfer");
    const result = await InventoryEnterpriseService.sendBranchTransfer(
      supabase,
      parsed.data.id!,
      userId
    );
    return result;
  } catch (error) {
    return mapUnexpected(error);
  }
}

export async function cancelInventoryBranchTransferAction(rawInput: unknown) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;
    if (!hasPermission(auth, WAREHOUSE_INVENTORY_OPERATE))
      return { success: false, error: "Unauthorized" };
    const parsed = cancelBranchTransferSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false, error: parsed.error.errors[0].message };
    const userId = userIdFrom(auth);
    const supabase = await createClient("products.cancel-branch-transfer");
    const result = await InventoryEnterpriseService.cancelBranchTransfer(
      supabase,
      parsed.data.id!,
      userId,
      parsed.data.reason ?? null
    );
    return result;
  } catch (error) {
    return mapUnexpected(error);
  }
}

export async function declineInventoryBranchTransferAction(rawInput: unknown) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;
    if (!hasPermission(auth, WAREHOUSE_INVENTORY_OPERATE))
      return { success: false, error: "Unauthorized" };
    const parsed = declineBranchTransferSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false, error: parsed.error.errors[0].message };
    const userId = userIdFrom(auth);
    const supabase = await createClient("products.decline-branch-transfer");
    const result = await InventoryEnterpriseService.declineBranchTransfer(
      supabase,
      parsed.data.id!,
      parsed.data.decline_reason ?? null,
      userId
    );
    return result;
  } catch (error) {
    return mapUnexpected(error);
  }
}

// createInventoryCountSessionAction / updateInventoryCountLineAction /
// approveInventoryCountSessionAction moved to ./count-sessions.ts as part of
// the Stock Audit feature — see apps/web/docs/stock-audit-implementation-plan.md §3.

function groupSettingsInput(settings: {
  default_product_type?: "stocked" | "consumable" | "service" | null;
  default_unit_id?: string | null;
  require_supplier?: boolean | null;
}) {
  return {
    default_product_type: settings?.default_product_type ?? undefined,
    default_unit_id: settings?.default_unit_id ?? undefined,
    require_supplier: settings?.require_supplier ?? undefined,
  };
}

function groupFieldsInput(fields: Array<{ field_id?: string; is_required?: boolean }> | undefined) {
  return (fields ?? []).map((field) => ({
    field_id: field.field_id,
    is_required: field.is_required ?? false,
  }));
}

/** Creates a product group, or a subgroup when parent_id is set. */
export async function createProductGroupAction(rawInput: unknown) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;
    if (!hasPermission(auth, WAREHOUSE_PRODUCTS_MANAGE)) {
      return { success: false as const, error: "Unauthorized" };
    }
    const parsed = createProductGroupSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false as const, error: parsed.error.errors[0].message };

    const userId = userIdFrom(auth);
    const supabase = await createClient("products.create-product-group");
    const settings = groupSettingsInput(parsed.data.settings);
    const fields = groupFieldsInput(parsed.data.fields);
    const result = await InventoryProductGroupsService.create(
      supabase,
      auth.context.app.activeOrgId,
      {
        parent_id: parsed.data.parent_id ?? null,
        name: parsed.data.name,
        description: parsed.data.description ?? null,
        color: parsed.data.color ?? null,
        settings,
        fields,
      },
      userId
    );
    if (result.success) {
      await emitInventoryEvent(auth, userId, {
        actionKey: "warehouse.inventory.product_group.created",
        entityType: "inventory_product_group",
        entityId: result.data.id,
        metadata: {
          group_id: result.data.id,
          parent_id: parsed.data.parent_id ?? null,
          name: parsed.data.name,
          require_supplier: settings.require_supplier,
          field_count: fields.length,
        },
      });
    }
    return result;
  } catch (error) {
    return mapUnexpected(error);
  }
}

export async function updateProductGroupAction(rawInput: unknown) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;
    if (!hasPermission(auth, WAREHOUSE_PRODUCTS_MANAGE)) {
      return { success: false as const, error: "Unauthorized" };
    }
    const parsed = updateProductGroupSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false as const, error: parsed.error.errors[0].message };

    const userId = userIdFrom(auth);
    const supabase = await createClient("products.update-product-group");
    const settings = groupSettingsInput(parsed.data.settings);
    const fields = groupFieldsInput(parsed.data.fields);
    const result = await InventoryProductGroupsService.update(
      supabase,
      auth.context.app.activeOrgId,
      parsed.data.id,
      {
        name: parsed.data.name,
        description: parsed.data.description ?? null,
        color: parsed.data.color ?? null,
        settings,
        fields,
      },
      userId
    );
    if (result.success) {
      await emitInventoryEvent(auth, userId, {
        actionKey: "warehouse.inventory.product_group.updated",
        entityType: "inventory_product_group",
        entityId: parsed.data.id,
        metadata: {
          group_id: parsed.data.id,
          name: parsed.data.name,
          require_supplier: settings.require_supplier,
          field_count: fields.length,
        },
      });
    }
    return result;
  } catch (error) {
    return mapUnexpected(error);
  }
}

/** Removes a group (kept in history); its products stay without a group. */
export async function archiveProductGroupAction(rawInput: unknown) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;
    if (!hasPermission(auth, WAREHOUSE_PRODUCTS_MANAGE)) {
      return { success: false as const, error: "Unauthorized" };
    }
    const parsed = archiveProductGroupSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false as const, error: parsed.error.errors[0].message };

    const userId = userIdFrom(auth);
    const supabase = await createClient("products.archive-product-group");
    const result = await InventoryProductGroupsService.archive(
      supabase,
      auth.context.app.activeOrgId,
      parsed.data.id,
      userId
    );
    if (result.success) {
      await emitInventoryEvent(auth, userId, {
        actionKey: "warehouse.inventory.product_group.archived",
        entityType: "inventory_product_group",
        entityId: parsed.data.id,
        metadata: { group_id: parsed.data.id },
      });
    }
    return result;
  } catch (error) {
    return mapUnexpected(error);
  }
}

/** Moves a product to a group, or takes it out of its group (group_id null). */
export async function setProductGroupAction(rawInput: unknown) {
  try {
    const auth = await requireWarehouseContext();
    if (!auth.success) return auth;
    if (!hasPermission(auth, WAREHOUSE_PRODUCTS_MANAGE)) {
      return { success: false as const, error: "Unauthorized" };
    }
    const parsed = setProductGroupSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false as const, error: parsed.error.errors[0].message };

    const userId = userIdFrom(auth);
    const supabase = await createClient("products.set-product-group");
    const result = await InventoryProductGroupsService.setProductGroup(
      supabase,
      auth.context.app.activeOrgId,
      parsed.data.product_id,
      parsed.data.group_id,
      userId
    );
    if (result.success) {
      await emitInventoryEvent(auth, userId, {
        actionKey: "warehouse.inventory.product.group_changed",
        entityType: "inventory_product",
        entityId: parsed.data.product_id,
        metadata: {
          product_id: parsed.data.product_id,
          group_id: parsed.data.group_id,
          previous_group_id: result.data.previous_group_id,
        },
      });
    }
    return result;
  } catch (error) {
    return mapUnexpected(error);
  }
}
