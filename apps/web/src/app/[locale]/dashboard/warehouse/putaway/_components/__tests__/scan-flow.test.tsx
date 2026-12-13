/**
 * @vitest-environment jsdom
 *
 * Scan-driven putaway: one scan decides the path -- an RO container (add its
 * order's parts, all preselected), a blank sticker (new container: order ->
 * parts -> location, bound to the sticker) or a location (what lies there;
 * loose putaway with the bin's fixed material preselected).
 */
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { ReceivingPendingItem } from "@/server/services/inventory-receiving.service";

vi.mock("next-intl", () => ({
  useTranslations: () => {
    const t = (key: string, values?: Record<string, unknown>) =>
      values ? `${key}:${JSON.stringify(values)}` : key;
    t.has = () => true;
    return t;
  },
}));

const h = vi.hoisted(() => ({
  batch: vi.fn(),
  relocate: vi.fn(),
  getContainer: vi.fn(),
  getLocation: vi.fn(),
  refresh: vi.fn(),
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
  toastWarning: vi.fn(),
  scanLookup: { current: null as unknown },
  scanResult: { current: undefined as string | null | undefined },
}));

vi.mock("react-toastify", () => ({
  toast: { error: h.toastError, success: h.toastSuccess, warning: h.toastWarning },
}));
vi.mock("@/i18n/navigation", () => ({ useRouter: () => ({ refresh: h.refresh }) }));
vi.mock("@/app/actions/warehouse/putaway-scan", () => ({
  putawayBatchAction: (...a: unknown[]) => h.batch(...a),
  getScannedContainerAction: (...a: unknown[]) => h.getContainer(...a),
  getLocationContentsAction: (...a: unknown[]) => h.getLocation(...a),
}));
vi.mock("@/app/actions/warehouse/relocate-container", () => ({
  relocateContainerAction: (...a: unknown[]) => h.relocate(...a),
}));
vi.mock("@/hooks/queries/warehouse", () => ({
  useWarehouseLocationsQuery: () => ({
    isLoading: false,
    data: [
      { id: "prz", code: "PRZ", name: "Strefa przyjęć", can_store_inventory: true },
      { id: "zlc", code: "ZLC-01", name: "Regał", can_store_inventory: true },
      { id: "bin", code: "R01-A-K01", name: "Kuweta", can_store_inventory: true },
    ],
  }),
}));
vi.mock("@/components/features/qr/qr-camera-scanner", () => ({
  SharedCameraProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useSharedCamera: () => null,
  resolveScannedQr: async () => ({ ok: true, lookup: h.scanLookup.current }),
}));
vi.mock("../scan-strip", () => ({
  ScanStrip: ({
    onCode,
    armed,
  }: {
    onCode: (text: string) => Promise<string | null>;
    armed: boolean;
  }) => (
    <button
      data-testid="fake-scan"
      data-armed={armed ? "true" : "false"}
      onClick={async () => {
        h.scanResult.current = await onCode("scanned-text");
      }}
    >
      scan
    </button>
  ),
}));

import { ScanFlow } from "../scan-flow";

function item(over: Partial<ReceivingPendingItem>): ReceivingPendingItem {
  return {
    variantId: "v1",
    productId: "p1",
    sku: "SKU",
    productName: "Part",
    unitId: "u",
    unitCode: "szt",
    quantity: 1,
    documentNumber: "PZ/2026/000010",
    repairOrderLineId: null,
    repairOrderId: null,
    zlNumber: null,
    vehicleBrand: null,
    internalOrder: null,
    handlingMode: "standard",
    defaultLocation: null,
    container: null,
    ...over,
  };
}

const bumper = item({
  variantId: "v-bumper",
  sku: "5H0807221",
  repairOrderLineId: "rol-1",
  repairOrderId: "ro-1",
  zlNumber: "0042",
});
const grille = item({
  variantId: "v-grille",
  sku: "5H0853651",
  quantity: 2,
  repairOrderLineId: "rol-2",
  repairOrderId: "ro-1",
  zlNumber: "0042",
});
const fender = item({
  variantId: "v-fender",
  sku: "5H0821105",
  repairOrderLineId: "rol-3",
  repairOrderId: "ro-2",
  zlNumber: "0057",
});
const rivets = item({
  variantId: "v-rivet",
  sku: "N91158501",
  quantity: 10,
  repairOrderLineId: "rol-4",
  repairOrderId: "ro-2",
  zlNumber: "0057",
  handlingMode: "bulk",
  defaultLocation: { id: "bin", code: "R01-A-K01", name: "Kuweta" },
});
const free = item({ variantId: "v-free", sku: "FREE-1", quantity: 3 });

