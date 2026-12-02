import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import pl from "../../../../../../../../../messages/pl.json";
import type { InventoryProductGroupRow } from "@/lib/warehouse/inventory-types";

const { createProduct, checkSkus, createParty, push, replace, toastFns } = vi.hoisted(() => ({
  createProduct: vi.fn(),
  checkSkus: vi.fn(),
  createParty: vi.fn(),
  push: vi.fn(),
  replace: vi.fn(),
  toastFns: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}));

// Real translations: the global setup stubs next-intl to echo keys.
vi.unmock("next-intl");
vi.mock("@/app/actions/warehouse/inventory", () => ({
  archiveInventorySkuTemplateAction: vi.fn(),
  assignInventoryVariantGalleryImageAction: vi.fn(),
  checkInventorySkuCollisionsAction: checkSkus,
  createEnhancedInventoryProductAction: createProduct,
  createInventoryCustomFieldAction: vi.fn(),
  createInventorySkuTemplateAction: vi.fn(),
  createInventoryUnitAction: vi.fn(),
  updateInventorySkuTemplateAction: vi.fn(),
  uploadInventoryItemImageAction: vi.fn(),
}));
vi.mock("@/app/actions/crm", () => ({ createCrmPartyAction: createParty }));
vi.mock("@/i18n/navigation", () => ({
  Link: ({ children, href: _href, ...props }: { children: React.ReactNode; href: unknown }) => (
    <a {...props}>{children}</a>
  ),
  useRouter: () => ({ push, replace }),
}));
vi.mock("react-toastify", () => ({ toast: toastFns }));
vi.mock("@/components/crm/contractor-lookup-dialog", () => ({
  ContractorLookupDialog: ({
    triggerLabel,
    onSelect,
  }: {
    triggerLabel: string;
    onSelect: (party: unknown) => void;
  }) => (
    <button
      type="button"
      onClick={() =>
        onSelect({
          id: PARTY_ID,
          counterparty_number: 993,
          display_name: "VGP",
          email: null,
          phone: null,
        })
      }
    >
      {triggerLabel}
    </button>
  ),
}));
vi.mock("../../../_components/inventory-rich-text", () => ({
  InventoryRichTextFormField: ({ name, label }: { name: string; label: string }) => (
    <textarea name={name} aria-label={label} />
  ),
}));

import { InventoryProductCreateClient } from "../inventory-product-create-client";

// Radix (the variants switch) measures elements; jsdom has no ResizeObserver.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;
Element.prototype.scrollIntoView ??= () => undefined;

const UNIT_SZT = "11111111-1111-4111-8111-111111111111";
const UNIT_L = "22222222-2222-4222-8222-222222222222";
const GROUP_MAIN = "33333333-3333-4333-8333-333333333333";
const GROUP_SUB = "44444444-4444-4444-8444-444444444444";
const FIELD_OE = "55555555-5555-4555-8555-555555555555";
const PARTY_ID = "66666666-6666-4666-8666-666666666666";
const PRODUCT_ID = "77777777-7777-4777-8777-777777777777";

const groups: InventoryProductGroupRow[] = [
  {
    id: GROUP_MAIN,
    parent_id: null,
    name: "Oryginalne",
    description: null,
    color: null,
    sort_order: 0,
    settings: { default_product_type: "stocked", default_unit_id: UNIT_SZT },
    fields: [{ field_id: FIELD_OE, is_required: true, sort_order: 0 }],
    product_count: 41,
  },
  {
    id: GROUP_SUB,
    parent_id: GROUP_MAIN,
    name: "z VGP",
    description: null,
    color: null,
    sort_order: 0,
    settings: { require_supplier: true },
    fields: [],
    product_count: 3,
  },
];

function renderForm(
  props: Partial<React.ComponentProps<typeof InventoryProductCreateClient>> = {}
) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale="pl" messages={pl}>
        <InventoryProductCreateClient
          units={[
            { id: UNIT_SZT, code: "szt", name: "sztuka" },
            { id: UNIT_L, code: "l", name: "litr" },
          ]}
          optionGroups={[]}
          locations={[{ id: "loc-1", name: "Regał szyby", code: "R-04-B" }]}
          tags={[]}
          customFields={[
            {
              id: FIELD_OE,
              entity_type: "product",
              name: "Numer OE",
              field_key: "oe",
              field_type: "text",
              is_required: false,
              options: [],
              display_order: 0,
            },
          ]}
          brands={[]}
          manufacturers={[]}
          skuTemplates={[]}
          taxRates={[
            { id: "vat-23", name: "23%", code: "23", rate_percent: 23, is_default: true },
            { id: "vat-8", name: "8%", code: "8", rate_percent: 8, is_default: false },
          ]}
          groups={groups}
          initialGroupId={null}
          askForGroup
          canUseCrm
          canCreateCrmParty
          {...props}
        />
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  checkSkus.mockResolvedValue({ success: true, data: [] });
  createProduct.mockResolvedValue({
    success: true,
    data: { product_id: PRODUCT_ID, variant_ids: ["v1"], sku: "5E3845011", warnings: [] },
  });
});

