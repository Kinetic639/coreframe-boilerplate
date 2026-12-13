import {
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
import type { ReceivingPendingItem } from "@/server/services/inventory-receiving.service";
import { isContainerPart, type RepairOrderInfo } from "./putaway-utils";

// The putaway list ("Do rozlokowania"): one row per thing to clear from the
// receiving zone -- a repair order (its parts go to its containers), a ZW
// held here, the parts that have a fixed location, and the rest of the free
// stock. Its whole state is the address, like the warehouse document lists.

/**
 * What a row asks for, in the order the zone is worked through: orders that
 * already lie somewhere (add to them), orders with nothing put away yet (a
 * new place), parts with a fixed location, free stock, ZW held for others.
 */
export const PUTAWAY_KINDS = ["add", "new", "fixed", "free", "internal"] as const;
export type PutawayKind = (typeof PUTAWAY_KINDS)[number];
const KIND_RANK: Record<PutawayKind, number> = { add: 0, new: 1, fixed: 2, free: 3, internal: 4 };

/** Rows without an id of their own (the list keeps ids as uuids). */
export const FIXED_ROW_ID = "00000000-0000-4000-8000-00000000f001";
export const FREE_ROW_ID = "00000000-0000-4000-8000-00000000f002";

/** The phone list's tabs: orders (and ZW), free stock, parts with a fixed place. */
export const PUTAWAY_VIEWS = ["zlecenia", "wolne", "stale"] as const;
export type PutawayView = (typeof PUTAWAY_VIEWS)[number];

export const PUTAWAY_SORTS = ["todo", "order", "parts", "arrived"] as const;
const PAGE_SIZES = [20, 50, 100] as const;

export const putawayParsers = {
  q: parseAsString.withDefault(""),
  strona: parseAsInteger.withDefault(1),
  wierszy: parseAsNumberLiteral(PAGE_SIZES).withDefault(50),
  direction: parseAsStringLiteral(["asc", "desc"] as const).withDefault("asc"),
  selected: parseAsUuid,
  sort: parseAsStringLiteral(PUTAWAY_SORTS).withDefault("todo"),
  co: parseAsArrayOf(parseAsStringLiteral(PUTAWAY_KINDS)).withDefault([]),
  jednostka: parseAsArrayOf(parseAsString).withDefault([]),
  dostawa: parseAsArrayOf(parseAsString).withDefault([]),
  widok: parseAsStringLiteral(PUTAWAY_VIEWS).withDefault("zlecenia"),
};
export type PutawayListState = inferParserType<typeof putawayParsers>;
const serialize = createSerializer(putawayParsers);
export function putawayListHref(
  path: string,
  state: PutawayListState,
  patch: Partial<PutawayListState> = {}
) {
  return serialize(path, { ...state, ...patch });
}

export type PutawayPlace = {
  /** A container of the order; null: the order's parts lie loose there (bulk). */
  container: { id: string; code: string; status: string } | null;
  location: { id: string; code: string | null; name: string | null };
};

export interface PutawayRow {
  id: string;
  kind: PutawayKind;
  repairOrderId: string | null;
  internalOrder: ReceivingPendingItem["internalOrder"];
  /** ZL number as stored (ZL/174340/26/3112/BL), or the ZW number. */
  number: string | null;
  clientName: string | null;
  brand: string | null;
  unitCode: string | null;
  unitName: string | null;
  warehouseCodes: string[];
  items: ReceivingPendingItem[];
  /** Where the order already lies: its active containers, its loose places. */
  places: PutawayPlace[];
  documents: string[];
  /** When the newest of its parts came into the zone. */
  arrivedAt: string | null;
  /** Every active container of the order, also those not on a shelf yet, with what is in it. */
  containers: RepairOrderInfo["containers"];
  /** Order lines of a repair order already put away outside the zone. */
  placedLineIds: string[];
}

/** The documents (PZ, MM...) that brought an item into the receiving zone. */
export function documentNumbers(item: ReceivingPendingItem): string[] {
  return [
    ...new Set((item.sources ?? []).map((s) => s.documentNumber).filter((n): n is string => !!n)),
  ];
}

/** The jednostka in a repair-order number: ZL/174340/26/3112/BL -> 3112. */
export function unitOfNumber(number: string | null | undefined): string | null {
  const parts = (number ?? "").split("/");
  return parts.length >= 4 && /^\d{3,5}$/.test(parts[3]) ? parts[3] : null;
}

/** A repair-order number as people say it: ZL/174340/26/3112/BL stays, 184213 -> ZL 184213. */
export function orderLabel(number: string | null | undefined) {
  if (!number) return "ZL —";
  return number.includes("/") ? number : `ZL ${number}`;
}

function newest(dates: (string | null | undefined)[]) {
  return dates.reduce<string | null>((a, b) => (b && (!a || b > a) ? b : a), null);
}

function base(id: string, kind: PutawayKind): PutawayRow {
  return {
    id,
    kind,
    repairOrderId: null,
    internalOrder: null,
    number: null,
    clientName: null,
    brand: null,
    unitCode: null,
    unitName: null,
    warehouseCodes: [],
    items: [],
    places: [],
    documents: [],
    arrivedAt: null,
    placedLineIds: [],
    containers: [],
  };
}

function finish(row: PutawayRow): PutawayRow {
  row.documents = [...new Set(row.items.flatMap(documentNumbers))].sort();
  row.arrivedAt = newest(row.items.flatMap((i) => (i.sources ?? []).map((s) => s.postedAt)));
  return row;
}

/** Every row of the list, from what waits in the zone and what is known of its orders. */
export function putawayRows(
  items: ReceivingPendingItem[],
  orders: Record<string, RepairOrderInfo>
): PutawayRow[] {
  const byOrder = new Map<string, PutawayRow>();
  const internal = new Map<string, PutawayRow>();
  const fixed = base(FIXED_ROW_ID, "fixed");
  const free = base(FREE_ROW_ID, "free");

  for (const item of items) {
    if (item.internalOrder) {
      const zw = item.internalOrder;
      const row = internal.get(zw.id) ?? {
        ...base(zw.id, "internal"),
        internalOrder: zw,
        number: zw.number,
        clientName: zw.client,
      };
      row.items.push(item);
      internal.set(zw.id, row);
    } else if (isContainerPart(item) && item.repairOrderId) {
      let row = byOrder.get(item.repairOrderId);
      if (!row) {
        const info = orders[item.repairOrderId];
        const places: PutawayPlace[] = [
          ...(info?.containers ?? [])
            .filter((c) => c.status === "active" && !!c.location)
            .map((c) => ({
              container: { id: c.id, code: c.code, status: c.status },
              location: c.location!,
            })),
          ...(info?.looseLocations ?? []).map((l) => ({ container: null, location: l })),
        ];
        const number = info?.zlNumber ?? item.zlNumber;
        row = {
          ...base(item.repairOrderId, places.length > 0 ? "add" : "new"),
          repairOrderId: item.repairOrderId,
          number,
          clientName: info?.clientName ?? null,
          brand: info?.vehicleBrand ?? item.vehicleBrand,
          unitCode: info?.unitCode ?? unitOfNumber(number),
          unitName: info?.unitName ?? null,
          warehouseCodes: info?.warehouseCodes ?? [],
          places,
          placedLineIds: info?.placedLineIds ?? [],
          containers: info?.containers ?? [],
        };
        byOrder.set(item.repairOrderId, row);
      }
      row.items.push(item);
    } else if (item.defaultLocation) {
      fixed.items.push(item);
    } else {
      free.items.push(item);
    }
  }

  return [
    ...byOrder.values(),
    ...(fixed.items.length ? [fixed] : []),
    ...(free.items.length ? [free] : []),
    ...internal.values(),
  ].map(finish);
}

/**
 * How much of an order is left: its order lines still in the zone, of all
 * its lines (those plus the ones already put away). Other rows: their parts.
 */
export function rowProgress(row: PutawayRow) {
  const left = row.items.length;
  if (!row.repairOrderId) return { left, total: left };
  const lines = new Set(row.placedLineIds);
  for (const item of row.items) if (item.repairOrderLineId) lines.add(item.repairOrderLineId);
  return { left, total: Math.max(left, lines.size) };
}

/** The order number as the phone list shows it: ZL/24518/26/3332/BL -> 24518. */
export function shortNumber(number: string | null | undefined) {
  if (!number) return "—";
  return number.includes("/") ? number.split("/")[1] || number : number;
}

/** The digits of a search, so "518" finds ZL/174518/26/3112/BL. */
function digitsMatch(search: string, number: string | null) {
  const q = search.trim();
  if (!/^\d+$/.test(q) || !number) return false;
  const main = number.split("/")[1] ?? number;
  return main.replace(/\D/g, "").includes(q);
}

export function putawayListPage(rows: PutawayRow[], state: PutawayListState) {
  return pageOf(putawayMatching(rows, state), state.strona, state.wierszy);
}

/** Every row that passes the filters and the search, sorted. */
export function putawayMatching(rows: PutawayRow[], state: PutawayListState) {
  const matching = rows.filter(
    (row) =>
      (!state.co.length || (state.co as string[]).includes(row.kind)) &&
      (!state.jednostka.length || (!!row.unitCode && state.jednostka.includes(row.unitCode))) &&
      (!state.dostawa.length || row.documents.some((d) => state.dostawa.includes(d))) &&
      (digitsMatch(state.q, row.number) ||
        matchesSearch(
          state.q,
          row.number,
          row.clientName,
          row.brand,
          row.unitCode,
          row.unitName,
          ...row.documents,
          ...row.places.map((p) => p.location.code),
          ...row.places.map((p) => p.container?.code)
        ) ||
        row.items.some((i) => matchesSearch(state.q, i.sku, i.productName)))
  );
  return sortRows(
    matching,
    (row) =>
      state.sort === "parts"
        ? row.items.length
        : state.sort === "order"
          ? (row.number ?? "")
          : state.sort === "arrived"
            ? (row.arrivedAt ?? "")
            : `${KIND_RANK[row.kind]}:${row.number ?? ""}`,
    state.direction,
    (row) => row.id
  );
}

export function putawayColumnSet(labels: Record<string, string>): ColumnSet<string> {
  const widths: Record<string, number> = {
    todo: 125,
    unit: 175,
    client: 200,
    parts: 105,
    places: 200,
    documents: 160,
    arrived: 120,
  };
  const ids = Object.keys(widths);
  return {
    ids,
    labels: Object.fromEntries(ids.map((id) => [id, labels[`column_${id}`]])),
    widths,
    shownByDefault: ids.filter((id) => id !== "arrived"),
    pinned: { id: "order", label: labels.column_order, width: 200 },
  };
}