const orders = {
  "ro-1": { zlNumber: "0042", clientName: "Kowalski", vehicleBrand: "VW", containers: [] },
  "ro-2": { zlNumber: "0057", clientName: "Nowak", vehicleBrand: "Skoda", containers: [] },
};

/**
 * A code index that knows nothing on the phone: every scan goes the "ask the
 * server" way (the container / location come back with the lookup), the
 * slow path the real index only takes for unknown codes.
 */
const scanIndex = {
  resolve: vi.fn(async () => {
    const lookup = h.scanLookup.current as {
      assignment: { target_type: string; target_id: string } | null;
    };
    const target = lookup.assignment;
    if (target?.target_type === "inventory.container") {
      const res = await h.getContainer(target.target_id);
      return { ok: true, local: false, lookup, container: res?.data ?? null };
    }
    if (target?.target_type === "warehouse.location" && target.target_id !== "prz") {
      const res = await h.getLocation(target.target_id);
      return {
        ok: true,
        local: false,
        lookup,
        location: res?.data ?? null,
        locationBranch: res?.locationBranch ?? null,
      };
    }
    return { ok: true, local: false, lookup };
  }),
  locationContents: vi.fn(async (id: string) => ({
    contents: (await h.getLocation(id))?.data ?? null,
    otherBranch: null,
  })),
  bindSticker: vi.fn(),
  containers: new Map(),
  lookupToken: vi.fn(),
  resolveLookup: vi.fn(),
};

function renderFlow(items = [bumper, grille, fender, rivets, free]) {
  return render(
    <ScanFlow
      open
      onOpenChange={() => {}}
      branchId="b1"
      receivingLocationId="prz"
      items={items}
      orders={orders}
      scanIndex={scanIndex as never}
    />
  );
}

async function scan(lookup: unknown) {
  h.scanLookup.current = lookup;
  fireEvent.click(screen.getByTestId("fake-scan"));
  await waitFor(() => expect(h.scanResult.current).not.toBeUndefined());
}

beforeEach(() => {
  vi.clearAllMocks();
  h.scanResult.current = undefined;
  h.batch.mockResolvedValue({
    success: true,
    data: { containerCreated: false, containerCode: "K-0042-01", lineCount: 2, qrAssigned: null },
  });
});

