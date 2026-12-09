/**
 * @vitest-environment jsdom
 *
 * Zakładka Dostępność: the product on every branch, your own branch first,
 * with its magazyny under each branch.
 */
import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ action: vi.fn() }));

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string) => key,
}));
vi.mock("@/app/actions/warehouse/inventory", () => ({
  getProductAvailabilityAction: (...a: unknown[]) => h.action(...a),
}));
vi.mock("@/lib/stores/v2/app-store", () => ({
  useAppStoreV2: (select: (s: { activeBranchId: string }) => unknown) =>
    select({ activeBranchId: "b2" }),
}));

import { ProductAvailability } from "../product-availability";

function renderIt() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ProductAvailability productId="p1" unit="szt" />
    </QueryClientProvider>
  );
}

describe("ProductAvailability", () => {
  it("lists every branch, the active one first, with its magazyny", async () => {
    h.action.mockResolvedValue({
      success: true,
      data: [
        {
          branchId: "b1",
          branchName: "Gdańsk",
          onHand: 4,
          available: 3,
          reserved: 1,
          blocked: 0,
          warehouses: [
            {
              warehouseId: "w1",
              warehouseCode: "115",
              warehouseName: null,
              unitCode: "11",
              onHand: 4,
              reserved: 1,
              available: 3,
            },
          ],
          withoutWarehouse: 0,
        },
        {
          branchId: "b2",
          branchName: "Wrocław",
          onHand: 1,
          available: 0,
          reserved: 1,
          blocked: 0,
          warehouses: [],
          withoutWarehouse: 1,
        },
      ],
    });
    renderIt();
    const branches = await screen.findAllByTestId("availability-branch");
    expect(branches.map((b) => b.textContent)).toEqual([
      expect.stringContaining("Wrocław"),
      expect.stringContaining("Gdańsk"),
    ]);
    expect(branches[0].textContent).toContain("yours");
    expect(screen.getByTestId("availability-warehouse").textContent).toContain("115");
    expect(h.action).toHaveBeenCalledWith({ productId: "p1" });
  });

  it("says when no branch holds the part", async () => {
    h.action.mockResolvedValue({ success: true, data: [] });
    renderIt();
    expect(await screen.findByTestId("availability-empty")).toBeTruthy();
  });

  it("shows a load error with a retry", async () => {
    h.action.mockResolvedValue({ success: false, error: "No access" });
    renderIt();
    expect((await screen.findByTestId("availability-error")).textContent).toContain("loadError");
  });
});
