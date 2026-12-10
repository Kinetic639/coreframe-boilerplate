import {
  createLoader,
  createSerializer,
  parseAsArrayOf,
  parseAsInteger,
  parseAsNumberLiteral,
  parseAsString,
  parseAsStringLiteral,
  type inferParserType,
} from "nuqs/server";
import type { ColumnSet } from "@/components/data-table/columns";
import { matchesSearch, pageOf, parseAsUuid, sortRows } from "@/components/data-table/local-list";
import type { InternalOrderView } from "@/server/services/internal-orders.service";
import type { ReservationLineView } from "@/server/services/inventory-reservations.service";
import type { BlockLineView, BlockReasonCode } from "@/server/services/inventory-blocks.service";

// The warehouse document lists (ZW, reservations, blocks): each list's whole
// state is its address -- the search, its filters, the sort, the page and the
// document open beside the list. Every document of the branch is loaded.

const PAGE_SIZES = [20, 50, 100] as const;
const direction = parseAsStringLiteral(["asc", "desc"] as const).withDefault("desc");
const common = {
  q: parseAsString.withDefault(""),
  strona: parseAsInteger.withDefault(1),
  wierszy: parseAsNumberLiteral(PAGE_SIZES).withDefault(50),
  direction,
  selected: parseAsUuid,
};

function columnSet(
  labels: Record<string, string>,
  pinned: { id: string; width: number },
  widths: Record<string, number>,
  hidden: string[] = []
): ColumnSet<string> {
  const ids = Object.keys(widths);
  return {
    ids,
    labels: Object.fromEntries(ids.map((id) => [id, labels[`column_${id}`]])),
    widths,
    shownByDefault: ids.filter((id) => !hidden.includes(id)),
    pinned: { id: pinned.id, label: labels[`column_${pinned.id}`], width: pinned.width },
  };
}

function oldest(dates: string[]) {
  return dates.reduce((a, b) => (a < b ? a : b));
}

function byDocument<T>(lines: T[], idOf: (line: T) => string) {
  const groups = new Map<string, T[]>();
  for (const line of lines) {
    const id = idOf(line);
    const group = groups.get(id);
    if (group) group.push(line);
    else groups.set(id, [line]);
  }
  return [...groups.entries()].map(([id, group]) => ({ id, lines: group }));
}

// ── Reservations (REZ) ─────────────────────────────────────────────────────

export const RESERVATION_FOR = ["repair_order", "internal_order", "none"] as const;
export type ReservationFor = (typeof RESERVATION_FOR)[number];
export const RESERVATION_SORTS = ["number", "parts", "quantity", "created_at"] as const;

export const reservationParsers = {
  ...common,
  sort: parseAsStringLiteral(RESERVATION_SORTS).withDefault("created_at"),
  dla: parseAsArrayOf(parseAsStringLiteral(RESERVATION_FOR)).withDefault([]),
};
export type ReservationListState = inferParserType<typeof reservationParsers>;
export const loadReservationListState = createLoader(reservationParsers);
const serializeReservations = createSerializer(reservationParsers);
export function reservationListHref(
  path: string,
  state: ReservationListState,
  patch: Partial<ReservationListState> = {}
) {
  return serializeReservations(path, { ...state, ...patch });
}

export interface ReservationDocument {
  id: string;
  number: string;
  for: ReservationFor;
  /** ZL number, or "ZW → branch" for a ZW without repair order. */
  target: string | null;
  repairOrderId: string | null;
  internalOrderId: string | null;
  clientName: string | null;
  parts: number;
  quantity: number;
  inContainer: number;
  createdAt: string;
  lines: ReservationLineView[];
}

export function reservationDocuments(lines: ReservationLineView[]): ReservationDocument[] {
  return byDocument(lines, (line) => line.reservationId).map(({ id, lines: group }) => {
    const first = group[0];
    const zw = first.internalOrderNumber
      ? `${first.internalOrderNumber}${first.internalOrderDestination ? ` → ${first.internalOrderDestination}` : ""}`
      : null;
    return {
      id,
      number: first.reservationNumber,
      for: first.repairOrderId ? "repair_order" : first.internalOrderId ? "internal_order" : "none",
      target: first.zlNumber ?? zw,
      repairOrderId: first.repairOrderId,
      internalOrderId: first.internalOrderId ?? null,
      clientName: first.clientName,
      parts: group.length,
      quantity: group.reduce((sum, l) => sum + l.openQuantity + l.allocatedQuantity, 0),
      inContainer: group.reduce((sum, l) => sum + l.allocatedQuantity, 0),
      createdAt: oldest(group.map((l) => l.createdAt)),
      lines: group,
    };
  });
}

export function reservationListPage(rows: ReservationDocument[], state: ReservationListState) {
  const matching = rows.filter(
    (doc) =>
      (!state.dla.length || (state.dla as string[]).includes(doc.for)) &&
      (matchesSearch(state.q, doc.number, doc.target, doc.clientName) ||
        doc.lines.some((l) =>
          matchesSearch(
            state.q,
            l.sku,
            l.productName,
            l.partName,
            l.internalOrderNumber,
            l.locationCode,
            l.locationName
          )
        ))
  );
  const sorted = sortRows(
    matching,
    (doc) => (state.sort === "created_at" ? doc.createdAt : doc[state.sort]),
    state.direction,
    (doc) => doc.id
  );
  return pageOf(sorted, state.strona, state.wierszy);
}