describe("ScanFlow", () => {
  it("container sticker: lists only that order's parts, all preselected, and adds them", async () => {
    h.getContainer.mockResolvedValue({
      success: true,
      data: {
        id: "c1",
        code: "K-0042-01",
        status: "active",
        location: { id: "zlc", code: "ZLC-01", name: "Regał" },
        repairOrderId: "ro-1",
        zlNumber: "0042",
        clientName: "Kowalski",
        vehicleBrand: "VW",
      },
    });
    renderFlow();
    await scan({ id: "qr1", assignment: { target_type: "inventory.container", target_id: "c1" } });

    expect(await screen.findByTestId("scan-flow-container")).toBeInTheDocument();
    expect(screen.getAllByTestId("part-picker-row")).toHaveLength(2);
    fireEvent.click(screen.getByTestId("scan-flow-confirm"));
    await waitFor(() => expect(h.batch).toHaveBeenCalled());
    expect(h.batch.mock.calls[0][0]).toMatchObject({
      containerId: "c1",
      locationId: null,
      newContainerRepairOrderId: null,
      lines: [
        { variantId: "v-bumper", quantity: 1, repairOrderLineId: "rol-1" },
        { variantId: "v-grille", quantity: 2, repairOrderLineId: "rol-2" },
      ],
    });
    expect(h.refresh).toHaveBeenCalled();
  });

  it("blank sticker: order first, then parts and location, bound to the sticker", async () => {
    h.batch.mockResolvedValue({
      success: true,
      data: { containerCreated: true, containerCode: "K-0042-01", lineCount: 1, qrAssigned: true },
    });
    renderFlow();
    await scan({ id: "qr-blank", assignment: null });

    expect(await screen.findByTestId("scan-flow-new")).toBeInTheDocument();
    expect(screen.queryByTestId("scan-flow-confirm")).toBeNull();
    // Search narrows the orders by ZL digits.
    fireEvent.change(screen.getByTestId("scan-flow-order-search"), { target: { value: "42" } });
    const orderButtons = screen.getAllByTestId("scan-flow-order");
    expect(orderButtons).toHaveLength(1);
    fireEvent.click(orderButtons[0]);

    // Only this order's container parts, all ticked; untick what is not in hand.
    const rows = screen.getAllByTestId("part-picker-row");
    expect(rows).toHaveLength(2);
    fireEvent.click(rows[1].querySelector("button")!);
    // No shelf yet.
    expect(screen.getByTestId("scan-flow-confirm")).toBeDisabled();

    fireEvent.change(screen.getByLabelText("pickLocation"), { target: { value: "zlc" } });
    fireEvent.click(screen.getByTestId("scan-flow-confirm"));
    await waitFor(() => expect(h.batch).toHaveBeenCalled());
    expect(h.batch.mock.calls[0][0]).toMatchObject({
      locationId: "zlc",
      containerId: null,
      newContainerRepairOrderId: "ro-1",
      qrCodeId: "qr-blank",
      lines: [{ variantId: "v-bumper", quantity: 1, repairOrderLineId: "rol-1" }],
    });
  });

  it("a location label of another branch is refused with that branch's name", async () => {
    h.getLocation.mockResolvedValue({ success: true, data: null, locationBranch: "CNP Piaseczno" });
    renderFlow();
    await scan({
      id: "qr-loc-2",
      assignment: { target_type: "warehouse.location", target_id: "zlc-piaseczno" },
    });
    expect(h.scanResult.current).toBe('locationInBranch:{"branch":"CNP Piaseczno"}');
    expect(screen.queryByTestId("scan-flow-location")).toBeNull();
  });

  it("a known location missing from the phone's list is confirmed by the server, not refused", async () => {
    scanIndex.resolve.mockImplementationOnce(async () => ({
      ok: true,
      local: true,
      lookup: h.scanLookup.current as never,
    }));
    h.getLocation.mockResolvedValue({
      success: true,
      data: {
        location: { id: "r09", code: "R09", name: "Nowy regał" },
        isReceiving: false,
        containers: [],
        loose: [],
      },
    });
    renderFlow();
    await scan({
      id: "qr-r09",
      assignment: { target_type: "warehouse.location", target_id: "r09" },
    });
    expect(h.scanResult.current).toBeNull();
    expect(await screen.findByTestId("scan-flow-location")).toBeInTheDocument();
    expect(scanIndex.locationContents).toHaveBeenCalledWith("r09");
  });

  it("location: shows what lies there and puts loose items away, fixed-bin material preselected", async () => {
    h.getLocation.mockResolvedValue({
      success: true,
      data: {
        location: { id: "bin", code: "R01-A-K01", name: "Kuweta" },
        isReceiving: false,
        containers: [],
        loose: [
          {
            variantId: "v-rivet",
            sku: "N91158501",
            productName: "Nit",
            quantity: 40,
            reserved: 12,
          },
        ],
      },
    });
    renderFlow();
    await scan({
      id: "qr-loc",
      assignment: { target_type: "warehouse.location", target_id: "bin" },
    });

    expect(await screen.findByTestId("scan-flow-location")).toBeInTheDocument();
    expect(screen.getByText("N91158501")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("scan-flow-loose"));

    fireEvent.click(screen.getByTestId("scan-flow-confirm"));
    await waitFor(() => expect(h.batch).toHaveBeenCalled());
    expect(h.batch.mock.calls[0][0]).toMatchObject({
      locationId: "bin",
      containerId: null,
      lines: [{ variantId: "v-rivet", quantity: 10, repairOrderLineId: "rol-4" }],
    });
  });

  it("refuses the receiving zone and an assigned sticker of another kind", async () => {
    renderFlow();
    await scan({ id: "x", assignment: { target_type: "warehouse.location", target_id: "prz" } });
    expect(h.scanResult.current).toBe("scanIsReceiving");
    h.scanResult.current = undefined;
    await scan({ id: "y", assignment: { target_type: "crm.party", target_id: "p" } });
    expect(h.scanResult.current).toBe("unknownCode");
  });

  it("shows the mixed-order refusal from the server", async () => {
    h.getContainer.mockResolvedValue({
      success: true,
      data: {
        id: "c1",
        code: "K-0042-01",
        status: "active",
        location: { id: "zlc", code: "ZLC-01", name: "Regał" },
        repairOrderId: "ro-1",
        zlNumber: "0042",
        clientName: null,
        vehicleBrand: null,
      },
    });
    h.batch.mockResolvedValue({ success: false, error: "mixed_orders" });
    renderFlow();
    await scan({ id: "qr1", assignment: { target_type: "inventory.container", target_id: "c1" } });
    fireEvent.click(await screen.findByTestId("scan-flow-confirm"));
    await waitFor(() => expect(h.toastError).toHaveBeenCalledWith("mixed_orders"));
  });
});

