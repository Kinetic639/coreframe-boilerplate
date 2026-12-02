import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import pl from "../../../../../../../../messages/pl.json";
import type {
  InventoryCustomFieldDefinition,
  InventoryProductDetail,
  InventoryProductVariantListRow,
} from "@/lib/warehouse/inventory-types";

const { listSuppliers, getHandling, saveHandling } = vi.hoisted(() => ({
  listSuppliers: vi.fn(),
  getHandling: vi.fn(),
  saveHandling: vi.fn(),
}));

// Real translations: the global setup stubs next-intl to echo keys.
vi.unmock("next-intl");
vi.mock("../product-card-reads", () => ({
  fetchProductSuppliers: async () => {
    const result = await listSuppliers();
    return result.data;
  },
  fetchProductHandling: async () => {
    const result = await getHandling();
    return result.data;
  },
}));
vi.mock("@/app/actions/warehouse/receiving", () => ({
  saveProductHandlingAction: saveHandling,
}));
vi.mock("@/lib/stores/v2/app-store", () => ({
  useAppStoreV2: (select: (state: { activeOrgId: string; activeBranchId: string }) => unknown) =>
    select({ activeOrgId: "org-1", activeBranchId: "b-1" }),
}));
vi.mock("@/app/actions/warehouse/inventory", () => ({
  addInventoryVariantCodeAction: vi.fn(),
  removeInventoryVariantCodeAction: vi.fn(),
}));
vi.mock("@/hooks/queries/warehouse", () => ({
  useWarehouseLocationsQuery: () => ({
    data: [{ id: "bin", code: "R01-A-K01", name: "Kuweta K01", can_store_inventory: true }],
  }),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("react-toastify", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/components/warehouse/inventory-image", () => ({
  InventoryImage: ({ src }: { src: string }) => <img src={src} alt="" />,
}));

import { ProductCard } from "../product-card";

function variant(
  overrides: Partial<InventoryProductVariantListRow>
): InventoryProductVariantListRow {
  return {
    id: "v-1",
    product_id: "p-1",
    sku: "EX-SPN-007",
    name: "Default",
    status: "active",
    is_default: true,
    barcode: "5901234123457",
    purchase_price: 0.85,
    sales_price: 1.9,
    price_currency: "PLN",
    thumbnail_url: null,
    on_hand_quantity: 120,
    available_quantity: 100,
    reserved_total_quantity: 20,
    blocked_quantity: 0,
    reorder_point: 200,
    default_supplier_id: null,
    option_values: [],
    custom_field_values: {},
    ...overrides,
  };
}

function detail(overrides: Partial<InventoryProductDetail> = {}): InventoryProductDetail {
  return {
    id: "p-1",
    row_id: "p-1",
    name: "Spinka mocująca zderzaka 7 mm",
    sku: "EX-SPN-007",
    product_type: "lot_tracked",
    status: "active",
    thumbnail_url: null,
    variant_count: 1,
    on_hand_quantity: 120,
    available_quantity: 100,
    reserved_total_quantity: 20,
    blocked_quantity: 0,
    unit_code: "SZT",
    updated_at: "2026-12-01T00:00:00Z",
    sales_account_code: "701-01",
    purchase_account_code: null,
    tax_code: "VAT23",
    tax_rate_percent: 23,
    tags: ["drobnica"],
    custom_field_values: { "f-country": "Japonia", "f-homol": "Yes" },
    description: "Spinka rozprężna.",
    base_unit_id: "u-szt",
    default_variant_id: "v-1",
    returnable: true,
    brand_name: "Fastclip",
    manufacturer_name: null,
    length_value: 3,
    width_value: 1.8,
    height_value: null,
    dimension_unit: "cm",
    weight_value: 0.004,
    weight_unit: "kg",
    sales_description: null,
    purchase_description: null,
    preferred_supplier_id: null,
    images: [],
    unit_conversions: [
      {
        id: "c-1",
        product_id: "p-1",
        from_unit_id: "u-opak",
        to_unit_id: "u-szt",
        from_unit_code: "OPAK",
        to_unit_code: "SZT",
        factor: 50,
      } as never,
    ],
    codes: [],
    group_id: "g-1",
    group_path: "Przykłady / Elementy mocujące",
    variants: [variant({})],
    ...overrides,
  };
}

const fields = [
  { id: "f-country", entity_type: "product", name: "Kraj pochodzenia", field_type: "text" },
  { id: "f-homol", entity_type: "product", name: "Homologacja", field_type: "boolean" },
  { id: "f-warranty", entity_type: "product", name: "Gwarancja (miesiące)", field_type: "number" },
  { id: "f-oem", entity_type: "variant", name: "Kod koloru producenta", field_type: "text" },
] as InventoryCustomFieldDefinition[];

function renderCard(item = detail(), layout: "panel" | "page" = "panel") {
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <NextIntlClientProvider locale="pl" messages={pl}>
        <ProductCard
          detail={item}
          customFields={fields}
          layout={layout}
          headingId="card-title"
          canManage
          canReadStock
          canReadSuppliers
          branchName="Poznań Komorniki"
          editHref="/pl/produkty/p-1/edycja"
          fullHref={layout === "panel" ? "/pl/produkty/p-1" : undefined}
          stock={<p>tabela stanów</p>}
        />
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
}

function prop(label: string) {
  const term = screen.getAllByText(label, { selector: "dt" })[0];
  return term.nextElementSibling as HTMLElement;
}

describe("ProductCard", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    Element.prototype.scrollIntoView = vi.fn();
    listSuppliers.mockResolvedValue({
      success: true,
      data: [
        {
          id: "s-1",
          party_id: "party",
          supplier_name: "Nissan",
          counterparty_number: 3,
          is_primary: true,
          supplier_sku: "62810-4M40A",
          lead_time_days: 3,
          minimum_order_quantity: 100,
          purchase_price: 0.8,
          currency_code: "PLN",
        },
      ],
    });
    getHandling.mockResolvedValue({
      success: true,
      data: {
        productId: "p-1",
        handlingMode: "bulk",
        defaultLocationId: "bin",
        branchId: "b-1",
        rulePlacement: null,
      },
    });
  });

  it("shows every field of the form on the overview, empty ones as a dash", async () => {
    renderCard();
    expect(screen.getByRole("heading", { name: "Spinka mocująca zderzaka 7 mm" })).toBeVisible();
    expect(prop("Śledzenie")).toHaveTextContent("Partie");
    expect(prop("Grupa")).toHaveTextContent("Przykłady / Elementy mocujące");
    expect(prop("Etykiety")).toHaveTextContent("drobnica");
    expect(prop("Producent")).toHaveTextContent("—");
    expect(prop("Marża")).toHaveTextContent("55,3%");
    expect(prop("Kraj pochodzenia")).toHaveTextContent("Japonia");
    expect(prop("Homologacja")).toHaveTextContent("Tak");
    expect(prop("Gwarancja (miesiące)")).toHaveTextContent("—");
    expect(prop("Wymiary")).toHaveTextContent("3 × 1,8 × – cm");
    expect(prop("1 OPAK =")).toHaveTextContent("50 SZT");
    expect(prop("Konto sprzedaży")).toHaveTextContent("701-01");
    expect(prop("Punkt zamówienia")).toHaveTextContent("200 SZT");
    expect(screen.getByText("Spinka rozprężna.")).toBeVisible();
    // Handling sits in the branch block of the card, not in a section of its own.
    expect(await screen.findByText("Materiał zbiorczy (stała lokalizacja)")).toBeVisible();
    expect(prop("Stała lokalizacja")).toHaveTextContent("R01-A-K01 · Kuweta K01");
  });

  it("changes the handling in place", async () => {
    renderCard();
    fireEvent.click(await screen.findByTestId("product-handling-change"));
    expect(screen.getByTestId("product-handling-save")).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Anuluj" }));
    expect(screen.queryByTestId("product-handling-editor")).not.toBeInTheDocument();
  });

  it("lists suppliers on their tab", async () => {
    renderCard();
    fireEvent.click(await screen.findByRole("tab", { name: "Dostawcy (1)" }));
    expect(screen.getByText("3 · Nissan")).toBeVisible();
    expect(prop("Kod u dostawcy")).toHaveTextContent("62810-4M40A");
    expect(prop("Czas dostawy")).toHaveTextContent("3 dni");
  });

  it("shows each variant's prices, codes and fields", () => {
    renderCard(
      detail({
        variant_count: 2,
        variants: [
          variant({
            id: "v-l",
            sku: "EX-LUS-L-CZ",
            name: "Lewe, czarne",
            sales_price: 949,
            custom_field_values: { "f-oem": "KH3" },
            option_values: [
              {
                option_group_id: "side",
                option_group_name: "Strona",
                option_value_id: "l",
                value: "Lewe",
                display_order: 1,
              },
            ],
          }),
          variant({ id: "v-p", sku: "EX-LUS-P-CZ", name: "Prawe, czarne", sales_price: 849 }),
        ],
      }),
      "page"
    );
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Spinka");
    expect(prop("Stawka VAT")).toHaveTextContent("23%");
    fireEvent.click(screen.getByRole("tab", { name: "Warianty (2)" }));
    const row = screen.getByText("Lewe, czarne").closest("details") as HTMLElement;
    expect(within(row).getByText("Strona:")).toBeInTheDocument();
    expect(within(row).getByText("KH3")).toBeInTheDocument();
    expect(within(row).getByText(/949,00/)).toBeInTheDocument();
  });

  it("opens the stock tab with what the page or panel passes", async () => {
    renderCard();
    fireEvent.click(screen.getByRole("tab", { name: "Stany" }));
    await waitFor(() => expect(screen.getByText("tabela stanów")).toBeVisible());
  });
});
