/**
 * @vitest-environment jsdom
 *
 * Reservation and block tables on screens: what each row shows
 * (document, part, order, location, R in containers, reason, age), the
 * one-row-per-document lists and their search, one operation on several
 * ticked parts, and the D / R / B badges.
 */
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { describe, it, expect, vi } from "vitest";

vi.mock("next-intl", () => ({
  useTranslations: () => {
    const t = (key: string, values?: Record<string, unknown>) =>
      values ? `${key}:${JSON.stringify(values)}` : key;
    t.has = () => true;
    t.raw = (key: string) => ({ title: key, description: key, confirm: key, reservedNote: key });
    return t;
  },
}));
vi.mock("react-toastify", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
}));
vi.mock("@/app/actions/warehouse/reservations", () => ({
  findRepairOrderLinesNeedingAction: vi.fn(),
  releaseReservationLinesAction: vi.fn(),
  reserveForRepairOrderAction: vi.fn(),
  transferReservationAction: vi.fn(),
}));
vi.mock("@/app/actions/warehouse/blocks", () => ({
  blockStockAction: vi.fn(),
  issueBlockedStockAction: vi.fn(),
  moveBlockedStockAction: vi.fn(),
  unblockStockAction: vi.fn(),
}));
vi.mock("@/hooks/queries/warehouse", () => ({ useWarehouseLocationsQuery: () => ({ data: [] }) }));
const wh = vi.hoisted(() => ({
  units: [] as Array<{
    id: string;
    code: string;
    name: string | null;
    branchId: string;
    branchName: string | null;
    defaultWarehouseId: string | null;
    warehouses: Array<{ id: string; code: string; name: string | null }>;
  }>,
  stock: null as Record<string, number> | null,
}));
vi.mock("@/hooks/use-branch-warehouses", () => ({
  useDocumentUnits: () => wh.units,
  useWarehouseStock: (id: string | null) => (id ? wh.stock : null),
}));

import { BlockLinesTable, ReservationLinesTable, StockStates } from "../stock-commitments";
import type { ReservationLineView } from "@/server/services/inventory-reservations.service";
import { releaseReservationLinesAction } from "@/app/actions/warehouse/reservations";
import { issueBlockedStockAction, unblockStockAction } from "@/app/actions/warehouse/blocks";
import type { BlockLineView } from "@/server/services/inventory-blocks.service";

const reservation = (over: Partial<ReservationLineView> = {}): ReservationLineView => ({
  reservationLineId: "rl1",
  reservationId: "r1",
  reservationNumber: "REZ/2026/000100",
  repairOrderLineId: "rol1",
  variantId: "v1",
  locationId: "l1",
  openQuantity: 1,
  allocatedQuantity: 2,
  createdAt: new Date().toISOString(),
  sku: "7L6868243",
  productId: "p1",
  productName: "KLIP",
  unitCode: "szt",
  locationCode: "R-02",
  locationName: "Regał",
  locationPurpose: null,
  repairOrderId: "ro1",
  zlNumber: "ZL/175389/26/3112/BL",
  clientName: "COMPET",
  partName: "KLIP",
  ...over,
});

const block = (over: Partial<BlockLineView> = {}): BlockLineView => ({
  blockLineId: "bl1",
  blockId: "b1",
  blockNumber: "BLK/2026/000005",
  reasonCode: "supplier_complaint",
  description: "uszkodzone w transporcie",
  referenceType: null,
  referenceNumber: "HD-0087",
  variantId: "v1",
  locationId: "l9",
  openQuantity: 3,
  createdAt: new Date(Date.now() - 3 * 86_400_000).toISOString(),
  sku: "7L6868243",
  productId: "p1",
  productName: "KLIP",
  unitCode: "szt",
  locationCode: "REKL",
  locationName: "Reklamacje",
  ...over,
});

