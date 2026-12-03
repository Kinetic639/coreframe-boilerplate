/**
 * @vitest-environment node
 *
 * The products list reads its extra rows in one query
 * (inventory_products_enrich) and the card in one query
 * (inventory_product_card); both fall back to the separate reads until the
 * migration is applied.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { InventoryProductsService, resetProductsViewRpcState } from "../inventory-products.service";

const ORG = "11111111-1111-4111-8111-111111111111";
const PRODUCT = "22222222-2222-4222-8222-222222222222";

const productRow = {
  id: PRODUCT,
  name: "Lusterko",
  description: null,
  product_type: "stocked",
  status: "active",
  base_unit_id: "u1",
  default_variant_id: "v1",
  returnable: true,
  brand_name: "Nissan",
  manufacturer_name: null,
  length_value: "3",
  width_value: null,
  height_value: null,
  dimension_unit: "cm",
  weight_value: null,
  weight_unit: null,
  sales_description: null,
  purchase_description: null,
  preferred_supplier_id: null,
  sales_account_code: null,
  purchase_account_code: null,
  tax_code: "23",
  tax_rate_percent: 23,
  updated_at: "2026-12-01T00:00:00Z",
  group_id: "g2",
};

const enrich = {
  variants: [
    {
      id: "v1",
      product_id: PRODUCT,
      sku: "L-CZ",
      name: "Lewe",
      status: "active",
      is_default: true,
      barcode: null,
      purchase_price: 10,
      sales_price: 20,
      price_currency: "PLN",
      default_supplier_id: null,
    },
    {
      id: "v2",
      product_id: PRODUCT,
      sku: "P-CZ",
      name: "Prawe",
      status: "active",
      is_default: false,
      barcode: null,
      purchase_price: 10,
      sales_price: 22,
      price_currency: "PLN",
      default_supplier_id: null,
    },
  ],
  units: [{ id: "u1", code: "SZT", name: "sztuka" }],
  images: [
    {
      product_id: PRODUCT,
      variant_id: null,
      public_url: "https://x/a.webp",
      storage_path: "a",
      is_primary: true,
      sort_order: 0,
    },
  ],
  tags: [{ product_id: PRODUCT, inventory_tags: { name: "lakiernia" } }],
  balances: [
    {
      variant_id: "v1",
      on_hand_quantity: "5",
      available_quantity: 4,
      reserved_quantity: 1,
      allocated_quantity: 0,
      blocked: 0,
    },
    {
      variant_id: "v2",
      on_hand_quantity: 2,
      available_quantity: 2,
      reserved_quantity: 0,
      allocated_quantity: 0,
      blocked: 0,
    },
  ],
  reorder: [{ variant_id: "v1", reorder_point: "3" }],
  option_links: [{ variant_id: "v1", option_group_id: "og", option_value_id: "ov" }],
  custom_values: [
    {
      product_id: PRODUCT,
      variant_id: null,
      field_id: "f1",
      value_text: "Japonia",
      value_number: null,
      value_date: null,
      value_boolean: null,
      value_json: null,
    },
  ],
  option_groups: [{ id: "og", name: "Strona", display_order: 1 }],
  option_values: [{ id: "ov", value: "Lewe", display_order: 1 }],
};

/** A PostgREST builder that answers every chain with no rows. */
function emptyChain() {
  const result = { data: [], error: null, count: 0 };
  const chain: any = new Proxy(
    {},
    {
      get(_target, key) {
        if (key === "then") return (resolve: (value: unknown) => unknown) => resolve(result);
        if (key === "maybeSingle" || key === "single")
          return () => Promise.resolve({ data: null, error: null });
        return () => chain;
      },
    }
  );
  return chain;
}

function client(rpc: (name: string, args: unknown) => Promise<{ data: unknown; error: unknown }>) {
  const from = vi.fn(() => emptyChain());
  return { rpc: vi.fn(rpc), from } as any;
}

beforeEach(() => resetProductsViewRpcState());

describe("product card in one query", () => {
  it("builds the card from inventory_product_card without other requests", async () => {
    const supabase = client(async () => ({
      data: {
        product: productRow,
        enrich,
        images: [
          {
            id: "i1",
            product_id: PRODUCT,
            variant_id: null,
            public_url: "https://x/a.webp",
            storage_path: "a",
            file_name: "a.webp",
            content_type: "image/webp",
            file_size: "1200",
            sort_order: 0,
            is_primary: true,
          },
        ],
        conversions: [
          {
            id: "c1",
            product_id: PRODUCT,
            from_unit_id: "u2",
            to_unit_id: "u1",
            factor: "50",
            rounding_mode: "none",
            from_unit_code: "OPAK",
            to_unit_code: "SZT",
          },
        ],
        codes: [
          { id: "k1", variant_id: "v1", code: "62810", note: null, created_at: "2026-12-01" },
        ],
        group_path: "Części / Lusterka",
      },
      error: null,
    }));

    const result = await InventoryProductsService.getProductDetail(supabase, ORG, PRODUCT, "b1");

    expect(supabase.rpc).toHaveBeenCalledTimes(1);
    expect(supabase.rpc).toHaveBeenCalledWith("inventory_product_card", {
      p_org_id: ORG,
      p_product_id: PRODUCT,
      p_branch_id: "b1",
    });
    expect(supabase.from).not.toHaveBeenCalled();
    expect(result.success).toBe(true);
    const card = (result as { data: any }).data;
    expect(card).toMatchObject({
      name: "Lusterko",
      sku: "L-CZ",
      unit_code: "SZT",
      on_hand_quantity: 7,
      available_quantity: 6,
      reserved_total_quantity: 1,
      thumbnail_url: "https://x/a.webp",
      tags: ["lakiernia"],
      length_value: 3,
      group_id: "g2",
      group_path: "Części / Lusterka",
      custom_field_values: { f1: "Japonia" },
    });
    expect(card.images[0]).toMatchObject({ file_size: 1200, is_primary: true });
    expect(card.unit_conversions[0]).toMatchObject({ factor: 50, from_unit_code: "OPAK" });
    expect(card.codes).toHaveLength(1);
    expect(card.variants[0]).toMatchObject({
      id: "v1",
      reorder_point: 3,
      option_values: [{ option_group_name: "Strona", value: "Lewe" }],
    });
  });

  it("returns no card when the product is not there", async () => {
    const supabase = client(async () => ({ data: { product: null }, error: null }));
    const result = await InventoryProductsService.getProductDetail(supabase, ORG, PRODUCT);
    expect(result).toEqual({ success: true, data: null });
  });

  it("falls back to the separate reads while the functions are missing, and stops asking", async () => {
    const supabase = client(async () => ({
      data: null,
      error: { code: "PGRST202", message: "Could not find the function" },
    }));

    await InventoryProductsService.getProductDetail(supabase, ORG, PRODUCT);
    expect(supabase.from).toHaveBeenCalled();
    const calls = supabase.rpc.mock.calls.length;

    await InventoryProductsService.getProductDetail(supabase, ORG, PRODUCT);
    expect(supabase.rpc.mock.calls.length).toBe(calls);
  });
});