describe("ScanFlow camera strip arming", () => {
  it("starts armed, pauses after a taken code, and re-arms after the putaway", async () => {
    h.getContainer.mockResolvedValue({
      success: true,
      data: {
        id: "c1",
        code: "K-0042-01",
        status: "active",
        location: { id: "zlc", code: "ZLC-01", name: "Regał" },
        repairOrderId: "ro-1",
        zlNumber: "0042",
        clientName: null,
        vehicleBrand: null,
      },
    });
    renderFlow();
    expect(screen.getByTestId("fake-scan")).toHaveAttribute("data-armed", "true");
    await scan({ id: "qr1", assignment: { target_type: "inventory.container", target_id: "c1" } });
    await screen.findByTestId("scan-flow-container");
    expect(screen.getByTestId("fake-scan")).toHaveAttribute("data-armed", "false");

    fireEvent.click(screen.getByTestId("scan-flow-confirm"));
    await waitFor(() => expect(h.batch).toHaveBeenCalled());
    await waitFor(() =>
      expect(screen.getByTestId("fake-scan")).toHaveAttribute("data-armed", "true")
    );
  });

  it("touching the form pauses scanning; a refused code keeps it armed", async () => {
    renderFlow();
    await scan({ id: "y", assignment: { target_type: "crm.party", target_id: "p" } });
    expect(h.scanResult.current).toBe("unknownCode");
    expect(screen.getByTestId("fake-scan")).toHaveAttribute("data-armed", "true");

    fireEvent.pointerDown(screen.getByTestId("scan-flow-idle"));
    expect(screen.getByTestId("fake-scan")).toHaveAttribute("data-armed", "false");
  });
});

