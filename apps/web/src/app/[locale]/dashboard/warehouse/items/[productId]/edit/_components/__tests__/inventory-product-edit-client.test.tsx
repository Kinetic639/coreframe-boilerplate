import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import pl from "../../../../../../../../../../messages/pl.json";
import type { InventoryProductDetail } from "@/lib/warehouse/inventory-types";

const {
  saveProduct,
  updateVariant,
  setGroup,
  refresh,
  push,
  toastFns,
  uploadImage,
  registerImage,
  generateVariants,
  updateOptions,
  addCode,
  appPush,
  search,
} = vi.hoisted(() => ({
  addCode: vi.fn(),
  appPush: vi.fn(),
  search: { value: "" },
  generateVariants: vi.fn(),
  updateOptions: vi.fn(),
  uploadImage: vi.fn(),
  registerImage: vi.fn(),
  saveProduct: vi.fn(),
  updateVariant: vi.fn(),
  setGroup: vi.fn(),
  refresh: vi.fn(),
  push: vi.fn(),
  toastFns: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}));

// Real translations: the global setup stubs next-intl to echo keys.
vi.unmock("next-intl");
vi.mock("@/app/actions/warehouse/inventory", () => ({
  createInventoryBrandAction: vi.fn(),
  createInventoryManufacturerAction: vi.fn(),
  updateInventoryVariantAction: updateVariant,
  addInventoryVariantCodeAction: addCode,
  removeInventoryVariantCodeAction: vi.fn(),
  updateInventoryVariantOptionsAction: updateOptions,
  generateInventoryVariantsAction: generateVariants,
  saveInventoryProductAction: saveProduct,
  updateInventoryProductImagesAction: vi.fn(),
  registerInventoryItemImageAction: registerImage,
  setProductGroupAction: setGroup,
}));
vi.mock("@/lib/media/inventory-image-direct-upload", () => ({
  uploadInventoryImage: uploadImage,
}));
vi.mock("@/lib/stores/v2/app-store", () => ({
  useAppStoreV2: (select: (state: { activeOrgId: string }) => unknown) =>
    select({ activeOrgId: "org-1" }),
}));
vi.mock("@/i18n/navigation", () => ({
  Link: ({ children, href: _href, ...props }: { children: React.ReactNode; href: unknown }) => (
    <a {...props}>{children}</a>
  ),
  useRouter: () => ({ refresh, push }),
}));
vi.mock("react-toastify", () => ({ toast: toastFns }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: appPush, refresh: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  useSearchParams: () => new URLSearchParams(search.value),
}));
vi.mock("../crm-item-suppliers-panel", () => ({
  CrmItemSuppliersPanel: () => <div>Dostawcy z CRM</div>,
}));
vi.mock("../../../../_components/inventory-rich-text", () => ({
  InventoryRichTextFormField: ({ name, label }: { name: string; label: string }) => (
    <textarea name={name} aria-label={label} />
  ),
}));
vi.mock("@/components/warehouse/inventory-image", () => ({
  InventoryImage: () => null,
}));

import { InventoryProductEditClient } from "../inventory-product-edit-client";

const UNIT_ID = "11111111-1111-4111-8111-111111111111";

function product(overrides: Partial<InventoryProductDetail> = {}): InventoryProductDetail {
  return {
    id: "p-1",
    row_id: "p-1",
    name: "Zestaw naprawczy",
    sku: "ZN-1",
    product_type: "bundle",
    status: "active",
    thumbnail_url: null,
    variant_count: 1,
    on_hand_quantity: 0,
    available_quantity: 0,
    reserved_total_quantity: 0,
    blocked_quantity: 0,
    unit_code: "szt",
    updated_at: "2026-11-30T00:00:00Z",
    sales_account_code: null,
    purchase_account_code: null,
    tax_code: "VAT7",
    tax_rate_percent: 7,
    tags: [],
    custom_field_values: {},
    description: null,
    base_unit_id: UNIT_ID,
    default_variant_id: "v-1",
    returnable: true,
    brand_name: null,
    manufacturer_name: null,
    length_value: null,
    width_value: null,
    height_value: null,
    dimension_unit: null,
    weight_value: null,
    weight_unit: null,
    sales_description: "stary opis sprzedaży",
    purchase_description: null,
    preferred_supplier_id: "old-supplier",
    group_id: null,
    images: [],
    unit_conversions: [],
    variants: [
      {
        id: "v-1",
        sku: "ZN-1",
        name: "Zestaw naprawczy",
        status: "active",
        barcode: null,
        purchase_price: null,
        sales_price: null,
        price_currency: "PLN",
        reorder_point: null,
        default_supplier_id: null,
        option_values: [],
        images: [],
        is_default: true,
      },
    ],
    ...overrides,
  } as unknown as InventoryProductDetail;
}

