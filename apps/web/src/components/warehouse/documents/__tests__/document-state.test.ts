import { describe, expect, it } from "vitest";
import type { ReservationLineView } from "@/server/services/inventory-reservations.service";
import type { BlockLineView } from "@/server/services/inventory-blocks.service";
import type { InternalOrderView } from "@/server/services/internal-orders.service";
import {
  blockDocuments,
  blockListPage,
  internalOrderListPage,
  loadBlockListState,
  loadInternalOrderListState,
  loadReservationListState,
  reservationDocuments,
  reservationListPage,
} from "../document-state";

const reservation = (over: Partial<ReservationLineView> = {}): ReservationLineView => ({
  reservationLineId: "rl1",
  reservationId: "r1",
  reservationNumber: "REZ/2026/000100",
  repairOrderLineId: "rol1",
  variantId: "v1",
  locationId: "l1",
  openQuantity: 1,
  allocatedQuantity: 2,
  createdAt: "2026-12-01T10:00:00Z",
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
  createdAt: "2026-12-02T10:00:00Z",
  sku: "7L6868243",
  productId: "p1",
  productName: "KLIP",
  unitCode: "szt",
  locationCode: "REKL",
  locationName: "Reklamacje",
  ...over,
});

const order = (over: Partial<InternalOrderView> = {}): InternalOrderView => ({
  id: "o1",
  number: "ZW/1/26",
  externalNumber: "ZW(115)/7/26/3112",
  externalZlNumber: null,
  warehouseCode: "115",
  repairOrderId: "ro1",
  repairOrderZl: "ZL/1/26/3112/BL",
  clientKind: "person" as InternalOrderView["clientKind"],
  clientName: "COMPET",
  clientPartyId: null,
  destinationCode: null,
  status: "open",
  source: "manual",
  notes: null,
  createdAt: "2026-12-03T10:00:00Z",
  lines: [],
  receipts: [],
  ...over,
});

describe("reservation documents", () => {
  const lines = [
    reservation(),
    reservation({ reservationLineId: "rl2", sku: "AAA", productName: "Listwa", openQuantity: 4 }),
    reservation({
      reservationLineId: "rl3",
      reservationId: "r2",
      reservationNumber: "REZ/2026/000101",
      repairOrderId: null,
      zlNumber: null,
      internalOrderId: "o9",
      internalOrderNumber: "ZW/9/26",
      internalOrderDestination: "3252",
      clientName: null,
    }),
  ];

  it("groups the lines into one row per REZ with its totals", () => {
    const docs = reservationDocuments(lines);
    expect(docs).toHaveLength(2);
    expect(docs[0]).toMatchObject({
      number: "REZ/2026/000100",
      parts: 2,
      quantity: 9,
      inContainer: 4,
    });
    expect(docs[1]).toMatchObject({ for: "internal_order", target: "ZW/9/26 → 3252" });
  });

  it("searches the parts of a document and filters by what it is for", () => {
    const docs = reservationDocuments(lines);
    const byPart = reservationListPage(docs, loadReservationListState({ q: "listwa" }));
    expect(byPart.rows.map((d) => d.number)).toEqual(["REZ/2026/000100"]);
    const forZw = reservationListPage(docs, loadReservationListState({ dla: "internal_order" }));
    expect(forZw.rows.map((d) => d.number)).toEqual(["REZ/2026/000101"]);
  });
});

describe("block documents", () => {
  it("finds a block by its reference and filters by reason", () => {
    const docs = blockDocuments([
      block(),
      block({
        blockLineId: "bl2",
        blockId: "b2",
        blockNumber: "BLK/2026/000006",
        reasonCode: "damaged",
        referenceNumber: "HD-0001",
        description: null,
      }),
    ]);
    const reason = (code: string) => code;
    expect(blockListPage(docs, loadBlockListState({ q: "0087" }), reason).rows).toHaveLength(1);
    expect(
      blockListPage(docs, loadBlockListState({ powod: "damaged" }), reason).rows.map(
        (d) => d.number
      )
    ).toEqual(["BLK/2026/000006"]);
  });
});

describe("internal orders", () => {
  it("filters by kind and status and searches the AutoStacja number", () => {
    const orders = [
      order(),
      order({
        id: "o2",
        number: "ZW/2/26",
        repairOrderId: null,
        destinationCode: "3252",
        status: "completed",
        externalNumber: "ZW(315)/1/26/3332",
      }),
    ];
    expect(
      internalOrderListPage(orders, loadInternalOrderListState({ rodzaj: "standalone" })).rows.map(
        (o) => o.id
      )
    ).toEqual(["o2"]);
    expect(
      internalOrderListPage(orders, loadInternalOrderListState({ status: "open" })).rows.map(
        (o) => o.id
      )
    ).toEqual(["o1"]);
    expect(
      internalOrderListPage(orders, loadInternalOrderListState({ q: "3332" })).rows.map((o) => o.id)
    ).toEqual(["o2"]);
  });
});
