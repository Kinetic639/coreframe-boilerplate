/**
 * @vitest-environment jsdom
 *
 * Zone 5 — "Do rozlokowania": what waits in the receiving zone as one list
 * (a row per order with its jednostka and where it already lies, the fixed
 * places, free stock, ZW), a row opened beside it with its parts ticked and
 * the putaway started on the order, and the single-part putaway dialog
 * (scan a location -> confirm -> refresh).
 */
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { ReceivingPendingItem } from "@/server/services/inventory-receiving.service";
import type { RepairOrderInfo } from "../putaway-utils";

vi.mock("next-intl", () => ({
  useLocale: () => "pl",
  useTranslations: () => {
    const t = (key: string, values?: Record<string, unknown>) =>
      values ? `${key}:${JSON.stringify(values)}` : key;
    t.has = () => true;
    return t;
  },
}));

const h = vi.hoisted(() => ({
  putaway: vi.fn(),
  refresh: vi.fn(),
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
  scanLookup: { current: null as unknown },
  scanResult: { current: undefined as string | null | undefined },
}));

vi.mock("react-toastify", () => ({ toast: { error: h.toastError, success: h.toastSuccess } }));
vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({ refresh: h.refresh, push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/dashboard/warehouse/putaway",
  Link: ({
    href,
    children,
    ...rest
  }: {
    href: string | { pathname: string; params?: Record<string, string> };
    children: React.ReactNode;
  }) => (
    <a href={typeof href === "string" ? href : href.pathname} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock("@/app/actions/warehouse/receiving", () => ({
  putawayFromReceivingAction: (...args: unknown[]) => h.putaway(...args),
}));
vi.mock("@/hooks/queries/warehouse", () => ({
  useWarehouseLocationsQuery: () => ({
    isLoading: false,
    data: [
      { id: "prz", code: "PRZ", name: "Strefa przyjęć", can_store_inventory: true },
      { id: "zlc", code: "ZLC-01", name: "Regał", can_store_inventory: true },
      { id: "bin", code: "SZ-02", name: "Kuweta", can_store_inventory: true },
    ],
  }),
}));
vi.mock("@/components/features/qr/qr-camera-scanner", () => ({
  SharedCameraProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useSharedCamera: () => null,
  resolveScannedQr: vi.fn(),
  QrCameraScanner: ({
    onScanned,
    onBack,
    backLabel,
  }: {
    onScanned: (l: unknown) => Promise<string | null>;
    onBack: () => void;
    backLabel?: string;
  }) => (
    <>
      <button
        data-testid="fake-scan"
        onClick={async () => {
          h.scanResult.current = await onScanned(h.scanLookup.current);
        }}
      >
        scan
      </button>
      <button onClick={onBack}>{backLabel}</button>
    </>
  ),
}));

vi.mock("../scan-strip", () => ({
  ScanStrip: ({
    armed,
    onCode,
  }: {
    armed: boolean;
    onCode: (text: string) => Promise<string | null>;
  }) => (
    <button
      data-testid="fake-scan"
      data-armed={armed ? "true" : "false"}
      onClick={async () => {
        h.scanResult.current = await onCode("scanned");
      }}
    >
      scan
    </button>
  ),
}));
// Every code is answered on the phone with the lookup the test sets.
vi.mock("../scan-index", () => ({
  useScanIndex: () => ({
    resolve: async () => ({ ok: true, local: true, lookup: h.scanLookup.current }),
    containers: new Map(),
    lookupToken: vi.fn(),
    bindSticker: vi.fn(),
    locationContents: vi.fn(),
  }),
}));

import { NuqsTestingAdapter } from "nuqs/adapters/testing";
import { PutawayWorkspace } from "../putaway-workspace";
import {
  FIXED_ROW_ID,
  FREE_ROW_ID,
  putawayColumnSet,
  putawayListPage,
  putawayParsers,
  putawayRows,
  rowProgress,
  shortNumber,
  unitOfNumber,
} from "../putaway-rows";
import { defaultLayout } from "@/components/data-table/columns";

const RO1 = "11111111-1111-4111-8111-000000000001";
const RO2 = "11111111-1111-4111-8111-000000000002";
const ZW1 = "11111111-1111-4111-8111-0000000000a1";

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

function source(movementId: string, documentNumber: string, quantity: number) {
  return {
    movementId,
    documentNumber,
    movementTypeCode: "101",
    movementTypeName: "Przyjęcie zewnętrzne",
    postedAt: "2026-10-15T10:00:00Z",
    externalReference: null,
    quantity,
  };
}

const pz7 = [source("m7", "PZ/2026/000007", 1)];
const ZL1 = "ZL/184213/26/3112/BL";
const ZL2 = "ZLEC/184257/26/3332/BL";

const bumper = item({
  variantId: "v-bumper",
  sku: "5H0807221",
  repairOrderLineId: "rol-1",
  repairOrderId: RO1,
  zlNumber: ZL1,
  sources: pz7,
});
const clips = item({
  variantId: "v-clips",
  sku: "WHT005263",
  quantity: 20,
  repairOrderLineId: "rol-2",
  repairOrderId: RO1,
  zlNumber: ZL1,
  handlingMode: "bulk",
  defaultLocation: { id: "bin", code: "SZ-02", name: "Kuweta" },
  sources: pz7,
});
const fender = item({
  variantId: "v-fender",
  sku: "5H0821105",
  repairOrderLineId: "rol-3",
  repairOrderId: RO2,
  zlNumber: ZL2,
  sources: pz7,
});
const free = item({
  variantId: "v-free",
  sku: "FREE-1",
  quantity: 3,
  sources: [source("m1", "PZ/2026/000001", 3)],
});
const zwPart = (transfer: { id: string; number: string; status: string } | null) =>
  item({
    variantId: "v-zw",
    sku: "657807217",
    internalOrder: {
      lineId: "iol-1",
      id: ZW1,
      number: "ZW/1/26/3142",
      externalNumber: "ZW/466/26/3142",
      client: "3642 Blacharnia Audi (83570)",
      destination: "WYSOG",
      transfer,
    },
  });

const orders: Record<string, RepairOrderInfo> = {
  [RO1]: {
    zlNumber: ZL1,
    clientName: "COMPET",
    vehicleBrand: "VW",
    unitCode: "3112",
    unitName: "Volkswagen",
    warehouseCodes: ["115"],
    containers: [
      {
        id: "c2",
        code: "K-184213-02",
        status: "active",
        location: { id: "zlc", code: "ZLC-01", name: "Regał" },
      },
    ],
    looseLocations: [],
  },
  [RO2]: { zlNumber: ZL2, clientName: "Nowak", vehicleBrand: null, containers: [] },
};

const labels = {
  locale: "pl",
  close: "close",
  notFound: "notFound",
  loadError: "loadError",
  retry: "retry",
  loading: "loading",
  countSuffix: "",
  emptyFiltered: "emptyFiltered",
  search: "search",
  column_order: "Zlecenie",
  column_todo: "Co zrobić",
  column_unit: "Jednostka",
  column_client: "Klient",
  column_parts: "Części",
  column_places: "Gdzie leży",
  column_documents: "Dostawa",
  column_arrived: "Przyjęto",
};
const set = putawayColumnSet(labels);

function renderBoard(
  items: ReceivingPendingItem[],
  canOperate = true,
  selected: string | null = null,
  extra: Partial<React.ComponentProps<typeof PutawayWorkspace>> = {}
) {
  return render(
    <NuqsTestingAdapter searchParams={selected ? { selected } : {}}>
      <PutawayWorkspace
        path="/dashboard/warehouse/putaway"
        set={set}
        layout={defaultLayout(set)}
        widths={{}}
        cookie="test_putaway"
        labels={labels}
        branchId="b1"
        organizationId="o1"
        receivingLocationId="prz"
        items={items}
        orders={orders}
        loadError={false}
        canOperate={canOperate}
        {...extra}
      />
    </NuqsTestingAdapter>
  );
}

const state = (patch: Partial<Record<string, unknown>> = {}) =>
  ({
    q: "",
    strona: 1,
    wierszy: 50,
    direction: "asc",
    selected: null,
    sort: "todo",
    co: [],
    jednostka: [],
    dostawa: [],
    widok: "zlecenia",
    ...patch,
  }) as Parameters<typeof putawayListPage>[1];

beforeEach(() => {
  vi.clearAllMocks();
  h.scanResult.current = undefined;
});

describe("putaway rows", () => {
  it("one row per order, then the fixed places, free stock and ZW; orders that lie somewhere first", () => {
    const rows = putawayRows([free, fender, bumper, clips, zwPart(null)], orders);
    const page = putawayListPage(rows, state());
    expect(page.rows.map((r) => [r.id, r.kind])).toEqual([
      [RO1, "add"],
      [RO2, "new"],
      [FIXED_ROW_ID, "fixed"],
      [FREE_ROW_ID, "free"],
      [ZW1, "internal"],
    ]);
    // The bulk part of the order waits with the fixed places, not under its order.
    expect(rows.find((r) => r.id === FIXED_ROW_ID)!.items.map((i) => i.sku)).toEqual(["WHT005263"]);
    expect(rows.find((r) => r.id === RO1)!.places[0].container?.code).toBe("K-184213-02");
  });

  it("knows the jednostka: from the reservation, else from the order number", () => {
    const rows = putawayRows([bumper, fender], orders);
    const ro1 = rows.find((r) => r.id === RO1)!;
    expect([ro1.unitCode, ro1.unitName, ro1.warehouseCodes]).toEqual([
      "3112",
      "Volkswagen",
      ["115"],
    ]);
    expect(rows.find((r) => r.id === RO2)!.unitCode).toBe("3332");
    expect(unitOfNumber("ZL/174340/26/3112/BL")).toBe("3112");
    expect(unitOfNumber("184213")).toBeNull();
  });

  it("finds an order by the last digits of its number and filters by jednostka", () => {
    const rows = putawayRows([bumper, fender, free], orders);
    expect(putawayListPage(rows, state({ q: "213" })).rows.map((r) => r.id)).toEqual([RO1]);
    expect(putawayListPage(rows, state({ jednostka: ["3332"] })).rows.map((r) => r.id)).toEqual([
      RO2,
    ]);
    expect(
      putawayListPage(rows, state({ dostawa: ["PZ/2026/000001"] })).rows.map((r) => r.id)
    ).toEqual([FREE_ROW_ID]);
  });

  it("parses its address", () => {
    expect(Object.keys(putawayParsers)).toEqual(
      expect.arrayContaining(["q", "selected", "co", "jednostka", "dostawa"])
    );
  });
});

describe("PutawayWorkspace", () => {
  it("lists the rows with jednostka and where each order lies", () => {
    renderBoard([free, fender, bumper]);
    // The table and the phone cards both carry the rows.
    const rows = [...new Set(screen.getAllByTestId("putaway-row").map((r) => r.textContent))];
    expect(rows).toEqual([ZL1, ZL2, "freeRow"]);
    expect(screen.getByTestId("putaway-list").textContent).toContain("3112");
    expect(screen.getAllByTestId("putaway-row-places")[0].textContent).toContain("ZLC-01");
  });

  it("an order beside the list: short number with jednostka/magazyn and left of total", () => {
    renderBoard([bumper], true, RO1);
    const head = screen.getByTestId("putaway-panel-head");
    expect(head.textContent).toBe("184213/3112/1151/ 1");
  });

  it("its containers open to what lies in them; one without a shelf says so", () => {
    renderBoard([bumper], true, RO1, {
      orders: {
        ...orders,
        [RO1]: {
          ...orders[RO1],
          containers: [
            {
              ...orders[RO1].containers[0],
              lines: [{ sku: "5H0807109", productName: "Belka", quantity: 2, unitCode: "szt" }],
            },
            { id: "c3", code: "K-184213-03", status: "active", location: null, lines: [] },
          ],
        },
      },
    });
    const boxes = screen.getAllByTestId("putaway-container");
    expect(boxes[0].textContent).toContain("ZLC-01");
    expect(within(boxes[1]).getByTestId("putaway-container-unplaced").textContent).toBe(
      "noLocation"
    );
    expect(screen.queryByTestId("putaway-container-lines")).toBeNull();
    fireEvent.click(within(boxes[0]).getByRole("button"));
    expect(screen.getByTestId("putaway-container-lines").textContent).toContain("5H0807109");
  });

  it("the main action opens the sheet on the order, ready to scan its container or a shelf", () => {
    renderBoard([bumper], true, RO1);
    fireEvent.click(screen.getByTestId("putaway-order-scan"));
    const sheet = screen.getByTestId("scan-flow-order-scan");
    expect(within(sheet).getByTestId("scan-flow-order-place").textContent).toContain("K-184213-02");
  });

  it("nothing ticked: no new container and no scan", () => {
    const bumper2 = item({ ...bumper, variantId: "v-b2", repairOrderLineId: "rol-9" });
    renderBoard([bumper, bumper2], true, RO1);
    const boxes = within(screen.getByTestId("putaway-panel-parts")).getAllByRole("checkbox");
    fireEvent.click(boxes[0]);
    expect(screen.getByTestId("putaway-order-scan")).not.toBeDisabled();
    fireEvent.click(boxes[1]);
    expect(screen.getByTestId("putaway-order-scan")).toBeDisabled();
    expect(screen.getByTestId("putaway-order-new")).toBeDisabled();
  });

  it("an order with no container: only a new container, which asks for its label", () => {
    renderBoard([fender], true, RO2);
    const panel = screen.getByTestId("putaway-panel-new");
    expect(within(panel).queryByTestId("putaway-order-scan")).toBeNull();
    fireEvent.click(within(panel).getByTestId("putaway-order-new"));
    expect(screen.getByTestId("scan-flow-scanSticker")).toBeInTheDocument();
  });

  it("fixed places: where each goes and why, one by one", () => {
    const glue = item({
      variantId: "v-glue",
      sku: "SIKA-225",
      productName: "Klej",
      defaultLocation: { id: "bin", code: "SZ-02", name: "Kuweta" },
      fixedSource: { via: "group", groupName: "Kleje" },
    });
    renderBoard([glue], true, FIXED_ROW_ID);
    const panel = screen.getByTestId("putaway-panel-fixed");
    expect(within(panel).getByText("SZ-02 · Kuweta")).toBeInTheDocument();
    expect(within(panel).getByText('board.viaGroup:{"group":"Kleje"}')).toBeInTheDocument();
  });

  it("warns when a location takes only its assigned products", async () => {
    renderBoard([free], true, FREE_ROW_ID, { onlyAssigned: { zlc: ["someone-else"] } });
    fireEvent.click(screen.getByTestId("putaway-open"));
    h.scanLookup.current = {
      id: "q",
      token: "t",
      label: null,
      status: "active",
      assignment: { target_type: "warehouse.location", target_id: "zlc" },
    };
    fireEvent.click(screen.getByTestId("fake-scan"));
    await waitFor(() => expect(h.scanResult.current).toBeNull());
    expect(screen.getByTestId("putaway-off-fixed")).toHaveTextContent("notAssigned");
    expect(screen.getByTestId("putaway-confirm").textContent).toBe("confirmAnyway");
  });

  it("links to the putaway history", () => {
    renderBoard([free]);
    expect(screen.getByTestId("putaway-history-link").getAttribute("href")).toBe(
      "/dashboard/warehouse/putaway/changes"
    );
  });

  it("shows the empty state when nothing waits", () => {
    renderBoard([]);
    expect(screen.getByTestId("putaway-empty")).toBeInTheDocument();
  });

  it("explains a missing receiving zone", () => {
    renderBoard([], true, null, { receivingLocationId: null });
    expect(screen.getByTestId("putaway-no-receiving")).toBeInTheDocument();
  });

  it("hides every action without operate permission", () => {
    renderBoard([free, bumper], false, RO1);
    expect(screen.queryByTestId("putaway-order-add")).not.toBeInTheDocument();
    expect(screen.queryByTestId("putaway-order-scan")).not.toBeInTheDocument();
    expect(screen.queryByTestId("putaway-scan-start")).not.toBeInTheDocument();
  });
});

describe("PutawayDialog", () => {
  function openFor(target: ReceivingPendingItem) {
    renderBoard([target], true, target.defaultLocation ? FIXED_ROW_ID : FREE_ROW_ID);
    fireEvent.click(screen.getByTestId("putaway-open"));
  }

  it('"po kolei": one button walks the free items, each opens on the scanner; skip and next', async () => {
    h.putaway.mockResolvedValue({ success: true, data: { mode: "free" } });
    const free2 = item({ variantId: "v-free-2", sku: "FREE-2", quantity: 2 });
    const free3 = item({ variantId: "v-free-3", sku: "FREE-3", quantity: 1 });
    renderBoard([free, free2, free3], true, FREE_ROW_ID);
    fireEvent.click(screen.getByTestId("putaway-walk"));

    // Item 1 of 3, straight on the scanner: skip it.
    expect(screen.getByTestId("putaway-sequence").textContent).toBe(
      'position:{"index":1,"total":3}'
    );
    expect(screen.getByTestId("fake-scan").dataset.armed).toBe("true");
    fireEvent.click(screen.getByTestId("putaway-skip"));

    // Item 2: scan a location, "put away, next".
    expect(screen.getByTestId("putaway-sequence").textContent).toBe(
      'position:{"index":2,"total":3}'
    );
    h.scanLookup.current = {
      id: "q",
      token: "t",
      label: null,
      status: "active",
      assignment: { target_type: "warehouse.location", target_id: "zlc" },
    };
    fireEvent.click(screen.getByTestId("fake-scan"));
    await waitFor(() => expect(h.scanResult.current).toBeNull());
    expect(screen.getByTestId("putaway-confirm").textContent).toBe("confirmNext");
    fireEvent.click(screen.getByTestId("putaway-confirm"));
    await waitFor(() =>
      expect(h.putaway).toHaveBeenCalledWith({
        variantId: "v-free-2",
        quantity: 2,
        destinationLocationId: "zlc",
        repairOrderLineId: null,
      })
    );

    // Item 3 is the last one: plain "confirm", then the walk ends.
    await waitFor(() =>
      expect(screen.getByTestId("putaway-sequence").textContent).toBe(
        'position:{"index":3,"total":3}'
      )
    );
    h.scanResult.current = undefined;
    fireEvent.click(screen.getByTestId("fake-scan"));
    await waitFor(() => expect(h.scanResult.current).toBeNull());
    expect(screen.getByTestId("putaway-confirm").textContent).toBe('putQty:{"qty":"1"}');
    fireEvent.click(screen.getByTestId("putaway-confirm"));
    await waitFor(() => expect(screen.queryByTestId("putaway-sequence")).toBeNull());
    expect(h.putaway).toHaveBeenCalledTimes(2);
  });

  it("free stock: a scanned location sticker becomes the destination", async () => {
    h.putaway.mockResolvedValue({ success: true, data: { mode: "free" } });
    openFor(free);
    expect(screen.getByTestId("putaway-confirm")).toBeDisabled();
    h.scanLookup.current = {
      id: "q",
      token: "t",
      label: null,
      status: "active",
      assignment: { target_type: "warehouse.location", target_id: "zlc" },
    };
    fireEvent.click(screen.getByTestId("fake-scan"));
    await waitFor(() => expect(h.scanResult.current).toBeNull());
    expect(screen.getByTestId("putaway-outcome")).toHaveTextContent("outcome.loose");
    fireEvent.click(screen.getByTestId("putaway-confirm"));
    await waitFor(() =>
      expect(h.putaway).toHaveBeenCalledWith({
        variantId: "v-free",
        quantity: 3,
        destinationLocationId: "zlc",
        repairOrderLineId: null,
      })
    );
    await waitFor(() =>
      expect(h.toastSuccess).toHaveBeenCalledWith('doneLocation:{"location":"ZLC-01 · Regał"}')
    );
  });

  it("warns when free stock with a fixed location is scanned to another one", async () => {
    h.putaway.mockResolvedValue({ success: true, data: { mode: "free" } });
    const fixedFree = item({
      variantId: "v-fixed",
      sku: "FIXED-1",
      defaultLocation: { id: "bin", code: "SZ-02", name: "Kuweta" },
      fixedSource: { via: "group", groupName: "Kleje" },
    });
    openFor(fixedFree);
    // On its fixed place: no warning.
    expect(screen.queryByTestId("putaway-off-fixed")).toBeNull();
    h.scanLookup.current = {
      id: "q",
      token: "t",
      label: null,
      status: "active",
      assignment: { target_type: "warehouse.location", target_id: "zlc" },
    };
    fireEvent.click(screen.getByTestId("fake-scan"));
    await waitFor(() => expect(h.scanResult.current).toBeNull());
    expect(screen.getByTestId("putaway-off-fixed")).toHaveTextContent(
      'offFixed:{"fixed":"SZ-02 · Kuweta","chosen":"ZLC-01 · Regał"}'
    );
    expect(screen.getByTestId("putaway-confirm").textContent).toBe("confirmAnyway");
    fireEvent.click(screen.getByTestId("putaway-confirm"));
    await waitFor(() =>
      expect(h.putaway).toHaveBeenCalledWith(
        expect.objectContaining({ variantId: "v-fixed", destinationLocationId: "zlc" })
      )
    );
  });

  it("refuses the receiving zone and non-location stickers", async () => {
    openFor(free);
    h.scanLookup.current = {
      id: "q",
      token: "t",
      label: null,
      status: "active",
      assignment: { target_type: "warehouse.location", target_id: "prz" },
    };
    fireEvent.click(screen.getByTestId("fake-scan"));
    await waitFor(() => expect(h.scanResult.current).toBe("scanIsReceiving"));
    h.scanLookup.current = {
      id: "q",
      token: "t",
      label: null,
      status: "active",
      assignment: { target_type: "inventory.container", target_id: "c2" },
    };
    fireEvent.click(screen.getByTestId("fake-scan"));
    await waitFor(() => expect(h.scanResult.current).toBe("scanNotLocation"));
  });

  it("bulk material goes to its fixed bin, reserved, with partial quantity allowed", async () => {
    h.putaway.mockResolvedValue({ success: true, data: { mode: "bulk" } });
    openFor(clips);
    expect(screen.getByTestId("putaway-outcome")).toHaveTextContent("outcome.bulkReserved");
    fireEvent.change(screen.getByTestId("putaway-qty"), { target: { value: "25" } });
    expect(screen.getByTestId("putaway-confirm")).toBeDisabled();
    fireEvent.change(screen.getByTestId("putaway-qty"), { target: { value: "15" } });
    fireEvent.click(screen.getByTestId("putaway-confirm"));
    await waitFor(() =>
      expect(h.putaway).toHaveBeenCalledWith({
        variantId: "v-clips",
        quantity: 15,
        destinationLocationId: "bin",
        repairOrderLineId: "rol-2",
      })
    );
  });

  it("shows the translated error and keeps the list on a rejected putaway", async () => {
    h.putaway.mockResolvedValue({ success: false, error: "not_enough" });
    openFor(clips);
    fireEvent.click(screen.getByTestId("putaway-confirm"));
    await waitFor(() => expect(h.toastError).toHaveBeenCalledWith("not_enough"));
    expect(h.refresh).not.toHaveBeenCalled();
  });
});

describe("PutawayWorkspace — internal orders", () => {
  it("a ZW held here is its own row: nothing to put away, it is shipped", () => {
    renderBoard([zwPart(null)], true, ZW1);
    const panel = screen.getByTestId("putaway-panel-internal");
    expect(panel.textContent).toContain("board.internalFor");
    expect(within(panel).queryByTestId("putaway-open")).toBeNull();
    expect(screen.getByTestId("putaway-internal-ship")).toBeInTheDocument();
  });

  it("says a ZW part is in transit and offers no second shipment", () => {
    renderBoard([zwPart({ id: "bt-1", number: "BT-000003", status: "in_transit" })], true, ZW1);
    expect(screen.getByTestId("putaway-internal-transfer").textContent).toContain(
      "board.internalInTransit"
    );
    expect(screen.queryByTestId("putaway-internal-ship")).toBeNull();
  });
});

describe("PutawayWorkspace — phone list", () => {
  it("counts what is left of the whole order and shortens its number", () => {
    const rows = putawayRows([bumper], {
      ...orders,
      [RO1]: { ...orders[RO1], placedLineIds: ["rol-7", "rol-8", "rol-1"] },
    });
    expect(rowProgress(rows[0])).toEqual({ left: 1, total: 3 });
    expect(shortNumber(ZL1)).toBe("184213");
    expect(shortNumber("184213")).toBe("184213");
  });

  it("orders tab: Lp, short number with jednostka/magazyn, where it lies, left of total", () => {
    renderBoard([bumper, fender, free]);
    const phone = screen.getByTestId("putaway-phone");
    const rows = within(phone).getAllByTestId("putaway-phone-row");
    expect(rows.map((r) => r.textContent)).toEqual([
      "1184213/3112/115ZLC-011/ 1",
      "2184257/3332none1/ 1",
    ]);
    expect(rows[0].getAttribute("href")).toContain(`selected=${RO1}`);
    expect(within(phone).getByTestId("putaway-phone-tab-wolne").textContent).toBe("tabs.free 1");
  });

  it("free tab lists each part; a tap opens its putaway", () => {
    render(
      <NuqsTestingAdapter searchParams={{ widok: "wolne" }}>
        <PutawayWorkspace
          path="/dashboard/warehouse/putaway"
          set={set}
          layout={defaultLayout(set)}
          widths={{}}
          cookie="test_putaway"
          labels={labels}
          branchId="b1"
          organizationId="o1"
          receivingLocationId="prz"
          items={[bumper, free]}
          orders={orders}
          loadError={false}
          canOperate
        />
      </NuqsTestingAdapter>
    );
    const rows = within(screen.getByTestId("putaway-phone")).getAllByTestId("putaway-phone-row");
    expect(rows.map((r) => r.textContent)).toEqual(["1FREE-1none3"]);
    fireEvent.click(rows[0]);
    expect(screen.getByTestId("putaway-dialog")).toBeInTheDocument();
  });

  it("a search spans every tab", () => {
    render(
      <NuqsTestingAdapter searchParams={{ q: "FREE" }}>
        <PutawayWorkspace
          path="/dashboard/warehouse/putaway"
          set={set}
          layout={defaultLayout(set)}
          widths={{}}
          cookie="test_putaway"
          labels={labels}
          branchId="b1"
          organizationId="o1"
          receivingLocationId="prz"
          items={[bumper, free]}
          orders={orders}
          loadError={false}
          canOperate
        />
      </NuqsTestingAdapter>
    );
    const phone = screen.getByTestId("putaway-phone");
    expect(within(phone).queryByRole("tablist")).toBeNull();
    expect(
      within(phone)
        .getAllByTestId("putaway-phone-row")
        .map((r) => r.textContent)
    ).toEqual(["1FREE-1none3"]);
  });
});