describe("ReservationLinesTable", () => {
  it("shows the document, part, order, location, total R and what is in a container", () => {
    render(<ReservationLinesTable lines={[reservation()]} canOperate />);
    const row = screen.getByTestId("reservation-line");
    expect(within(row).getByText("REZ/2026/000100")).toBeTruthy();
    expect(within(row).getByText("ZL/175389/26/3112/BL")).toBeTruthy();
    expect(within(row).getByText("R-02 · Regał")).toBeTruthy();
    expect(row.textContent).toContain("3 szt");
    expect(row.textContent).toContain('reservations.inContainer:{"quantity":"2"}');
    expect(within(row).getByTestId("reservation-actions")).toBeTruthy();
  });

  it("offers no operations without the operate permission, or when everything is in a container", () => {
    const { rerender } = render(
      <ReservationLinesTable lines={[reservation()]} canOperate={false} />
    );
    expect(screen.queryByTestId("reservation-actions")).toBeNull();
    rerender(<ReservationLinesTable lines={[reservation({ openQuantity: 0 })]} canOperate />);
    expect(screen.queryByTestId("reservation-actions")).toBeNull();
  });

  it("says when nothing is reserved", () => {
    render(<ReservationLinesTable lines={[]} canOperate />);
    expect(screen.getByText("reservations.empty")).toBeTruthy();
  });
});

describe("BlockLinesTable", () => {
  it("shows the block document, reason, description, reference, location and age", () => {
    render(<BlockLinesTable lines={[block()]} canOperate branchId="b" />);
    const row = screen.getByTestId("block-line");
    expect(within(row).getByText("BLK/2026/000005")).toBeTruthy();
    expect(within(row).getByText("reasons.supplier_complaint")).toBeTruthy();
    expect(within(row).getByText("uszkodzone w transporcie")).toBeTruthy();
    expect(within(row).getByText("HD-0087")).toBeTruthy();
    expect(within(row).getByText("REKL · Reklamacje")).toBeTruthy();
    expect(row.textContent).toContain('days:{"count":3}');
  });
});

describe("selection: one operation on several parts", () => {
  it("releases two ticked reservation lines in one call, with one reason", async () => {
    vi.mocked(releaseReservationLinesAction).mockResolvedValue({
      success: true,
      data: { releasedQuantity: 2 },
    } as never);
    render(
      <ReservationLinesTable
        lines={[
          reservation({ openQuantity: 1, allocatedQuantity: 0 }),
          reservation({ reservationLineId: "rl2", openQuantity: 1, allocatedQuantity: 0 }),
        ]}
        canOperate
      />
    );
    expect(screen.queryByTestId("selection-bar")).toBeNull();
    for (const box of screen.getAllByTestId("reservation-select")) fireEvent.click(box);
    expect(screen.getByTestId("selection-bar").textContent).toContain('selected:{"count":2}');

    fireEvent.click(screen.getByTestId("selection-release"));
    expect(screen.getAllByTestId("sc-line")).toHaveLength(2);
    fireEvent.change(screen.getByTestId("sc-reason"), { target: { value: "Klient zrezygnował" } });
    fireEvent.click(screen.getByTestId("sc-confirm"));

    await waitFor(() =>
      expect(releaseReservationLinesAction).toHaveBeenCalledWith({
        lines: [
          { reservationLineId: "rl1", quantity: 1 },
          { reservationLineId: "rl2", quantity: 1 },
        ],
        reason: "Klient zrezygnował",
      })
    );
  });

  it("offers no ticks for parts that are all in a container, nor without the permission", () => {
    const { rerender } = render(
      <ReservationLinesTable lines={[reservation({ openQuantity: 0 })]} canOperate />
    );
    expect(screen.queryByTestId("reservation-select")).toBeNull();
    rerender(<ReservationLinesTable lines={[reservation()]} canOperate={false} />);
    expect(screen.queryByTestId("reservation-select")).toBeNull();
  });

  it("unblocks two ticked block lines in one call", async () => {
    vi.mocked(unblockStockAction).mockResolvedValue({
      success: true,
      data: { unblockedQuantity: 4 },
    } as never);
    render(
      <BlockLinesTable
        lines={[block(), block({ blockLineId: "bl2", openQuantity: 1 })]}
        canOperate
        branchId="b"
      />
    );
    fireEvent.click(screen.getByTestId("block-select-all"));
    fireEvent.click(screen.getByTestId("selection-unblock"));
    fireEvent.change(screen.getByTestId("sc-reason"), { target: { value: "Kontrola OK" } });
    fireEvent.click(screen.getByTestId("sc-confirm"));

    await waitFor(() =>
      expect(unblockStockAction).toHaveBeenCalledWith({
        lines: [
          { blockLineId: "bl1", quantity: 3 },
          { blockLineId: "bl2", quantity: 1 },
        ],
        reason: "Kontrola OK",
      })
    );
  });
});

