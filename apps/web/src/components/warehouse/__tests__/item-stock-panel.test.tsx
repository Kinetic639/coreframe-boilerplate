/**
 * @vitest-environment jsdom
 *
 * Item panel of the products list: stock per location with R / B behind it,
 * loaded on the client, an explicit error when it cannot be read, and a
 * reload after a reservation / block operation.
 */
import { render, screen, waitFor, act, fireEvent } from "@testing-library/react";
import { beforeEach, describe, it, expect, vi } from "vitest";

const h = vi.hoisted(() => ({ load: vi.fn() }));

vi.mock("next-intl", () => ({
  useLocale: () => "pl",
  useTranslations: () => {
    const t = (key: string, values?: Record<string, unknown>) =>
      values ? `${key}:${JSON.stringify(values)}` : key;
    t.has = () => true;
    t.raw = () => ({});
    return t;
  },
}));
vi.mock("react-toastify", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
}));
vi.mock("@/lib/warehouse/item-stock-client", () => ({
  fetchItemStockBreakdown: (...a: unknown[]) => h.load(...a),
}));
vi.mock("@/lib/stores/v2/app-store", () => ({
  useAppStoreV2: (select: (s: { activeOrgId: string; activeBranchId: string }) => unknown) =>
    select({ activeOrgId: "org", activeBranchId: "br" }),
}));
vi.mock("@/app/actions/warehouse/reservations", () => ({}));
vi.mock("@/app/actions/warehouse/blocks", () => ({}));
vi.mock("@/hooks/queries/warehouse", () => ({ useWarehouseLocationsQuery: () => ({ data: [] }) }));

import { ItemStockPanel } from "../item-stock-panel";
import { STOCK_CHANGED_EVENT } from "../stock-commitments";

/** The panel opens on the magazyn view; the location table is one click away. */
async function openLocations() {
  fireEvent.click(await screen.findByTestId("stock-view-locations"));
}

const row = {
  id: "b1",
  variant_id: "v1",
  sku: "5Q09191339B9",
  product_name: "Pierścień",
  location_id: "prz",
  location_name: "Strefa przyjęć",
  location_code: "PRZ",
  on_hand_quantity: 12,
  available_quantity: 0,
  reserved_total_quantity: 12,
  blocked_quantity: 0,
  unit_code: "szt",
  average_unit_cost: 1,
  total_value: 12,
  currency: "PLN",
  last_movement_id: null,
  last_movement_number: null,
  last_movement_at: null,
  updated_at: "2026-10-16T10:00:00Z",
};

beforeEach(() => {
  h.load.mockReset();
});

describe("ItemStockPanel", () => {
  it("loads the item's stock per location for the product", async () => {
    h.load.mockResolvedValue({
      success: true,
      data: { branchId: "br", canOperate: false, rows: [row], reservations: [], blocks: [] },
    });
    render(<ItemStockPanel productId="p1" showSku={false} />);
    await openLocations();
    expect(await screen.findByTestId("stock-location-row")).toBeTruthy();
    expect(h.load).toHaveBeenCalledWith({
      productId: "p1",
      organizationId: "org",
      branchId: "br",
    });
  });

  it("says when the stock cannot be read (never 'not in any location')", async () => {
    h.load.mockResolvedValue({ success: false, error: "failed" });
    render(<ItemStockPanel productId="p1" showSku={false} />);
    expect((await screen.findByTestId("item-stock-panel-error")).textContent).toContain(
      "pages.loadError"
    );
  });

  it("ends a call that throws in the error state, with a retry (never an endless spinner)", async () => {
    h.load.mockRejectedValueOnce(new Error("network"));
    h.load.mockResolvedValue({
      success: true,
      data: { branchId: "br", canOperate: false, rows: [row], reservations: [], blocks: [] },
    });
    render(<ItemStockPanel productId="p1" showSku={false} />);
    const error = await screen.findByTestId("item-stock-panel-error");
    expect(error.textContent).toContain("pages.loadError");
    act(() => {
      error.querySelector("button")!.click();
    });
    await openLocations();
    expect(await screen.findByTestId("stock-location-row")).toBeTruthy();
    expect(h.load).toHaveBeenCalledTimes(2);
  });

  it("reloads after a reservation / block operation", async () => {
    h.load.mockResolvedValue({
      success: true,
      data: { branchId: "br", canOperate: false, rows: [row], reservations: [], blocks: [] },
    });
    render(<ItemStockPanel productId="p1" showSku={false} />);
    await openLocations();
    await screen.findByTestId("stock-location-row");
    act(() => {
      window.dispatchEvent(new Event(STOCK_CHANGED_EVENT));
    });
    await waitFor(() => expect(h.load).toHaveBeenCalledTimes(2));
  });

  it("opens on stock per magazyn with reserved and free pieces", async () => {
    h.load.mockResolvedValue({
      success: true,
      data: {
        branchId: "br",
        canOperate: false,
        rows: [row],
        reservations: [],
        blocks: [],
        warehouses: [
          {
            variantId: "v1",
            sku: null,
            rows: [
              {
                warehouseId: "w1",
                warehouseCode: "115",
                warehouseName: null,
                unitCode: "11",
                unitName: null,
                quantity: 5,
                reserved: 2,
              },
            ],
            withoutWarehouse: 7,
            withoutWarehouseReserved: 0,
          },
        ],
      },
    });
    render(<ItemStockPanel productId="p1" showSku={false} />);
    const wh = await screen.findByTestId("warehouse-stock-row");
    expect(wh.textContent).toContain("115");
    expect(wh.textContent).toContain("5");
    expect(wh.textContent).toContain("3");
    expect(screen.getByTestId("warehouse-stock-without").textContent).toContain("7");
    expect(screen.queryByTestId("stock-location-row")).toBeNull();
  });
});
