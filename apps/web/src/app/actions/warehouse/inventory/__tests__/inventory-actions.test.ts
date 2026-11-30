/**
 * @vitest-environment node
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/utils/supabase/server", () => ({
  createClient: vi.fn().mockResolvedValue({ client: "supabase" }),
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

vi.mock("@/server/services/inventory-products.service", () => ({
  InventoryProductsService: {
    createProduct: vi.fn(),
    createEnhancedProduct: vi.fn(),
    createImportProducts: vi.fn(),
    updateProduct: vi.fn(),
    archiveProduct: vi.fn(),
    createUnit: vi.fn(),
    listProducts: vi.fn(),
    getProductDetail: vi.fn(),
    listUnits: vi.fn(),
    verifyImageTarget: vi.fn(),
    addImageRecord: vi.fn(),
    assignExistingImageToVariant: vi.fn(),
    addVariantCode: vi.fn(),
    removeVariantCode: vi.fn(),
  },
}));

vi.mock("@/server/services/inventory-product-groups.service", () => ({
  InventoryProductGroupsService: {
    list: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    archive: vi.fn(),
    setProductGroup: vi.fn(),
  },
}));

vi.mock("@/server/services/warehouse-item-suppliers.service", () => ({
  WarehouseItemSuppliersService: { create: vi.fn() },
}));

vi.mock("@/server/services/inventory-enterprise.service", () => ({
  InventoryEnterpriseService: { setCustomFieldValue: vi.fn() },
}));

vi.mock("@/server/services/inventory-balances.service", () => ({
  InventoryBalancesService: {
    listBalances: vi.fn(),
    getBalanceDetail: vi.fn(),
  },
}));

vi.mock("@/server/services/inventory-movements.service", () => ({
  InventoryMovementsService: {
    createDraft: vi.fn(),
    finalizePosting: vi.fn(),
    cancelMovement: vi.fn(),
    listMovements: vi.fn(),
    getMovementDetail: vi.fn(),
  },
}));

import {
  addInventoryVariantCodeAction,
  archiveProductGroupAction,
  createProductGroupAction,
  setProductGroupAction,
  assignInventoryVariantGalleryImageAction,
  adjustStockAction,
  createEnhancedInventoryProductAction,
  createInventoryProductAction,
  createInventoryUnitAction,
  createMovementImportProductsAction,
  issueStockAction,
  receiveStockAction,
  removeInventoryVariantCodeAction,
  saveInventoryProductAction,
  reverseMovementAction,
  transferStockAction,
  uploadInventoryItemImageAction,
} from "../index";
import { createClient } from "@/utils/supabase/server";
import { loadDashboardContextV2 } from "@/server/loaders/v2/load-dashboard-context.v2";
import { eventService } from "@/server/services/event.service";
import { InventoryMovementsService } from "@/server/services/inventory-movements.service";
import { InventoryProductsService } from "@/server/services/inventory-products.service";
import { InventoryEnterpriseService } from "@/server/services/inventory-enterprise.service";
import { InventoryProductGroupsService } from "@/server/services/inventory-product-groups.service";
import { WarehouseItemSuppliersService } from "@/server/services/warehouse-item-suppliers.service";
import type {
  InventoryProductGroupField,
  InventoryProductGroupRow,
  InventoryProductGroupSettings,
} from "@/lib/warehouse/inventory-types";
import {
  MODULE_WAREHOUSE_ACCESS,
  WAREHOUSE_IMPORTS_MANAGE,
  WAREHOUSE_INVENTORY_ADJUST,
  WAREHOUSE_INVENTORY_OPERATE,
  WAREHOUSE_PRODUCTS_MANAGE,
  WAREHOUSE_READ,
  CRM_PARTIES_READ,
} from "@/lib/constants/permissions";

const ORG_ID = "11111111-1111-4111-8111-111111111111";
const BRANCH_ID = "22222222-2222-4222-8222-222222222222";
const USER_ID = "33333333-3333-4333-8333-333333333333";
const VARIANT_ID = "44444444-4444-4444-8444-444444444444";
const UNIT_ID = "55555555-5555-4555-8555-555555555555";
const SOURCE_LOCATION_ID = "66666666-6666-4666-8666-666666666666";
const DESTINATION_LOCATION_ID = "77777777-7777-4777-8777-777777777777";
const MOVEMENT_ID = "88888888-8888-4888-8888-888888888888";
const PRODUCT_ID = "99999999-9999-4999-8999-999999999999";
const IMAGE_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

const BASE_PERMS = [MODULE_WAREHOUSE_ACCESS, WAREHOUSE_READ];

function makeContext(allow: string[] = [], branchId: string | null = BRANCH_ID) {
  return {
    app: { activeOrgId: ORG_ID, activeBranchId: branchId },
    user: {
      user: { id: USER_ID },
      permissionSnapshot: { allow: [...BASE_PERMS, ...allow], deny: [] },
    },
  };
}

function mockDraftAndPost() {
  vi.mocked(InventoryMovementsService.createDraft).mockResolvedValue({
    success: true,
    data: { movement_id: MOVEMENT_ID, draft_number: "DRF-000001", status: "draft" },
  });
  vi.mocked(InventoryMovementsService.finalizePosting).mockResolvedValue({
    success: true,
    data: { movement_id: MOVEMENT_ID, document_number: "INV-000001", status: "posted" },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(loadDashboardContextV2).mockResolvedValue(makeContext() as never);
  mockDraftAndPost();
});

describe("inventory operation actions", () => {
  it("receiveStockAction creates and posts a receipt movement without product_id on lines", async () => {
    vi.mocked(loadDashboardContextV2).mockResolvedValue(
      makeContext([WAREHOUSE_INVENTORY_OPERATE]) as never
    );

    // The supplier is checked in the CRM before anything is posted.
    const supplierId = "66666666-6666-4666-8666-666666666666";
    const chain: Record<string, unknown> = {};
    for (const m of ["select", "eq", "is"]) chain[m] = () => chain;
    chain.maybeSingle = async () => ({ data: { id: supplierId }, error: null });
    vi.mocked(createClient).mockResolvedValueOnce({
      client: "supabase",
      from: () => chain,
    } as never);

    const result = await receiveStockAction({
      variant_id: VARIANT_ID,
      destination_location_id: DESTINATION_LOCATION_ID,
      unit_id: UNIT_ID,
      quantity: 5,
      sender_name: "VGP Poland",
      sender_details: { name: "VGP Poland", crmPartyId: supplierId },
    });

    expect(result.success).toBe(true);
    expect(InventoryMovementsService.createDraft).toHaveBeenCalledWith(
      expect.anything(),
      ORG_ID,
      BRANCH_ID,
      expect.objectContaining({
        movement_type_code: "101",
        lines: [
          {
            variant_id: VARIANT_ID,
            destination_location_id: DESTINATION_LOCATION_ID,
            unit_id: UNIT_ID,
            quantity: 5,
          },
        ],
      }),
      USER_ID
    );
    const input = vi.mocked(InventoryMovementsService.createDraft).mock.calls[0][3];
    expect(input.lines[0]).not.toHaveProperty("product_id");
    expect(InventoryMovementsService.finalizePosting).toHaveBeenCalledWith(
      expect.anything(),
      MOVEMENT_ID,
      USER_ID
    );
  });

  it("issueStockAction requires inventory operate permission and does not call services when denied", async () => {
    vi.mocked(loadDashboardContextV2).mockResolvedValue(makeContext([]) as never);

    const result = await issueStockAction({
      variant_id: VARIANT_ID,
      source_location_id: SOURCE_LOCATION_ID,
      unit_id: UNIT_ID,
      quantity: 1,
    });

    expect(result.success).toBe(false);
    expect(InventoryMovementsService.createDraft).not.toHaveBeenCalled();
    expect(InventoryMovementsService.finalizePosting).not.toHaveBeenCalled();
  });

  it("transferStockAction scopes movements to the active branch from context", async () => {
    vi.mocked(loadDashboardContextV2).mockResolvedValue(
      makeContext([WAREHOUSE_INVENTORY_OPERATE]) as never
    );

    await transferStockAction({
      variant_id: VARIANT_ID,
      source_location_id: SOURCE_LOCATION_ID,
      destination_location_id: DESTINATION_LOCATION_ID,
      unit_id: UNIT_ID,
      quantity: 2,
    });

    expect(InventoryMovementsService.createDraft).toHaveBeenCalledWith(
      expect.anything(),
      ORG_ID,
      BRANCH_ID,
      expect.objectContaining({
        movement_type_code: "801",
        lines: [
          {
            variant_id: VARIANT_ID,
            source_location_id: SOURCE_LOCATION_ID,
            destination_location_id: DESTINATION_LOCATION_ID,
            unit_id: UNIT_ID,
            quantity: 2,
          },
        ],
      }),
      USER_ID
    );
  });

  it("adjustStockAction returns not-available stub", async () => {
    vi.mocked(loadDashboardContextV2).mockResolvedValue(
      makeContext([WAREHOUSE_INVENTORY_ADJUST]) as never
    );

    const result = await adjustStockAction({
      variant_id: VARIANT_ID,
      location_id: SOURCE_LOCATION_ID,
      unit_id: UNIT_ID,
      adjustment_direction: "decrease",
      quantity: 3,
    });

    expect(result.success).toBe(false);
    expect(InventoryMovementsService.createDraft).not.toHaveBeenCalled();
  });

  it("receiveStockAction refuses a receipt without a counterparty from the CRM", async () => {
    vi.mocked(loadDashboardContextV2).mockResolvedValue(
      makeContext([WAREHOUSE_INVENTORY_OPERATE]) as never
    );

    const result = await receiveStockAction({
      variant_id: VARIANT_ID,
      destination_location_id: DESTINATION_LOCATION_ID,
      unit_id: UNIT_ID,
      quantity: 5,
    });

    expect(result).toEqual({ success: false, error: "counterparty_required" });
    expect(InventoryMovementsService.createDraft).not.toHaveBeenCalled();
  });

  it("operation actions require an active branch", async () => {
    vi.mocked(loadDashboardContextV2).mockResolvedValue(
      makeContext([WAREHOUSE_INVENTORY_OPERATE], null) as never
    );

    const result = await receiveStockAction({
      variant_id: VARIANT_ID,
      destination_location_id: DESTINATION_LOCATION_ID,
      unit_id: UNIT_ID,
      quantity: 1,
    });

    expect(result.success).toBe(false);
    expect(InventoryMovementsService.createDraft).not.toHaveBeenCalled();
  });
});

describe("inventory product image actions", () => {
  function pngFile(name = "part.png", type = "image/png") {
    return new File(
      [new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00])],
      name,
      { type }
    );
  }

  function formDataFor(file: File) {
    const formData = new FormData();
    formData.set("product_id", PRODUCT_ID);
    formData.set("file", file);
    return formData;
  }

  it("uploadInventoryItemImageAction rejects files whose MIME does not match image bytes", async () => {
    vi.mocked(loadDashboardContextV2).mockResolvedValue(
      makeContext([WAREHOUSE_PRODUCTS_MANAGE]) as never
    );
    const upload = vi.fn();
    vi.mocked(createClient).mockResolvedValue({
      storage: { from: vi.fn(() => ({ upload })) },
    } as never);

    const result = await uploadInventoryItemImageAction(
      formDataFor(pngFile("fake.jpg", "image/jpeg"))
    );

    expect(result.success).toBe(false);
    expect("error" in result ? result.error : "").toContain("does not match");
    expect(upload).not.toHaveBeenCalled();
    expect(InventoryProductsService.verifyImageTarget).not.toHaveBeenCalled();
  });

  it("uploadInventoryItemImageAction removes uploaded storage object when DB record fails", async () => {
    vi.mocked(loadDashboardContextV2).mockResolvedValue(
      makeContext([WAREHOUSE_PRODUCTS_MANAGE]) as never
    );
    vi.mocked(InventoryProductsService.verifyImageTarget).mockResolvedValue({
      success: true,
      data: { product_id: PRODUCT_ID, variant_id: null },
    });
    vi.mocked(InventoryProductsService.addImageRecord).mockResolvedValue({
      success: false,
      error: "db failed",
    });
    const upload = vi.fn().mockResolvedValue({ error: null });
    const remove = vi.fn().mockResolvedValue({ error: null });
    const getPublicUrl = vi.fn(() => ({ data: { publicUrl: "https://cdn.example/image.png" } }));
    vi.mocked(createClient).mockResolvedValue({
      storage: { from: vi.fn(() => ({ upload, remove, getPublicUrl })) },
    } as never);

    const result = await uploadInventoryItemImageAction(formDataFor(pngFile()));

    expect(result).toEqual({ success: false, error: "db failed" });
    expect(upload).toHaveBeenCalledOnce();
    expect(remove).toHaveBeenCalledWith([
      expect.stringContaining(`${ORG_ID}/${PRODUCT_ID}/product/`),
    ]);
  });

  it("uploadInventoryItemImageAction stores small versions next to the image and removes them with it", async () => {
    vi.mocked(loadDashboardContextV2).mockResolvedValue(
      makeContext([WAREHOUSE_PRODUCTS_MANAGE]) as never
    );
    vi.mocked(InventoryProductsService.verifyImageTarget).mockResolvedValue({
      success: true,
      data: { product_id: PRODUCT_ID, variant_id: null },
    });
    vi.mocked(InventoryProductsService.addImageRecord).mockResolvedValue({
      success: false,
      error: "db failed",
    });
    const upload = vi.fn().mockResolvedValue({ error: null });
    const remove = vi.fn().mockResolvedValue({ error: null });
    const getPublicUrl = vi.fn(() => ({ data: { publicUrl: "https://cdn.example/image.png" } }));
    vi.mocked(createClient).mockResolvedValue({
      storage: { from: vi.fn(() => ({ upload, remove, getPublicUrl })) },
    } as never);
    const webp = (name: string) =>
      new File(
        [new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0])],
        name,
        { type: "image/webp" }
      );
    const formData = formDataFor(pngFile());
    formData.set("thumb", webp("thumb.webp"));
    // Not an image: skipped, the full file is shown instead.
    formData.set("card", new File(["<svg/>"], "card.webp", { type: "image/webp" }));

    await uploadInventoryItemImageAction(formData);

    expect(upload).toHaveBeenCalledTimes(2);
    const mainPath = upload.mock.calls[0][0] as string;
    const thumbPath = upload.mock.calls[1][0] as string;
    expect(thumbPath).toBe(mainPath.replace(/\.png$/, ".thumb.webp"));
    expect(remove).toHaveBeenCalledWith([mainPath, thumbPath]);
  });

  it("uploadInventoryItemImageAction emits an image upload audit event after DB record success", async () => {
    vi.mocked(loadDashboardContextV2).mockResolvedValue(
      makeContext([WAREHOUSE_PRODUCTS_MANAGE]) as never
    );
    vi.mocked(InventoryProductsService.verifyImageTarget).mockResolvedValue({
      success: true,
      data: { product_id: PRODUCT_ID, variant_id: null },
    });
    vi.mocked(InventoryProductsService.addImageRecord).mockResolvedValue({
      success: true,
      data: {
        id: IMAGE_ID,
        storage_path: "org/product/image.png",
        public_url: "https://cdn.example/image.png",
        file_name: "part.png",
        content_type: "image/png",
        file_size: 9,
      },
    });
    const upload = vi.fn().mockResolvedValue({ error: null });
    const remove = vi.fn().mockResolvedValue({ error: null });
    const getPublicUrl = vi.fn(() => ({ data: { publicUrl: "https://cdn.example/image.png" } }));
    vi.mocked(createClient).mockResolvedValue({
      storage: { from: vi.fn(() => ({ upload, remove, getPublicUrl })) },
    } as never);

    const result = await uploadInventoryItemImageAction(formDataFor(pngFile()));

    expect(result.success).toBe(true);
    expect(eventService.emit).toHaveBeenCalledWith(
      expect.objectContaining({
        actionKey: "warehouse.inventory.product.image.uploaded",
        entityType: "inventory_product_image",
        entityId: IMAGE_ID,
        metadata: expect.objectContaining({
          product_id: PRODUCT_ID,
          image_id: IMAGE_ID,
          file_name: "part.png",
          content_type: "image/png",
        }),
      })
    );
  });

  it("assignInventoryVariantGalleryImageAction assigns an existing org-owned image by id", async () => {
    vi.mocked(loadDashboardContextV2).mockResolvedValue(
      makeContext([WAREHOUSE_PRODUCTS_MANAGE]) as never
    );
    vi.mocked(createClient).mockResolvedValue({ client: "supabase" } as never);
    vi.mocked(InventoryProductsService.assignExistingImageToVariant).mockResolvedValue({
      success: true,
      data: {
        id: IMAGE_ID,
        storage_path: "org/product/image.png",
        public_url: "https://cdn.example/image.png",
        file_name: "image.png",
        content_type: "image/png",
        file_size: 9,
      },
    });

    const result = await assignInventoryVariantGalleryImageAction({
      product_id: PRODUCT_ID,
      variant_id: VARIANT_ID,
      image_id: IMAGE_ID,
      is_primary: true,
      sort_order: 2,
    });

    expect(result.success).toBe(true);
    expect(InventoryProductsService.assignExistingImageToVariant).toHaveBeenCalledWith(
      expect.anything(),
      ORG_ID,
      expect.objectContaining({
        product_id: PRODUCT_ID,
        variant_id: VARIANT_ID,
        image_id: IMAGE_ID,
        is_primary: true,
        sort_order: 2,
        actor_user_id: USER_ID,
      })
    );
    expect(eventService.emit).toHaveBeenCalledWith(
      expect.objectContaining({
        actionKey: "warehouse.inventory.product.image.assigned",
        entityType: "inventory_product_image",
        entityId: IMAGE_ID,
        metadata: expect.objectContaining({
          product_id: PRODUCT_ID,
          variant_id: VARIANT_ID,
          image_id: IMAGE_ID,
        }),
      })
    );
  });
});

describe("inventory settings actions", () => {
  it("createInventoryUnitAction emits a settings audit event", async () => {
    vi.mocked(loadDashboardContextV2).mockResolvedValue(
      makeContext([WAREHOUSE_PRODUCTS_MANAGE]) as never
    );
    vi.mocked(InventoryProductsService.createUnit).mockResolvedValue({
      success: true,
      data: { id: UNIT_ID, code: "PCS", name: "pieces" },
    });

    const result = await createInventoryUnitAction({
      code: "PCS",
      name: "pieces",
      unit_kind: "count",
      precision: 0,
    });

    expect(result.success).toBe(true);
    expect(eventService.emit).toHaveBeenCalledWith(
      expect.objectContaining({
        actionKey: "warehouse.inventory.settings.unit.created",
        entityType: "inventory_unit",
        entityId: UNIT_ID,
        metadata: expect.objectContaining({
          unit_id: UNIT_ID,
          code: "PCS",
          unit_kind: "count",
        }),
      })
    );
  });
});

describe("inventory product and reversal actions", () => {
  it("createInventoryProductAction delegates default variant creation and emits an audit event", async () => {
    vi.mocked(loadDashboardContextV2).mockResolvedValue(
      makeContext([WAREHOUSE_PRODUCTS_MANAGE]) as never
    );
    vi.mocked(InventoryProductsService.createProduct).mockResolvedValue({
      success: true,
      data: { product_id: PRODUCT_ID, variant_id: VARIANT_ID, sku: "SKU-000001" },
    });

    const result = await createInventoryProductAction({
      name: "Widget",
      product_type: "stocked",
      base_unit_id: UNIT_ID,
    });

    expect(result.success).toBe(true);
    expect(InventoryProductsService.createProduct).toHaveBeenCalledWith(
      expect.anything(),
      ORG_ID,
      expect.objectContaining({
        name: "Widget",
        product_type: "stocked",
        base_unit_id: UNIT_ID,
        sku: null,
      }),
      USER_ID
    );
    expect(eventService.emit).toHaveBeenCalledWith(
      expect.objectContaining({
        actionKey: "warehouse.inventory.product.created",
        entityId: PRODUCT_ID,
      })
    );
  });

  it("createEnhancedInventoryProductAction delegates enhanced creation and scopes branch-aware data", async () => {
    vi.mocked(loadDashboardContextV2).mockResolvedValue(
      makeContext([WAREHOUSE_PRODUCTS_MANAGE]) as never
    );
    vi.mocked(InventoryProductsService.createEnhancedProduct).mockResolvedValue({
      success: true,
      data: { product_id: PRODUCT_ID, variant_ids: [VARIANT_ID], sku: "SKU-1" },
    });

    const result = await createEnhancedInventoryProductAction({
      name: "Brake pad",
      product_type: "stocked",
      base_unit_id: UNIT_ID,
      variants: [{ name: "Brake pad", sku: "SKU-1" }],
      track_inventory: true,
    });

    expect(result.success).toBe(true);
    expect(InventoryProductsService.createEnhancedProduct).toHaveBeenCalledWith(
      expect.anything(),
      ORG_ID,
      expect.objectContaining({
        name: "Brake pad",
        branch_id: BRANCH_ID,
        variants: [expect.objectContaining({ sku: "SKU-1" })],
      }),
      USER_ID
    );
    expect(eventService.emit).toHaveBeenCalledWith(
      expect.objectContaining({
        actionKey: "warehouse.inventory.product.created",
        eventTier: "enhanced",
        entityId: PRODUCT_ID,
      })
    );
  });

  it("createEnhancedInventoryProductAction requires inventory operate permission for opening stock", async () => {
    vi.mocked(loadDashboardContextV2).mockResolvedValue(
      makeContext([WAREHOUSE_PRODUCTS_MANAGE]) as never
    );

    const result = await createEnhancedInventoryProductAction({
      name: "Brake pad",
      product_type: "stocked",
      base_unit_id: UNIT_ID,
      opening_location_id: DESTINATION_LOCATION_ID,
      variants: [{ name: "Brake pad", sku: "SKU-1", opening_quantity: 1 }],
      track_inventory: true,
    });

    expect(result.success).toBe(false);
    expect(InventoryProductsService.createEnhancedProduct).not.toHaveBeenCalled();
  });

  it("reverseMovementAction refuses without permission or reason", async () => {
    const result = await reverseMovementAction({ id: MOVEMENT_ID, reason: "  " });

    expect(result.success).toBe(false);
  });
});

describe("quick import product creation", () => {
  const OTHER_UNIT_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const products = [
    { key: "k1", sku: "NEW-1", name: "New part", unit_id: UNIT_ID, unit_code: "SZT" },
    { key: "k2", sku: "OLD-1", name: "Known part", unit_id: UNIT_ID, unit_code: "SZT" },
  ];

  beforeEach(() => {
    vi.mocked(loadDashboardContextV2).mockResolvedValue(
      makeContext([WAREHOUSE_IMPORTS_MANAGE, WAREHOUSE_PRODUCTS_MANAGE]) as never
    );
  });

  it("creates the whole batch in one call and returns existing SKUs as variants", async () => {
    const inMock = vi.fn().mockResolvedValue({ data: [{ id: OTHER_UNIT_ID, code: "KPL" }] });
    vi.mocked(createClient).mockResolvedValue({
      from: () => ({ select: () => ({ eq: () => ({ in: inMock }) }) }),
    } as never);
    vi.mocked(InventoryProductsService.createImportProducts).mockResolvedValue({
      success: true,
      data: [
        {
          key: "k1",
          product_id: PRODUCT_ID,
          variant_id: VARIANT_ID,
          sku: "NEW-1",
          product_name: "New part",
          unit_id: UNIT_ID,
          existing: false,
        },
        {
          key: "k2",
          product_id: PRODUCT_ID,
          variant_id: IMAGE_ID,
          sku: "OLD1",
          product_name: "Known part",
          unit_id: OTHER_UNIT_ID,
          existing: true,
        },
      ],
    });

    const result = await createMovementImportProductsAction({ products });

    expect(result).toEqual({
      success: true,
      data: {
        created: [
          {
            key: "k1",
            variant: {
              id: VARIANT_ID,
              sku: "NEW-1",
              label: "NEW-1 - New part",
              product_name: "New part",
              unit_id: UNIT_ID,
              unit_code: "SZT",
            },
          },
          {
            key: "k2",
            variant: {
              id: IMAGE_ID,
              sku: "OLD1",
              label: "OLD1 - Known part",
              product_name: "Known part",
              unit_id: OTHER_UNIT_ID,
              unit_code: "KPL",
            },
          },
        ],
      },
    });
    expect(InventoryProductsService.createImportProducts).toHaveBeenCalledTimes(1);
    expect(InventoryProductsService.createEnhancedProduct).not.toHaveBeenCalled();
    expect(inMock).toHaveBeenCalledWith("id", [OTHER_UNIT_ID]);
  });

  it("ignores product groups: no group rules, no group set, even when a group requires a supplier", async () => {
    vi.mocked(createClient).mockResolvedValue({
      from: () => ({
        select: () => ({ eq: () => ({ in: vi.fn().mockResolvedValue({ data: [] }) }) }),
      }),
    } as never);
    vi.mocked(InventoryProductGroupsService.list).mockResolvedValue({
      success: true,
      data: [
        {
          id: "g",
          parent_id: null,
          name: "Wymaga dostawcy",
          description: null,
          color: null,
          sort_order: 0,
          settings: { require_supplier: true },
          fields: [],
          product_count: 0,
        },
      ],
    });
    vi.mocked(InventoryProductsService.createImportProducts).mockResolvedValue({
      success: true,
      data: [
        {
          key: "k1",
          product_id: PRODUCT_ID,
          variant_id: VARIANT_ID,
          sku: "NEW-1",
          product_name: "New part",
          unit_id: UNIT_ID,
          existing: false,
        },
      ],
    });

    const result = await createMovementImportProductsAction({ products: [products[0]] });

    expect(result.success).toBe(true);
    expect(InventoryProductGroupsService.list).not.toHaveBeenCalled();
    expect(InventoryProductGroupsService.setProductGroup).not.toHaveBeenCalled();
  });

  it("falls back to one-by-one creation when the batch RPC is not deployed", async () => {
    vi.mocked(createClient).mockResolvedValue({} as never);
    vi.mocked(InventoryProductsService.createImportProducts).mockResolvedValue({
      success: true,
      data: null,
    });
    vi.mocked(InventoryProductsService.createEnhancedProduct).mockResolvedValue({
      success: true,
      data: { product_id: PRODUCT_ID, variant_ids: [VARIANT_ID], sku: "NEW-1" },
    });

    const result = await createMovementImportProductsAction({ products: [products[0]] });

    expect(result.success).toBe(true);
    expect(InventoryProductsService.createEnhancedProduct).toHaveBeenCalledTimes(1);
  });

  it("returns the batch error without creating anything one by one", async () => {
    vi.mocked(createClient).mockResolvedValue({} as never);
    vi.mocked(InventoryProductsService.createImportProducts).mockResolvedValue({
      success: false,
      error: "Unit is required for NEW-1",
    });

    const result = await createMovementImportProductsAction({ products });

    expect(result).toEqual({ success: false, error: "Unit is required for NEW-1" });
    expect(InventoryProductsService.createEnhancedProduct).not.toHaveBeenCalled();
  });

  it("links the delivery sender as primary supplier of newly created parts only", async () => {
    const PARTY_ID = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
    const FOREIGN_PARTY_ID = "ffffffff-ffff-4fff-8fff-ffffffffffff";
    const insert = vi.fn().mockResolvedValue({ error: null });
    const partiesIn = vi.fn().mockResolvedValue({ data: [{ id: PARTY_ID }], error: null });
    vi.mocked(createClient).mockResolvedValue({
      from: (table: string) => {
        if (table === "crm_parties") {
          return { select: () => ({ eq: () => ({ is: () => ({ in: partiesIn }) }) }) };
        }
        if (table === "warehouse_item_suppliers") return { insert };
        throw new Error(`Unexpected table ${table}`);
      },
    } as never);
    vi.mocked(InventoryProductsService.createImportProducts).mockResolvedValue({
      success: true,
      data: [
        {
          key: "k1",
          product_id: PRODUCT_ID,
          variant_id: VARIANT_ID,
          sku: "NEW-1",
          product_name: "New part",
          unit_id: UNIT_ID,
          existing: false,
        },
        {
          key: "k2",
          product_id: IMAGE_ID,
          variant_id: IMAGE_ID,
          sku: "OLD-1",
          product_name: "Known part",
          unit_id: UNIT_ID,
          existing: true,
        },
        {
          key: "k3",
          product_id: OTHER_UNIT_ID,
          variant_id: OTHER_UNIT_ID,
          sku: "NEW-2",
          product_name: "Other part",
          unit_id: UNIT_ID,
          existing: false,
        },
      ],
    });

    const result = await createMovementImportProductsAction({
      products: [
        { ...products[0], supplier_party_id: PARTY_ID },
        { ...products[1], supplier_party_id: PARTY_ID },
        {
          key: "k3",
          sku: "NEW-2",
          name: "Other part",
          unit_id: UNIT_ID,
          unit_code: "SZT",
          supplier_party_id: FOREIGN_PARTY_ID,
        },
      ],
    });

    expect(result.success).toBe(true);
    expect(partiesIn).toHaveBeenCalledWith("id", [PARTY_ID, FOREIGN_PARTY_ID]);
    expect(insert).toHaveBeenCalledWith([
      {
        organization_id: ORG_ID,
        item_id: PRODUCT_ID,
        party_id: PARTY_ID,
        is_primary: true,
        created_by: USER_ID,
      },
    ]);
  });

  it("does not touch suppliers when the import has no sender", async () => {
    const from = vi.fn();
    vi.mocked(createClient).mockResolvedValue({ from } as never);
    vi.mocked(InventoryProductsService.createImportProducts).mockResolvedValue({
      success: true,
      data: [
        {
          key: "k1",
          product_id: PRODUCT_ID,
          variant_id: VARIANT_ID,
          sku: "NEW-1",
          product_name: "New part",
          unit_id: UNIT_ID,
          existing: false,
        },
      ],
    });

    const result = await createMovementImportProductsAction({ products: [products[0]] });

    expect(result.success).toBe(true);
    expect(from).not.toHaveBeenCalled();
  });
});

describe("other product codes", () => {
  const CODE_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

  it("refuses to add a code without product management permission", async () => {
    const result = await addInventoryVariantCodeAction({
      product_id: PRODUCT_ID,
      variant_id: VARIANT_ID,
      code: "5E3 845 011 A",
    });

    expect(result).toEqual({ success: false, error: "Unauthorized" });
    expect(InventoryProductsService.addVariantCode).not.toHaveBeenCalled();
  });

  it("rejects a code with no letter or digit", async () => {
    vi.mocked(loadDashboardContextV2).mockResolvedValue(
      makeContext([WAREHOUSE_PRODUCTS_MANAGE]) as never
    );

    const result = await addInventoryVariantCodeAction({
      product_id: PRODUCT_ID,
      variant_id: VARIANT_ID,
      code: " -/ ",
    });

    expect(result.success).toBe(false);
    expect(InventoryProductsService.addVariantCode).not.toHaveBeenCalled();
  });

  it("adds a trimmed code and records it in the audit trail", async () => {
    vi.mocked(loadDashboardContextV2).mockResolvedValue(
      makeContext([WAREHOUSE_PRODUCTS_MANAGE]) as never
    );
    vi.mocked(InventoryProductsService.addVariantCode).mockResolvedValue({
      success: true,
      data: {
        id: CODE_ID,
        variant_id: VARIANT_ID,
        code: "5E3 845 011 A",
        note: null,
        created_at: "2026-11-29T10:00:00Z",
      },
    } as never);

    const result = await addInventoryVariantCodeAction({
      product_id: PRODUCT_ID,
      variant_id: VARIANT_ID,
      code: "  5E3 845 011 A  ",
    });

    expect(result.success).toBe(true);
    expect(InventoryProductsService.addVariantCode).toHaveBeenCalledWith(
      expect.anything(),
      ORG_ID,
      expect.objectContaining({
        product_id: PRODUCT_ID,
        variant_id: VARIANT_ID,
        code: "5E3 845 011 A",
      }),
      USER_ID
    );
    expect(eventService.emit).toHaveBeenCalledWith(
      expect.objectContaining({ actionKey: "warehouse.inventory.product.code.added" })
    );
  });

  it("passes a duplicate-code message through without an audit event", async () => {
    vi.mocked(loadDashboardContextV2).mockResolvedValue(
      makeContext([WAREHOUSE_PRODUCTS_MANAGE]) as never
    );
    vi.mocked(InventoryProductsService.addVariantCode).mockResolvedValue({
      success: false,
      error: "Kod AB-1 ma już produkt Klocki (AB1)",
    } as never);

    const result = await addInventoryVariantCodeAction({
      product_id: PRODUCT_ID,
      variant_id: VARIANT_ID,
      code: "AB-1",
    });

    expect(result).toEqual({ success: false, error: "Kod AB-1 ma już produkt Klocki (AB1)" });
    expect(eventService.emit).not.toHaveBeenCalled();
  });

  it("removes a code and records it in the audit trail", async () => {
    vi.mocked(loadDashboardContextV2).mockResolvedValue(
      makeContext([WAREHOUSE_PRODUCTS_MANAGE]) as never
    );
    vi.mocked(InventoryProductsService.removeVariantCode).mockResolvedValue({
      success: true,
      data: { id: CODE_ID },
    } as never);

    const result = await removeInventoryVariantCodeAction({
      product_id: PRODUCT_ID,
      code_id: CODE_ID,
    });

    expect(result.success).toBe(true);
    expect(eventService.emit).toHaveBeenCalledWith(
      expect.objectContaining({ actionKey: "warehouse.inventory.product.code.removed" })
    );
  });
});

describe("product edit save", () => {
  const FIELD_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
  const FOREIGN_VARIANT_ID = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";

  function mockVariants(ids: string[]) {
    vi.mocked(createClient).mockResolvedValue({
      from: () => ({
        select: () => ({
          eq: () => ({
            eq: () => ({ in: vi.fn().mockResolvedValue({ data: ids.map((id) => ({ id })) }) }),
          }),
        }),
      }),
    } as never);
  }

  beforeEach(() => {
    vi.mocked(loadDashboardContextV2).mockResolvedValue(
      makeContext([WAREHOUSE_PRODUCTS_MANAGE]) as never
    );
    vi.mocked(InventoryProductsService.updateProduct).mockResolvedValue({
      success: true,
      data: { id: PRODUCT_ID },
    });
    vi.mocked(InventoryEnterpriseService.setCustomFieldValue).mockResolvedValue({
      success: true,
      data: { id: IMAGE_ID },
    });
  });

  it("saves the product and its custom field values in one call", async () => {
    mockVariants([VARIANT_ID]);
    const result = await saveInventoryProductAction({
      id: PRODUCT_ID,
      name: "Brake pad",
      custom_field_values: [
        { field_id: FIELD_ID, product_id: PRODUCT_ID, value_text: "A" },
        { field_id: FIELD_ID, variant_id: VARIANT_ID, value_number: 2 },
      ],
    });

    expect(result.success).toBe(true);
    expect(InventoryProductsService.updateProduct).toHaveBeenCalledTimes(1);
    expect(InventoryEnterpriseService.setCustomFieldValue).toHaveBeenCalledTimes(2);
  });

  it("refuses values aimed at another product's variant", async () => {
    mockVariants([]);
    const result = await saveInventoryProductAction({
      id: PRODUCT_ID,
      custom_field_values: [
        { field_id: FIELD_ID, variant_id: FOREIGN_VARIANT_ID, value_text: "A" },
      ],
    });

    expect(result).toEqual({ success: false, error: "Custom field target is invalid" });
    expect(InventoryEnterpriseService.setCustomFieldValue).not.toHaveBeenCalled();
  });
});

describe("product groups", () => {
  const GROUP_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
  const FIELD_ID = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";

  it("refuses to create a group without product management permission", async () => {
    const result = await createProductGroupAction({ name: "Spoza VGP" });

    expect(result).toEqual({ success: false, error: "Unauthorized" });
    expect(InventoryProductGroupsService.create).not.toHaveBeenCalled();
  });

  it("creates a subgroup that inherits unset settings and records it", async () => {
    vi.mocked(loadDashboardContextV2).mockResolvedValue(
      makeContext([WAREHOUSE_PRODUCTS_MANAGE]) as never
    );
    vi.mocked(InventoryProductGroupsService.create).mockResolvedValue({
      success: true,
      data: { id: PRODUCT_ID },
    });

    const result = await createProductGroupAction({
      parent_id: GROUP_ID,
      name: "  z VGP ",
      settings: { default_product_type: null, require_supplier: true },
      fields: [{ field_id: FIELD_ID, is_required: true }],
    });

    expect(result.success).toBe(true);
    expect(InventoryProductGroupsService.create).toHaveBeenCalledWith(
      expect.anything(),
      ORG_ID,
      {
        parent_id: GROUP_ID,
        name: "z VGP",
        description: null,
        color: null,
        settings: {
          default_product_type: undefined,
          default_unit_id: undefined,
          require_supplier: true,
        },
        fields: [{ field_id: FIELD_ID, is_required: true }],
      },
      USER_ID
    );
    expect(eventService.emit).toHaveBeenCalledWith(
      expect.objectContaining({ actionKey: "warehouse.inventory.product_group.created" })
    );
  });

  it("rejects an unknown default product type", async () => {
    vi.mocked(loadDashboardContextV2).mockResolvedValue(
      makeContext([WAREHOUSE_PRODUCTS_MANAGE]) as never
    );

    const result = await createProductGroupAction({
      name: "Lakiery",
      settings: { default_product_type: "lot_tracked" },
    });

    expect(result.success).toBe(false);
    expect(InventoryProductGroupsService.create).not.toHaveBeenCalled();
  });

  it("removes a group and records it", async () => {
    vi.mocked(loadDashboardContextV2).mockResolvedValue(
      makeContext([WAREHOUSE_PRODUCTS_MANAGE]) as never
    );
    vi.mocked(InventoryProductGroupsService.archive).mockResolvedValue({
      success: true,
      data: { id: GROUP_ID },
    });

    const result = await archiveProductGroupAction({ id: GROUP_ID });

    expect(result.success).toBe(true);
    expect(eventService.emit).toHaveBeenCalledWith(
      expect.objectContaining({ actionKey: "warehouse.inventory.product_group.archived" })
    );
  });

  it("moves a product to a group and records the previous group", async () => {
    vi.mocked(loadDashboardContextV2).mockResolvedValue(
      makeContext([WAREHOUSE_PRODUCTS_MANAGE]) as never
    );
    vi.mocked(InventoryProductGroupsService.setProductGroup).mockResolvedValue({
      success: true,
      data: { previous_group_id: null },
    });

    const result = await setProductGroupAction({ product_id: PRODUCT_ID, group_id: GROUP_ID });

    expect(result.success).toBe(true);
    expect(InventoryProductGroupsService.setProductGroup).toHaveBeenCalledWith(
      expect.anything(),
      ORG_ID,
      PRODUCT_ID,
      GROUP_ID,
      USER_ID
    );
    expect(eventService.emit).toHaveBeenCalledWith(
      expect.objectContaining({
        actionKey: "warehouse.inventory.product.group_changed",
        metadata: expect.objectContaining({ group_id: GROUP_ID, previous_group_id: null }),
      })
    );
  });
});

describe("new product form: group, suppliers and other codes", () => {
  const GROUP_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
  const PARTY_A = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
  const PARTY_B = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
  const FIELD_ID = "ffffffff-ffff-4fff-8fff-ffffffffffff";
  const base = {
    name: "Szyba czołowa",
    product_type: "stocked",
    base_unit_id: UNIT_ID,
    variants: [{ name: "Szyba czołowa", sku: "5E3845011" }],
    track_inventory: true,
  };
  const groupRow = (
    settings: InventoryProductGroupSettings,
    fields: InventoryProductGroupField[] = []
  ): InventoryProductGroupRow => ({
    id: GROUP_ID,
    parent_id: null,
    name: "Oryginalne z VGP",
    description: null,
    color: null,
    sort_order: 0,
    settings,
    fields,
    product_count: 0,
  });

  beforeEach(() => {
    vi.mocked(loadDashboardContextV2).mockResolvedValue(
      makeContext([WAREHOUSE_PRODUCTS_MANAGE, CRM_PARTIES_READ]) as never
    );
    vi.mocked(InventoryProductsService.createEnhancedProduct).mockResolvedValue({
      success: true,
      data: { product_id: PRODUCT_ID, variant_ids: [VARIANT_ID], sku: "5E3845011" },
    });
    vi.mocked(InventoryProductGroupsService.setProductGroup).mockResolvedValue({
      success: true,
      data: { previous_group_id: null },
    });
    vi.mocked(WarehouseItemSuppliersService.create).mockResolvedValue({ success: true, data: [] });
    vi.mocked(InventoryProductsService.addVariantCode).mockResolvedValue({
      success: true,
      data: { id: "code-1", code: "X" },
    } as never);
  });

  it("refuses a product without a supplier when its group requires one, before saving", async () => {
    vi.mocked(InventoryProductGroupsService.list).mockResolvedValue({
      success: true,
      data: [groupRow({ require_supplier: true })],
    });

    const result = await createEnhancedInventoryProductAction({ ...base, group_id: GROUP_ID });

    expect(result).toEqual({
      success: false,
      error: "Grupa „Oryginalne z VGP” wymaga dostawcy. Dodaj dostawcę z CRM.",
    });
    expect(InventoryProductsService.createEnhancedProduct).not.toHaveBeenCalled();
  });

  it("refuses a product without a value in a field its group requires", async () => {
    vi.mocked(InventoryProductGroupsService.list).mockResolvedValue({
      success: true,
      data: [groupRow({}, [{ field_id: FIELD_ID, is_required: true, sort_order: 0 }])],
    });

    const result = await createEnhancedInventoryProductAction({
      ...base,
      group_id: GROUP_ID,
      custom_fields: [{ field_id: FIELD_ID, entity_type: "product", value_text: "  " }],
    });

    expect(result.success).toBe(false);
    expect(InventoryProductsService.createEnhancedProduct).not.toHaveBeenCalled();
  });

  it("does not require a supplier without a group (the quick import path stays as it was)", async () => {
    const result = await createEnhancedInventoryProductAction(base);

    expect(result.success).toBe(true);
    expect(InventoryProductGroupsService.list).not.toHaveBeenCalled();
    expect(InventoryProductGroupsService.setProductGroup).not.toHaveBeenCalled();
    expect(WarehouseItemSuppliersService.create).not.toHaveBeenCalled();
  });

  it("sets the group, links CRM suppliers with one primary and adds other codes", async () => {
    vi.mocked(InventoryProductGroupsService.list).mockResolvedValue({
      success: true,
      data: [groupRow({ require_supplier: true })],
    });

    const result = await createEnhancedInventoryProductAction({
      ...base,
      group_id: GROUP_ID,
      suppliers: [
        { party_id: PARTY_A, supplier_sku: "CAS-15F6A6", purchase_price: 41, currency_code: "pln" },
        { party_id: PARTY_B, is_primary: true, lead_time_days: 2 },
      ],
      other_codes: ["5E3 845 011 A", "5E3 845 011 A", "OLD-77"],
    });

    expect(result).toEqual({
      success: true,
      data: expect.objectContaining({ product_id: PRODUCT_ID, warnings: [] }),
    });
    expect(InventoryProductGroupsService.setProductGroup).toHaveBeenCalledWith(
      expect.anything(),
      ORG_ID,
      PRODUCT_ID,
      GROUP_ID,
      USER_ID
    );
    expect(WarehouseItemSuppliersService.create).toHaveBeenCalledTimes(2);
    expect(WarehouseItemSuppliersService.create).toHaveBeenNthCalledWith(
      1,
      expect.anything(),
      ORG_ID,
      USER_ID,
      expect.objectContaining({
        item_id: PRODUCT_ID,
        party_id: PARTY_A,
        is_primary: false,
        supplier_sku: "CAS-15F6A6",
        currency_code: "PLN",
      })
    );
    expect(WarehouseItemSuppliersService.create).toHaveBeenNthCalledWith(
      2,
      expect.anything(),
      ORG_ID,
      USER_ID,
      expect.objectContaining({ party_id: PARTY_B, is_primary: true, lead_time_days: 2 })
    );
    expect(InventoryProductsService.addVariantCode).toHaveBeenCalledTimes(2);
    expect(InventoryProductsService.addVariantCode).toHaveBeenCalledWith(
      expect.anything(),
      ORG_ID,
      { product_id: PRODUCT_ID, variant_id: VARIANT_ID, code: "OLD-77", note: null },
      USER_ID
    );
  });

  it("makes the first supplier primary when none is marked", async () => {
    await createEnhancedInventoryProductAction({
      ...base,
      suppliers: [{ party_id: PARTY_A }, { party_id: PARTY_B }],
    });

    expect(
      vi.mocked(WarehouseItemSuppliersService.create).mock.calls.map((call) => call[3].is_primary)
    ).toEqual([true, false]);
  });

  it("keeps the product and reports a supplier that could not be linked", async () => {
    vi.mocked(WarehouseItemSuppliersService.create).mockResolvedValue({
      success: false,
      error: "Ten kontrahent nie ma roli dostawcy",
    });

    const result = await createEnhancedInventoryProductAction({
      ...base,
      suppliers: [{ party_id: PARTY_A }],
    });

    expect(result).toEqual({
      success: true,
      data: expect.objectContaining({
        warnings: ["Nie dodano dostawcy: Ten kontrahent nie ma roli dostawcy"],
      }),
    });
  });

  it("refuses suppliers without access to CRM counterparties", async () => {
    vi.mocked(loadDashboardContextV2).mockResolvedValue(
      makeContext([WAREHOUSE_PRODUCTS_MANAGE]) as never
    );

    const result = await createEnhancedInventoryProductAction({
      ...base,
      suppliers: [{ party_id: PARTY_A }],
    });

    expect(result.success).toBe(false);
    expect(InventoryProductsService.createEnhancedProduct).not.toHaveBeenCalled();
  });
});