export function reservationColumnSet(labels: Record<string, string>) {
  return columnSet(
    labels,
    { id: "document", width: 200 },
    { for: 200, client: 220, parts: 100, quantity: 100, in_container: 120, created_at: 110 }
  );
}

// ── Blocks (BLK) ───────────────────────────────────────────────────────────

export const BLOCK_REASONS: readonly BlockReasonCode[] = [
  "quality_check",
  "supplier_complaint",
  "damaged",
  "delivery_mismatch",
  "other",
];
export const BLOCK_SORTS = ["number", "reason", "parts", "quantity", "created_at"] as const;

export const blockParsers = {
  ...common,
  sort: parseAsStringLiteral(BLOCK_SORTS).withDefault("created_at"),
  powod: parseAsArrayOf(parseAsStringLiteral(BLOCK_REASONS)).withDefault([]),
};
export type BlockListState = inferParserType<typeof blockParsers>;
export const loadBlockListState = createLoader(blockParsers);
const serializeBlocks = createSerializer(blockParsers);
export function blockListHref(
  path: string,
  state: BlockListState,
  patch: Partial<BlockListState> = {}
) {
  return serializeBlocks(path, { ...state, ...patch });
}

export interface BlockDocument {
  id: string;
  number: string;
  reason: BlockReasonCode;
  reference: string | null;
  description: string | null;
  parts: number;
  quantity: number;
  createdAt: string;
  lines: BlockLineView[];
}

export function blockDocuments(lines: BlockLineView[]): BlockDocument[] {
  return byDocument(lines, (line) => line.blockId).map(({ id, lines: group }) => {
    const first = group[0];
    return {
      id,
      number: first.blockNumber,
      reason: first.reasonCode,
      reference: first.referenceNumber,
      description: first.description,
      parts: group.length,
      quantity: group.reduce((sum, l) => sum + l.openQuantity, 0),
      createdAt: oldest(group.map((l) => l.createdAt)),
      lines: group,
    };
  });
}

export function blockListPage(
  rows: BlockDocument[],
  state: BlockListState,
  reasonLabel: (code: BlockReasonCode) => string
) {
  const matching = rows.filter(
    (doc) =>
      (!state.powod.length || state.powod.includes(doc.reason)) &&
      (matchesSearch(
        state.q,
        doc.number,
        doc.reference,
        doc.description,
        reasonLabel(doc.reason)
      ) ||
        doc.lines.some((l) =>
          matchesSearch(state.q, l.sku, l.productName, l.locationCode, l.locationName)
        ))
  );
  const sorted = sortRows(
    matching,
    (doc) =>
      state.sort === "created_at"
        ? doc.createdAt
        : state.sort === "reason"
          ? reasonLabel(doc.reason)
          : doc[state.sort],
    state.direction,
    (doc) => doc.id
  );
  return pageOf(sorted, state.strona, state.wierszy);
}

export function blockColumnSet(labels: Record<string, string>) {
  return columnSet(
    labels,
    { id: "document", width: 200 },
    { reason: 220, reference: 160, description: 260, parts: 100, quantity: 100, created_at: 110 }
  );
}

// ── Internal orders (ZW) ───────────────────────────────────────────────────

export const ZW_KINDS = ["repair_order", "standalone"] as const;
export const ZW_STATUSES = ["open", "completed", "cancelled"] as const;
export const ZW_SORTS = ["number", "external", "client", "created_at", "lines"] as const;

export const internalOrderParsers = {
  ...common,
  sort: parseAsStringLiteral(ZW_SORTS).withDefault("created_at"),
  rodzaj: parseAsArrayOf(parseAsStringLiteral(ZW_KINDS)).withDefault([]),
  status: parseAsArrayOf(parseAsStringLiteral(ZW_STATUSES)).withDefault([]),
};
export type InternalOrderListState = inferParserType<typeof internalOrderParsers>;
export const loadInternalOrderListState = createLoader(internalOrderParsers);
const serializeInternalOrders = createSerializer(internalOrderParsers);
export function internalOrderListHref(
  path: string,
  state: InternalOrderListState,
  patch: Partial<InternalOrderListState> = {}
) {
  return serializeInternalOrders(path, { ...state, ...patch });
}

export function internalOrderListPage(rows: InternalOrderView[], state: InternalOrderListState) {
  const matching = rows.filter(
    (order) =>
      (!state.rodzaj.length ||
        state.rodzaj.includes(order.repairOrderId ? "repair_order" : "standalone")) &&
      (!state.status.length || state.status.includes(order.status)) &&
      matchesSearch(
        state.q,
        order.number,
        order.externalNumber,
        order.clientName,
        order.destinationCode,
        order.externalZlNumber,
        order.repairOrderZl
      )
  );
  const valueOf = (order: InternalOrderView) => {
    switch (state.sort) {
      case "number":
        return order.number;
      case "external":
        return order.externalNumber;
      case "client":
        return order.clientName;
      case "lines":
        return order.lines.length;
      default:
        return order.createdAt;
    }
  };
  const sorted = sortRows(matching, valueOf, state.direction, (order) => order.id);
  return pageOf(sorted, state.strona, state.wierszy);
}

export function internalOrderColumnSet(labels: Record<string, string>) {
  return columnSet(
    labels,
    { id: "order", width: 200 },
    {
      external: 160,
      for: 200,
      client: 220,
      status: 120,
      created_at: 150,
      lines: 90,
      reserved: 90,
      issued: 90,
    }
  );
}