function renderEdit(item = product()) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale="pl" messages={pl}>
        <InventoryProductEditClient
          product={item}
          units={[{ id: UNIT_ID, code: "szt", name: "sztuka" }]}
          brands={[]}
          manufacturers={[]}
          taxRates={[
            { id: "vat-23", name: "23%", code: "23", rate_percent: 23, is_default: true } as never,
          ]}
          customFields={[]}
          groups={[]}
          canUseCrm
        />
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  search.value = "";
  // jsdom has no scrolling; the form scrolls to the first problem.
  Element.prototype.scrollIntoView = vi.fn();
  saveProduct.mockResolvedValue({ success: true, data: { id: "p-1" } });
  updateVariant.mockResolvedValue({ success: true, data: { id: "v-1" } });
  setGroup.mockResolvedValue({ success: true, data: null });
  generateVariants.mockResolvedValue({ success: true, data: { variant_ids: ["v-new"] } });
  updateOptions.mockResolvedValue({ success: true, data: { variant_id: "v-new" } });
});

const save = () =>
  fireEvent.click(document.querySelector<HTMLButtonElement>("button[type=submit]")!);

describe("InventoryProductEditClient", () => {
  it("keeps a type, VAT, old descriptions and the old supplier it does not show when saving", async () => {
    renderEdit();

    save();

    await waitFor(() => expect(saveProduct).toHaveBeenCalledTimes(1));
    expect(saveProduct.mock.calls[0][0]).toMatchObject({
      product_type: "bundle",
      tax_code: "VAT7",
      tax_rate_percent: 7,
      sales_description: "stary opis sprzedaży",
      preferred_supplier_id: "old-supplier",
    });
    expect(toastFns.success).toHaveBeenCalled();
    expect(updateVariant).not.toHaveBeenCalled();
    expect(push).toHaveBeenCalled();
  });

  it("saves SKU and prices of a product without variants with the same button", async () => {
    renderEdit(product({ product_type: "stocked" }));

    fireEvent.change(screen.getByLabelText(/^SKU/), { target: { value: "ZN-2" } });
    fireEvent.change(screen.getByLabelText("Cena sprzedaży netto"), {
      target: { value: "120,50" },
    });
    save();

    await waitFor(() => expect(updateVariant).toHaveBeenCalledTimes(1));
    expect(saveProduct).toHaveBeenCalledTimes(1);
    expect(updateVariant.mock.calls[0][0]).toMatchObject({
      variant_id: "v-1",
      sku: "ZN-2",
      sales_price: 120.5,
    });
  });

  it("does not save without a name and points to the field", async () => {
    renderEdit(product({ product_type: "stocked" }));

    fireEvent.change(screen.getByLabelText(/^Nazwa/), { target: { value: " " } });
    save();

    expect(await screen.findAllByText("Wpisz nazwę produktu.")).not.toHaveLength(0);
    expect(saveProduct).not.toHaveBeenCalled();
  });

  it("saves Typ and Śledzenie as the stored type and the picked VAT rate", async () => {
    renderEdit(product({ product_type: "stocked" }));

    expect(screen.getByRole("radio", { name: "Magazynowy" })).toHaveAttribute(
      "aria-checked",
      "true"
    );
    fireEvent.click(screen.getByRole("radio", { name: "Partie" }));
    fireEvent.click(screen.getByRole("radio", { name: "23%" }));
    save();

    await waitFor(() => expect(saveProduct).toHaveBeenCalledTimes(1));
    expect(saveProduct.mock.calls[0][0]).toMatchObject({
      product_type: "lot_tracked",
      tax_code: "23",
      tax_rate_percent: 23,
    });
  });

  it("shows a serialized product as Magazynowy with serial numbers, and hides Śledzenie for a service", () => {
    renderEdit(product({ product_type: "serialized" }));

    expect(screen.getByRole("radio", { name: "Numery seryjne" })).toHaveAttribute(
      "aria-checked",
      "true"
    );
    fireEvent.click(screen.getByRole("radio", { name: "Usługa" }));
    expect(screen.queryByRole("radio", { name: "Numery seryjne" })).not.toBeInTheDocument();
  });

  it("shows a photo with its progress at once and records it once it is sent", async () => {
    let finish: (value: { storagePath: string; fileName: string }) => void = () => {};
    let report: (fraction: number) => void = () => {};
    uploadImage.mockImplementation(
      ({ onProgress }: { onProgress: (fraction: number) => void }) =>
        new Promise((resolve) => {
          report = onProgress;
          finish = resolve;
        })
    );
    registerImage.mockResolvedValue({
      success: true,
      data: {
        id: "img-1",
        storage_path: "org-1/uploads/u/a.webp",
        public_url: "https://cdn/a.webp",
        file_name: "a.jpg",
        content_type: "image/webp",
        file_size: 10,
      },
    });
    URL.createObjectURL = vi.fn(() => "blob:preview");
    renderEdit();

    const input = document.querySelector<HTMLInputElement>("#section-photos input[type=file]")!;
    fireEvent.change(input, {
      target: { files: [new File(["x"], "a.jpg", { type: "image/jpeg" })] },
    });

    // The photo is there right away, with a progress bar.
    const tile = await screen.findByTestId("photo-upload");
    expect(tile.querySelector("img")).toHaveAttribute("src", "blob:preview");
    await waitFor(() => expect(uploadImage).toHaveBeenCalled());
    report(0.4);
    await waitFor(() =>
      expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "40")
    );

    finish({ storagePath: "org-1/uploads/u/a.webp", fileName: "a.jpg" });
    await waitFor(() =>
      expect(registerImage).toHaveBeenCalledWith({
        product_id: "p-1",
        variant_id: null,
        storage_path: "org-1/uploads/u/a.webp",
        file_name: "a.jpg",
        is_primary: true,
      })
    );
    await waitFor(() => expect(screen.queryByTestId("photo-upload")).not.toBeInTheDocument());
  });

  it("turns a simple product into one with variants, keeping its own variant first", async () => {
    renderEdit(product({ product_type: "stocked" }));

    fireEvent.click(screen.getByTestId("product-convert-to-variants"));
    expect(screen.getByTestId("product-add-variant")).toBeInTheDocument();
    // The SKU of the product moves into the table, on its own variant.
    expect(screen.getByLabelText("SKU wariantu Zestaw naprawczy")).toHaveValue("ZN-1");

    fireEvent.change(screen.getByLabelText("Atrybuty wariantu Zestaw naprawczy"), {
      target: { value: "Kolor: Czarny" },
    });
    fireEvent.change(screen.getByLabelText("Nazwa wariantu Nowy wariant 1"), {
      target: { value: "Zielony" },
    });
    fireEvent.change(screen.getByLabelText("SKU wariantu Nowy wariant 1"), {
      target: { value: "ZN-1-ZIE" },
    });
    fireEvent.change(screen.getByLabelText("Atrybuty wariantu Nowy wariant 1"), {
      target: { value: "Kolor: Zielony" },
    });
    save();

    await waitFor(() => expect(generateVariants).toHaveBeenCalledTimes(1));
    expect(generateVariants.mock.calls[0][0]).toMatchObject({
      product_id: "p-1",
      variants: [{ sku: "ZN-1-ZIE", name: "Zielony" }],
    });
    await waitFor(() => expect(updateOptions).toHaveBeenCalledTimes(2));
    expect(updateOptions).toHaveBeenCalledWith({
      variant_id: "v-1",
      options: [{ name: "Kolor", value: "Czarny" }],
    });
    expect(updateOptions).toHaveBeenCalledWith({
      variant_id: "v-new",
      options: [{ name: "Kolor", value: "Zielony" }],
    });
    expect(push).toHaveBeenCalled();
  });

  it("goes back to a simple product when the change is cancelled", () => {
    renderEdit(product({ product_type: "stocked" }));

    fireEvent.click(screen.getByTestId("product-convert-to-variants"));
    fireEvent.click(screen.getByRole("button", { name: "Zostaw jako towar bez wariantów" }));

    expect(screen.queryByTestId("product-add-variant")).not.toBeInTheDocument();
    expect(screen.getByLabelText(/^SKU/)).toHaveValue("ZN-1");
  });

  it("adds variants to a product that has them and asks for the SKU of each", async () => {
    const base = product().variants[0];
    renderEdit(
      product({
        product_type: "stocked",
        variant_count: 2,
        variants: [
          { ...base, id: "v-1", sku: "ZN-S", name: "S" },
          { ...base, id: "v-2", sku: "ZN-M", name: "M", is_default: false },
        ] as never,
      })
    );

    fireEvent.click(screen.getByTestId("product-add-variant"));
    expect(screen.getAllByTestId("product-new-variant-row")).toHaveLength(1);
    save();

    expect(await screen.findAllByText("Podaj SKU nowego wariantu 1.")).not.toHaveLength(0);
    expect(saveProduct).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("SKU wariantu Nowy wariant 1"), {
      target: { value: "zn-m" },
    });
    save();
    expect(await screen.findAllByText(/SKU ZN-M występuje w kilku wariantach/)).not.toHaveLength(0);

    fireEvent.change(screen.getByLabelText("SKU wariantu Nowy wariant 1"), {
      target: { value: "ZN-L" },
    });
    save();

    await waitFor(() => expect(generateVariants).toHaveBeenCalledTimes(1));
    // No name given: the SKU names the variant.
    expect(generateVariants.mock.calls[0][0].variants[0]).toMatchObject({
      sku: "ZN-L",
      name: "ZN-L",
    });
    expect(updateOptions).not.toHaveBeenCalled();
  });

  it("shows the unsaved-changes bar once something changes, and Odrzuć starts over", () => {
    renderEdit();
    expect(screen.queryByRole("region", { name: "Niezapisane zmiany" })).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/^Nazwa/), { target: { value: "Inna nazwa" } });
    const bar = screen.getByRole("region", { name: "Niezapisane zmiany" });
    expect(bar).toHaveTextContent("Niezapisane zmiany");

    fireEvent.click(screen.getByRole("button", { name: "Odrzuć" }));
    expect(screen.queryByRole("region", { name: "Niezapisane zmiany" })).not.toBeInTheDocument();
    expect(screen.getByLabelText(/^Nazwa/)).toHaveValue(product().name);
    expect(refresh).toHaveBeenCalled();
  });

  it("asks before a link takes the user away from unsaved changes", () => {
    renderEdit();
    fireEvent.change(screen.getByLabelText(/^Nazwa/), { target: { value: "Inna nazwa" } });
    const link = document.createElement("a");
    link.href = "/pl/dashboard/start";
    link.textContent = "Start";
    document.body.appendChild(link);
    fireEvent.click(link);
    expect(screen.getByRole("alertdialog")).toHaveTextContent("Wyjść bez zapisywania?");
    fireEvent.click(screen.getByRole("button", { name: "Wyjdź bez zapisu" }));
    expect(appPush).toHaveBeenCalledWith("/pl/dashboard/start");
    link.remove();
  });

  it("does not ask when nothing changed", () => {
    renderEdit();
    const link = document.createElement("a");
    link.href = "/pl/dashboard/start";
    // jsdom cannot navigate; the app's own link handler would.
    link.addEventListener("click", (event) => event.preventDefault());
    document.body.appendChild(link);
    fireEvent.click(link);
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    link.remove();
  });

  it("goes back to the list it was opened from after saving", async () => {
    search.value = "wroc=" + encodeURIComponent("/pl/dashboard/warehouse/items?selected=p-1");
    renderEdit(product({ product_type: "stocked" }));
    save();
    await waitFor(() =>
      expect(appPush).toHaveBeenCalledWith("/pl/dashboard/warehouse/items?selected=p-1")
    );
    expect(push).not.toHaveBeenCalled();
  });

  it("ignores a return address outside the app", async () => {
    search.value = "wroc=" + encodeURIComponent("//evil.example/x");
    renderEdit(product({ product_type: "stocked" }));
    save();
    await waitFor(() => expect(push).toHaveBeenCalled());
    expect(appPush).not.toHaveBeenCalled();
  });

  it("says Zapisano at the codes once another code is stored, without marking the form changed", async () => {
    addCode.mockResolvedValue({
      success: true,
      data: { id: "c-9", variant_id: "v-1", code: "OE-123", note: null },
    });
    renderEdit(product({ product_type: "stocked" }));
    fireEvent.change(screen.getByLabelText("Inne kody"), { target: { value: "OE-123" } });
    fireEvent.click(screen.getByRole("button", { name: "Dodaj" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Zapisano");
    expect(screen.queryByRole("region", { name: "Niezapisane zmiany" })).not.toBeInTheDocument();
  });
});
