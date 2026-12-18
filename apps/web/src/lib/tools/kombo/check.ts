import { normalizePartNumber } from "./normalize";
import { komboStatus, suggestSources, type SourcePick } from "./status";
import type {
  GroupStockItem,
  GroupStockLot,
  GroupStockRule,
  KomboStatus,
  OrderLine,
} from "./types";

/** One line of the "Sprawdź zamówienie" screen. */
export interface CheckRow {
  /** Normalized number, the row's key */
  key: string;
  /** The number as the person or the order file wrote it */
  number: string;
  name: string | null;
  qty: number | null;
  importerQty: number | null;
  status: KomboStatus;
  item: GroupStockItem | null;
  /** Where to take the part from, best first (other branches only) */
  sources: SourcePick[];
  /** Our own lots, when we have the part */
  ownLots: GroupStockLot[];
  /** Locations of other branches that hold the part */
  locations: number;
}

/** Order of statuses on the screen, the ones that need action first. */
export const KOMBO_STATUS_ORDER: KomboStatus[] = ["rejects", "aging", "in_group", "own", "none"];

/**
 * Joins the order lines with the search result. Every line gets a row, in
 * the order of the lines; a number the group does not hold is "none".
 */
export function buildCheckRows(
  lines: OrderLine[],
  items: GroupStockItem[],
  rule: Pick<GroupStockRule, "warn_days" | "skip_unavailable">
): CheckRow[] {
  const byNumber = new Map(items.map((i) => [i.number, i]));
  const seen = new Set<string>();
  const rows: CheckRow[] = [];
  for (const line of lines) {
    const key = normalizePartNumber(line.partNumber);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const item = byNumber.get(key) ?? null;
    const status: KomboStatus = item ? komboStatus(item, rule.warn_days) : "none";
    const sources = item ? suggestSources(item, line.qty ?? 1, rule.skip_unavailable) : [];
    rows.push({
      key,
      number: line.partNumber,
      name: line.name ?? item?.part_name ?? null,
      qty: line.qty,
      importerQty: line.importerQty,
      status,
      item,
      sources,
      ownLots: item ? item.lots.filter((l) => l.is_own) : [],
      locations: item
        ? new Set(item.lots.filter((l) => !l.is_own).map((l) => l.location ?? l.warehouse)).size
        : 0,
    });
  }
  return rows;
}

/** The lot shown as "best source": the first suggestion, else the oldest lot elsewhere. */
export function bestLot(row: CheckRow): GroupStockLot | null {
  if (row.sources.length) return row.sources[0].lot;
  const other = row.item?.lots.filter((l) => !l.is_own) ?? [];
  return other.sort((a, b) => b.days - a.days)[0] ?? null;
}

/**
 * Lots of other branches for the detail panel: the suggested ones first, in
 * the order of the suggestion, then the rest, blocking and oldest first.
 */
export function otherLots(row: CheckRow): { lot: GroupStockLot; pick: number | null }[] {
  const picked = new Map(row.sources.map((s) => [s.lot, s.qty]));
  const rest = (row.item?.lots ?? [])
    .filter((l) => !l.is_own && !picked.has(l))
    .sort((a, b) => Number(b.blocks) - Number(a.blocks) || b.days - a.days || b.value - a.value)
    .map((lot) => ({ lot, pick: null as number | null }));
  return [...row.sources.map((s) => ({ lot: s.lot, pick: s.qty as number | null })), ...rest];
}

export function countStatuses(rows: CheckRow[]): Record<KomboStatus, number> {
  const out: Record<KomboStatus, number> = { rejects: 0, aging: 0, in_group: 0, own: 0, none: 0 };
  for (const r of rows) out[r.status] += 1;
  return out;
}

/**
 * Rows as tab-separated text for Excel: one line per suggested lot, or one
 * line per part when there is nothing to suggest.
 */
export function checkRowsToTsv(
  rows: CheckRow[],
  labels: { header: string[]; status: Record<KomboStatus, string> }
): string {
  const clean = (v: unknown) => String(v ?? "").replace(/[\t\r\n]+/g, " ");
  const lines = [labels.header.join("\t")];
  for (const r of rows) {
    const base = [r.number, r.name, r.qty ?? "", labels.status[r.status]];
    if (!r.sources.length) {
      lines.push([...base, "", "", "", "", ""].map(clean).join("\t"));
      continue;
    }
    for (const s of r.sources) {
      lines.push(
        [...base, s.lot.location ?? "", s.lot.warehouse, s.lot.doc_number, s.lot.days, s.qty]
          .map(clean)
          .join("\t")
      );
    }
  }
  return lines.join("\n");
}