describe("BlockLinesTable: return and scrap leave one magazyn", () => {
  it("preselects the only magazyn, warns when it holds less and sends it", async () => {
    wh.units = [
      {
        id: "u1",
        code: "3112",
        name: null,
        branchId: "b",
        branchName: null,
        defaultWarehouseId: "w1",
        warehouses: [{ id: "w1", code: "115", name: null }],
      },
    ];
    wh.stock = { v1: 1 };
    vi.mocked(issueBlockedStockAction).mockResolvedValue({
      success: true,
      data: { movementId: "m1", documentNumber: "LIK/1", movementTypeCode: "551" },
    } as never);
    render(<BlockLinesTable lines={[block()]} canOperate branchId="b" />);
    fireEvent.click(screen.getByTestId("block-select-all"));
    fireEvent.click(screen.getByTestId("selection-scrap"));
    expect(await screen.findByTestId("issue-warehouse-picker")).toBeTruthy();
    expect(screen.getByTestId("issue-warehouse-short").textContent).toContain("7L6868243");
    fireEvent.change(screen.getByTestId("sc-reason"), { target: { value: "Zniszczone" } });
    fireEvent.click(screen.getByTestId("sc-confirm"));
    await waitFor(() =>
      expect(issueBlockedStockAction).toHaveBeenCalledWith(
        expect.objectContaining({ kind: "scrap", warehouseId: "w1" })
      )
    );
    wh.units = [];
    wh.stock = null;
  });

  it("sends no magazyn when the branch has none", async () => {
    vi.mocked(issueBlockedStockAction).mockClear();
    vi.mocked(issueBlockedStockAction).mockResolvedValue({
      success: true,
      data: { movementId: "m1", documentNumber: "LIK/1", movementTypeCode: "551" },
    } as never);
    render(<BlockLinesTable lines={[block()]} canOperate branchId="b" />);
    fireEvent.click(screen.getByTestId("block-select-all"));
    fireEvent.click(screen.getByTestId("selection-scrap"));
    expect(screen.queryByTestId("issue-warehouse-picker")).toBeNull();
    fireEvent.change(screen.getByTestId("sc-reason"), { target: { value: "Zniszczone" } });
    fireEvent.click(screen.getByTestId("sc-confirm"));
    await waitFor(() =>
      expect(issueBlockedStockAction).toHaveBeenCalledWith(
        expect.objectContaining({ kind: "scrap", warehouseId: null })
      )
    );
  });
});

describe("StockStates", () => {
  it("always shows D, and R / B only when there are any", () => {
    const { rerender } = render(<StockStates available={4} reserved={0} blocked={0} />);
    expect(screen.getByTestId("stock-states").textContent).toBe("D 4");
    rerender(<StockStates available={2} reserved={2} blocked={3} />);
    const text = screen.getByTestId("stock-states").textContent ?? "";
    expect(text).toContain("R 2");
    expect(text).toContain("B 3");
  });
});