describe("ScanFlow — opened on an order", () => {
  const placed = {
    ...orders,
    "ro-1": {
      ...orders["ro-1"],
      unitCode: "3112",
      unitName: "Volkswagen",
      containers: [
        {
          id: "c1",
          code: "K-0042-01",
          status: "active",
          location: { id: "zlc", code: "ZLC-01", name: "Regał" },
        },
      ],
    },
  };
  const container = (repairOrderId: string, zlNumber: string) => ({
    success: true,
    data: {
      id: repairOrderId === "ro-1" ? "c1" : "c9",
      code: repairOrderId === "ro-1" ? "K-0042-01" : "K-0057-01",
      status: "active",
      location: { id: "zlc", code: "ZLC-01", name: "Regał" },
      repairOrderId,
      zlNumber,
      clientName: null,
      vehicleBrand: null,
    },
  });

  function renderOrder(preselect: string[] | null = null, items = [bumper, grille, fender]) {
    return render(
      <ScanFlow
        open
        onOpenChange={() => {}}
        branchId="b1"
        receivingLocationId="prz"
        items={items}
        orders={placed}
        scanIndex={scanIndex as never}
        initialStep={{ kind: "orderScan", repairOrderId: "ro-1" }}
        preselect={preselect}
      />
    );
  }

  it("shows where the order lies and its parts ticked, waiting for a scan", () => {
    renderOrder();
    expect(screen.getByTestId("scan-flow-order-scan")).toBeInTheDocument();
    expect(screen.getByTestId("scan-flow-order-place").textContent).toContain("K-0042-01");
    expect(screen.getAllByTestId("part-picker-row")).toHaveLength(2);
    expect(screen.getByTestId("fake-scan").dataset.armed).toBe("true");
    expect(screen.getByTestId("scan-flow-holding").textContent).toContain('partsShort:{"count":2}');
  });

  it("only the parts ticked on the list come ticked", () => {
    renderOrder(["v-bumper:rol-1"]);
    expect(screen.getByTestId("scan-flow-holding").textContent).toContain('partsShort:{"count":1}');
  });

  it("its own container: put the ticked parts in, then back on the order", async () => {
    h.getContainer.mockResolvedValue(container("ro-1", "0042"));
    const view = renderOrder(["v-bumper:rol-1"]);
    await scan({ id: "q", assignment: { target_type: "inventory.container", target_id: "c1" } });
    expect(await screen.findByTestId("scan-flow-container")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("scan-flow-confirm"));
    await waitFor(() => expect(h.batch).toHaveBeenCalled());
    expect(h.batch.mock.calls[0][0]).toMatchObject({
      containerId: "c1",
      lines: [{ variantId: "v-bumper", quantity: 1, repairOrderLineId: "rol-1" }],
    });
    expect(await screen.findByTestId("scan-flow-order-done")).toBeInTheDocument();
    // Nothing ticked until the list refreshes: the bumper cannot go twice.
    expect(screen.getByTestId("scan-flow-holding").textContent).toContain('partsShort:{"count":0}');
    view.rerender(
      <ScanFlow
        open
        onOpenChange={() => {}}
        branchId="b1"
        receivingLocationId="prz"
        items={[grille, fender]}
        orders={placed}
        scanIndex={scanIndex as never}
        initialStep={{ kind: "orderScan", repairOrderId: "ro-1" }}
        preselect={["v-bumper:rol-1"]}
      />
    );
    expect(screen.getByTestId("scan-flow-holding").textContent).toContain('partsShort:{"count":1}');
  });

  it("another order's container is refused", async () => {
    h.getContainer.mockResolvedValue(container("ro-2", "0057"));
    renderOrder();
    await scan({ id: "q", assignment: { target_type: "inventory.container", target_id: "c9" } });
    expect(h.scanResult.current).toBe('otherOrderContainer:{"order":"0057"}');
    expect(screen.getByTestId("scan-flow-order-scan")).toBeInTheDocument();
  });

  it("a shelf where the order already has a container: that container", async () => {
    h.getLocation.mockResolvedValue({ success: true, data: null });
    renderOrder();
    await scan({ id: "q", assignment: { target_type: "warehouse.location", target_id: "zlc" } });
    expect(await screen.findByTestId("scan-flow-container")).toBeInTheDocument();
  });

  it("another shelf: a new place there for this order", async () => {
    h.getLocation.mockResolvedValue({ success: true, data: null });
    h.batch.mockResolvedValue({
      success: true,
      data: { containerCreated: true, containerCode: "K-0042-02", lineCount: 2, qrAssigned: null },
    });
    renderOrder();
    await scan({ id: "q", assignment: { target_type: "warehouse.location", target_id: "bin" } });
    expect(await screen.findByTestId("scan-flow-new")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("scan-flow-confirm"));
    await waitFor(() => expect(h.batch).toHaveBeenCalled());
    expect(h.batch.mock.calls[0][0]).toMatchObject({
      locationId: "bin",
      containerId: null,
      newContainerRepairOrderId: "ro-1",
    });
  });

  it("a blank sticker starts a new place for this order", async () => {
    renderOrder();
    await scan({ id: "qr-blank", assignment: null });
    expect(await screen.findByTestId("scan-flow-new")).toBeInTheDocument();
    expect(screen.queryByTestId("scan-flow-order-search")).toBeNull();
  });

  it("nothing left: says so and closes", () => {
    renderOrder(null, [fender]);
    expect(screen.getByTestId("scan-flow-order-close")).toBeEnabled();
  });

  it("a new container: the label, then the shelf, waiting for the shelf after the label", async () => {
    renderOrder();
    fireEvent.click(screen.getByTestId("scan-flow-order-new-place"));
    expect(screen.getByTestId("scan-flow-scanSticker")).toBeInTheDocument();
    await scan({ id: "qr-blank", assignment: null });
    expect(await screen.findByTestId("scan-flow-new-sticker")).toBeInTheDocument();
    expect(screen.getByTestId("fake-scan").dataset.armed).toBe("true");
    h.scanResult.current = undefined;
    await scan({
      id: "q-shelf",
      assignment: { target_type: "warehouse.location", target_id: "zlc" },
    });
    expect(await screen.findByTestId("scan-flow-new-location")).toHaveTextContent("ZLC-01");
    fireEvent.click(screen.getByTestId("scan-flow-confirm"));
    await waitFor(() => expect(h.batch).toHaveBeenCalled());
    expect(h.batch.mock.calls[0][0]).toMatchObject({
      locationId: "zlc",
      newContainerRepairOrderId: "ro-1",
      qrCodeId: "qr-blank",
    });
  });

  it("a container not on a shelf: the scanned shelf takes it", async () => {
    h.getContainer.mockResolvedValue({
      success: true,
      data: { ...container("ro-1", "0042").data, location: null },
    });
    h.relocate.mockResolvedValue({ success: true, data: { containerId: "c1" } });
    renderOrder();
    await scan({ id: "q", assignment: { target_type: "inventory.container", target_id: "c1" } });
    expect(await screen.findByTestId("scan-flow-unplaced")).toBeInTheDocument();
    expect(screen.getByTestId("scan-flow-confirm")).toBeDisabled();
    h.scanResult.current = undefined;
    await scan({
      id: "q-shelf",
      assignment: { target_type: "warehouse.location", target_id: "zlc" },
    });
    expect(h.relocate).toHaveBeenCalledWith({ containerId: "c1", destinationLocationId: "zlc" });
    await waitFor(() => expect(screen.queryByTestId("scan-flow-unplaced")).toBeNull());
    expect(screen.getByTestId("scan-flow-confirm")).not.toBeDisabled();
  });
});