describe("InventoryProductCreateClient", () => {
  it("asks for a group first; the subgroup fills in the unit and its fields and requires a supplier", async () => {
    renderForm();

    const dialog = await screen.findByRole("dialog", { name: "Nowy produkt" });
    expect(within(dialog).getByText("Oryginalne / z VGP")).toBeInTheDocument();
    fireEvent.click(within(dialog).getByText("Oryginalne / z VGP"));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.getByLabelText(/^Jednostka/, { selector: "#field-unit" })).toHaveValue(UNIT_SZT);
    expect(screen.getByRole("radio", { name: "Magazynowy" })).toHaveAttribute(
      "aria-checked",
      "true"
    );
    expect(screen.getByText(/Numer OE/)).toBeInTheDocument();
    expect(screen.getByText(/szt, 1 pole, wymaga dostawcy/)).toBeInTheDocument();
    expect(
      screen.getByText(
        "Grupa „Oryginalne / z VGP” wymaga dostawcy. Wybierz go z CRM albo dodaj nowego."
      )
    ).toBeInTheDocument();
  });

  it("lists every missing field, does not save, and saves once they are filled in", async () => {
    renderForm({ initialGroupId: GROUP_SUB });

    fireEvent.click(screen.getAllByRole("button", { name: "Zapisz produkt" })[0]);

    const alert = await screen.findByRole("alert");
    expect(within(alert).getByText("Nie zapisano produktu. Popraw 4 pola.")).toBeInTheDocument();
    expect(
      within(alert).getByRole("button", { name: "Wpisz nazwę produktu." })
    ).toBeInTheDocument();
    expect(within(alert).getByRole("button", { name: "Wpisz SKU." })).toBeInTheDocument();
    expect(
      within(alert).getByRole("button", { name: "Uzupełnij pole Numer OE." })
    ).toBeInTheDocument();
    expect(
      within(alert).getByRole("button", { name: "Grupa „Oryginalne / z VGP” wymaga dostawcy." })
    ).toBeInTheDocument();
    expect(screen.getByLabelText(/^Nazwa/)).toHaveAttribute("aria-invalid", "true");
    expect(createProduct).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText(/^Nazwa/), { target: { value: "Szyba czołowa" } });
    fireEvent.change(screen.getByLabelText(/^SKU/), { target: { value: "5E3845011" } });
    fireEvent.change(document.querySelector(`[name="custom_field_${FIELD_OE}"]`)!, {
      target: { value: "5E3 845 011 A" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Wybierz z CRM" }));
    fireEvent.click(screen.getAllByRole("button", { name: "Zapisz produkt" })[0]);

    await waitFor(() => expect(createProduct).toHaveBeenCalledTimes(1));
    expect(createProduct).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "Szyba czołowa",
        sku: "5E3845011",
        product_type: "stocked",
        base_unit_id: UNIT_SZT,
        group_id: GROUP_SUB,
        tax_rate_percent: 23,
        suppliers: [expect.objectContaining({ party_id: PARTY_ID, is_primary: true })],
        custom_fields: [
          expect.objectContaining({ field_id: FIELD_OE, value_text: "5E3 845 011 A" }),
        ],
      })
    );
    await waitFor(() =>
      expect(push).toHaveBeenCalledWith({
        pathname: "/dashboard/warehouse/items/[productId]",
        params: { productId: PRODUCT_ID },
      })
    );
    expect(toastFns.success).toHaveBeenCalledWith("Zapisano produkt Szyba czołowa.");
  });

  it("saves a service without stock and a tracked product by serial number", async () => {
    renderForm({ askForGroup: false });

    fireEvent.change(screen.getByLabelText(/^Nazwa/), { target: { value: "Wymiana szyby" } });
    fireEvent.change(screen.getByLabelText(/^SKU/), { target: { value: "USL-1" } });
    fireEvent.change(screen.getByLabelText(/^Jednostka/, { selector: "#field-unit" }), {
      target: { value: UNIT_SZT },
    });
    fireEvent.click(screen.getByRole("radio", { name: "Magazynowy" }));
    fireEvent.click(screen.getByRole("radio", { name: "Numery seryjne" }));
    fireEvent.click(screen.getAllByRole("button", { name: "Zapisz produkt" })[0]);
    await waitFor(() => expect(createProduct).toHaveBeenCalledTimes(1));
    expect(createProduct.mock.calls[0][0]).toMatchObject({
      product_type: "serialized",
      track_inventory: true,
      group_id: null,
    });

    fireEvent.click(screen.getByRole("radio", { name: "Usługa" }));
    expect(screen.queryByRole("radio", { name: "Numery seryjne" })).not.toBeInTheDocument();
    expect(screen.queryByText("Lokalizacja na stan początkowy")).not.toBeInTheDocument();
  });

  it("shows the gross price, margin and markup from the net prices and the VAT rate", () => {
    renderForm({ askForGroup: false });

    fireEvent.change(screen.getByLabelText("Cena zakupu netto"), { target: { value: "412" } });
    fireEvent.change(screen.getByLabelText("Cena sprzedaży netto"), { target: { value: "589" } });

    expect(screen.getByLabelText("Cena brutto")).toHaveValue("724,47");
    expect(screen.getByText("30,1%")).toBeInTheDocument();
    expect(screen.getByText("43,0%")).toBeInTheDocument();
    expect(screen.getByText("177,00 zł")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("radio", { name: "8%" }));
    expect(screen.getByLabelText("Cena brutto")).toHaveValue("636,12");
  });

  it("says when the SKU is taken by another product", async () => {
    checkSkus.mockResolvedValue({
      success: true,
      data: [
        {
          sku: "5E3845011ANVB",
          product_id: "p-9",
          product_name: "Szyba czołowa z okienkiem",
          variant_id: "v",
          variant_name: "",
        },
      ],
    });
    renderForm({ askForGroup: false });

    fireEvent.change(screen.getByLabelText(/^Nazwa/), { target: { value: "Szyba" } });
    fireEvent.change(screen.getByLabelText(/^SKU/), { target: { value: "5e3845011anvb" } });
    fireEvent.change(screen.getByLabelText(/^Jednostka/, { selector: "#field-unit" }), {
      target: { value: UNIT_SZT },
    });
    fireEvent.click(screen.getAllByRole("button", { name: "Zapisz produkt" })[0]);

    expect(
      await screen.findAllByText(/Ten SKU ma już produkt Szyba czołowa z okienkiem/)
    ).not.toHaveLength(0);
    expect(createProduct).not.toHaveBeenCalled();
  });

  it("adds a new supplier to CRM from the form", async () => {
    createParty.mockResolvedValue({
      success: true,
      data: { id: "party-new", counterparty_number: 995, display_name: "SV Hurt Części" },
    });
    renderForm({ askForGroup: false });

    fireEvent.click(screen.getByText("Dostawcy", { selector: "summary span" }));
    fireEvent.click(screen.getByRole("button", { name: "Nowy dostawca" }));
    fireEvent.change(screen.getByLabelText(/^Nazwa\*?$/, { selector: "#field-party-name" }), {
      target: { value: "SV Hurt Części" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Dodaj do CRM" }));

    await waitFor(() =>
      expect(createParty).toHaveBeenCalledWith(
        expect.objectContaining({ display_name: "SV Hurt Części", roles: ["supplier"] })
      )
    );
    expect(
      await screen.findByRole("radio", { name: "SV Hurt Części jako główny dostawca" })
    ).toBeChecked();
    expect(toastFns.success).toHaveBeenCalledWith("Dodano do CRM: 995 SV Hurt Części.");
  });

  it("shows the short path first and keeps the rest under Więcej szczegółów", () => {
    window.localStorage.removeItem("ambra.productForm.moreDetails");
    renderForm({ askForGroup: false });
    const more = document.getElementById("product-more-details")!;
    const toggle = screen.getByRole("button", { name: /Więcej szczegółów/ });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(more).toHaveClass("hidden");
    expect(more).toContainElement(document.getElementById("section-photos"));
    expect(more).toContainElement(document.getElementById("section-dimensions"));
    expect(more).not.toContainElement(document.getElementById("section-prices"));
    expect(more).not.toContainElement(document.getElementById("section-codes"));

    fireEvent.click(toggle);
    expect(more).not.toHaveClass("hidden");
    expect(screen.getByRole("button", { name: /Mniej szczegółów/ })).toHaveAttribute(
      "aria-expanded",
      "true"
    );
    expect(window.localStorage.getItem("ambra.productForm.moreDetails")).toBe("1");
  });

  it("starts from a copied product with an empty SKU", () => {
    renderForm({
      askForGroup: false,
      copy: {
        sourceName: "Szyba czołowa",
        name: "Szyba czołowa (kopia)",
        productType: "stocked",
        unitId: UNIT_SZT,
        groupId: null,
        tags: ["szyby"],
        taxRatePercent: 8,
        brandName: "Pilkington",
        manufacturerName: null,
        description: null,
        returnable: false,
        lengthValue: 120,
        widthValue: null,
        heightValue: null,
        dimensionUnit: "cm",
        weightValue: null,
        weightUnit: "kg",
        salesAccount: null,
        purchaseAccount: null,
        purchasePrice: 410,
        salesPrice: 589.9,
        attributes: [],
      },
    });
    expect(
      screen.getByText("Kopia produktu Szyba czołowa. Dane są przepisane, SKU i EAN wpisz nowe.")
    ).toBeVisible();
    expect(screen.getByLabelText(/^Nazwa/)).toHaveValue("Szyba czołowa (kopia)");
    expect(screen.getByLabelText(/^SKU/)).toHaveValue("");
    expect(screen.getByLabelText("Cena sprzedaży netto")).toHaveValue("589,9");
    expect(document.querySelector<HTMLInputElement>("input[name=brand_name]")!.value).toBe(
      "Pilkington"
    );
    expect(document.querySelector<HTMLInputElement>("input[name=length_value]")!.value).toBe("120");
    // A copy brings the folded data along, so it shows it.
    expect(document.getElementById("product-more-details")).not.toHaveClass("hidden");
  });
});
