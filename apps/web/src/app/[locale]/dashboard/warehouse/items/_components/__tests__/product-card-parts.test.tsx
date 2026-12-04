import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import pl from "../../../../../../../../messages/pl.json";

const { addCode, removeCode, refresh, toastFns } = vi.hoisted(() => ({
  addCode: vi.fn(),
  removeCode: vi.fn(),
  refresh: vi.fn(),
  toastFns: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

// Real translations: the global setup stubs next-intl to echo keys.
vi.unmock("next-intl");
vi.mock("@/app/actions/warehouse/inventory", () => ({
  addInventoryVariantCodeAction: addCode,
  removeInventoryVariantCodeAction: removeCode,
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
vi.mock("react-toastify", () => ({ toast: toastFns }));
vi.mock("@/components/warehouse/inventory-image", () => ({
  InventoryImage: ({ src, alt }: { src: string; alt?: string }) => (
    <img src={src} alt={alt ?? ""} />
  ),
}));

import { ProductGallery, productGalleryImages } from "../product-gallery";
import { ProductStockSummary } from "../product-stock-summary";
import { ProductCodesSection } from "../product-codes-section";

function wrap(node: React.ReactNode) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale="pl" messages={pl}>
        {node}
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
}

const IMAGES = [
  { id: "a", url: "https://img/a.jpg", alt: "Szyba 1" },
  { id: "b", url: "https://img/b.jpg", alt: "Szyba 2" },
  { id: "c", url: "https://img/c.jpg", alt: "Szyba 3" },
];

beforeEach(() => vi.clearAllMocks());

describe("ProductGallery", () => {
  it("opens all photos full screen and moves with buttons and arrow keys", async () => {
    wrap(<ProductGallery images={IMAGES} name="Szyba czołowa" />);

    fireEvent.click(
      screen.getByRole("button", { name: "Powiększ zdjęcia produktu Szyba czołowa" })
    );
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("1 / 3")).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole("button", { name: "Następne zdjęcie" }));
    expect(within(dialog).getByText("2 / 3")).toBeInTheDocument();

    fireEvent.keyDown(window, { key: "ArrowLeft" });
    fireEvent.keyDown(window, { key: "ArrowLeft" });
    expect(within(dialog).getByText("3 / 3")).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole("button", { name: "Zamknij galerię" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("opens the clicked thumbnail's photo full screen", async () => {
    wrap(<ProductGallery images={IMAGES} name="Szyba" />);

    const row = screen.getByRole("group", { name: "Zdjęcia produktu" });
    fireEvent.click(within(row).getByRole("button", { name: "Pokaż zdjęcie 2 z 3" }));

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("2 / 3")).toBeInTheDocument();
    expect(within(dialog).getByRole("img", { name: "Szyba 2" })).toBeInTheDocument();
  });

  it("zooms the photo full screen with the buttons", async () => {
    wrap(<ProductGallery images={IMAGES} name="Szyba" />);
    fireEvent.click(screen.getByRole("button", { name: "Powiększ zdjęcia produktu Szyba" }));
    const dialog = await screen.findByRole("dialog");

    expect(within(dialog).getByRole("button", { name: "Oddal" })).toBeDisabled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Przybliż" }));
    expect(within(dialog).getByRole("img", { name: "Szyba 1" }).style.transform).toContain(
      "scale(1.5)"
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Pokaż całe zdjęcie" }));
    expect(within(dialog).getByRole("img", { name: "Szyba 1" }).style.transform).toContain(
      "scale(1)"
    );
  });

  it("keeps four thumbnail places: free ones as outlines, the first one adds photos", () => {
    const { container } = wrap(
      <ProductGallery images={IMAGES.slice(0, 1)} name="Szyba" add={<a href="/edit">dodaj</a>} />
    );

    const row = screen.getByRole("group", { name: "Zdjęcia produktu" });
    expect(row.children).toHaveLength(4);
    expect(within(row).getByRole("link", { name: "dodaj" })).toBeInTheDocument();
    expect(container.querySelectorAll('[role="group"] > [aria-hidden="true"]')).toHaveLength(2);
  });

  it("shows how many more photos there are past four", () => {
    const many = Array.from({ length: 6 }, (_, i) => ({
      id: String(i),
      url: `https://img/${i}.jpg`,
      alt: `Zdjęcie ${i}`,
    }));
    wrap(<ProductGallery images={many} name="Szyba" />);

    const row = screen.getByRole("group", { name: "Zdjęcia produktu" });
    expect(row.children).toHaveLength(4);
    expect(within(row).getByRole("button", { name: "Jeszcze 3 zdjęcia" })).toHaveTextContent("+3");
  });

  it("shows a placeholder without photos", () => {
    wrap(<ProductGallery images={[]} name="Szyba" />);

    expect(screen.getByText("Brak zdjęć")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Powiększ/ })).not.toBeInTheDocument();
  });
});

describe("productGalleryImages", () => {
  it("keeps the product's own photos, primary first", () => {
    const images = productGalleryImages(
      [
        {
          id: "1",
          variant_id: null,
          public_url: "u1",
          storage_path: null,
          file_name: null,
          sort_order: 0,
          is_primary: false,
        },
        {
          id: "2",
          variant_id: "v",
          public_url: "u2",
          storage_path: null,
          file_name: null,
          sort_order: 1,
          is_primary: false,
        },
        {
          id: "3",
          variant_id: null,
          public_url: "u3",
          storage_path: null,
          file_name: "box.jpg",
          sort_order: 2,
          is_primary: true,
        },
      ],
      "Szyba"
    );

    expect(images.map((image) => image.id)).toEqual(["3", "1"]);
    expect(images[0].alt).toBe("Szyba: box.jpg");
  });
});

describe("ProductStockSummary", () => {
  it("shows on hand split into available, reserved and blocked", () => {
    wrap(
      <ProductStockSummary
        onHand={6}
        available={3}
        reserved={2}
        blocked={1}
        unit="szt"
        labels={{
          onHand: "Na stanie",
          available: "Dostępne",
          reserved: "Zarezerwowane",
          blocked: "Zablokowane",
        }}
      />
    );

    expect(screen.getByText("Na stanie").previousSibling).toHaveTextContent("6szt");
    expect(screen.getByText("Zarezerwowane").previousSibling).toHaveTextContent("2");
  });
});

describe("ProductCodesSection", () => {
  const variants = [
    { id: "v1", sku: "5E3845011ANVB", name: "Szyba", barcode: "5901234123457", is_default: true },
  ];

  it("lists SKU, EAN and other codes", () => {
    wrap(
      <ProductCodesSection
        productId="p1"
        sku="5E3845011ANVB"
        variants={variants}
        codes={[{ id: "c1", variant_id: "v1", code: "5E3 845 011 A", note: null, created_at: "" }]}
        canManage={false}
      />
    );

    expect(screen.getByText("5E3845011ANVB")).toBeInTheDocument();
    expect(screen.getByText("5901234123457")).toBeInTheDocument();
    expect(screen.getByText("5E3 845 011 A")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Dodaj inny kod" })).not.toBeInTheDocument();
  });

  it("adds a code and shows the reason when it is refused", async () => {
    addCode.mockResolvedValueOnce({
      success: false,
      error: "Kod AB-1 ma już produkt Klocki (AB1)",
    });
    addCode.mockResolvedValueOnce({
      success: true,
      data: { id: "c2", variant_id: "v1", code: "PIL-5E3845011A", note: null, created_at: "" },
    });
    wrap(
      <ProductCodesSection
        productId="p1"
        sku="5E3845011ANVB"
        variants={variants}
        codes={[]}
        canManage
      />
    );

    fireEvent.click(screen.getByRole("button", { name: "Dodaj inny kod" }));
    const input = screen.getByLabelText("Inny kod produktu");
    fireEvent.change(input, { target: { value: "AB-1" } });
    fireEvent.click(screen.getByRole("button", { name: "Dodaj" }));
    expect(await screen.findByText("Kod AB-1 ma już produkt Klocki (AB1)")).toBeInTheDocument();
    expect(input).toHaveAttribute("aria-invalid", "true");

    fireEvent.change(input, { target: { value: "PIL-5E3845011A" } });
    fireEvent.click(screen.getByRole("button", { name: "Dodaj" }));
    expect(await screen.findByText("PIL-5E3845011A")).toBeInTheDocument();
    expect(addCode).toHaveBeenLastCalledWith({
      product_id: "p1",
      variant_id: "v1",
      code: "PIL-5E3845011A",
    });
    expect(refresh).toHaveBeenCalled();
  });

  it("removes a code", async () => {
    removeCode.mockResolvedValue({ success: true, data: { id: "c1" } });
    wrap(
      <ProductCodesSection
        productId="p1"
        sku="5E3845011ANVB"
        variants={variants}
        codes={[{ id: "c1", variant_id: "v1", code: "OLD-1", note: null, created_at: "" }]}
        canManage
      />
    );

    fireEvent.click(screen.getByRole("button", { name: "Usuń kod OLD-1" }));

    await waitFor(() => expect(screen.queryByText("OLD-1")).not.toBeInTheDocument());
    expect(removeCode).toHaveBeenCalledWith({ product_id: "p1", code_id: "c1" });
  });
});
