import type { GroupStockItem, GroupStockLot, KomboStatus } from "./types";

/**
 * Status of a part on the Kombo screen:
 *  - rejects: AutoStacja will reject the order line (a lot elsewhere meets the rule)
 *  - own: we have it in our own warehouses
 *  - aging: lies in the group, at least `warnDays` old, below the rule
 *  - in_group: lies in the group, fresh
 *  - none: not in the group file
 */
export function komboStatus(item: GroupStockItem, warnDays: number): KomboStatus {
  if (item.rejects) return "rejects";
  if (item.own_qty > 0) return "own";
  if (item.group_qty <= 0) return "none";
  if ((item.max_days ?? 0) >= warnDays) return "aging";
  return "in_group";
}

export interface SourcePick {
  lot: GroupStockLot;
  /** How many pieces to ask for from this lot */
  qty: number;
}

/**
 * Suggests where to take `needed` pieces from: lots in other branches, the
 * ones that block the order first, then the oldest. A lot is limited by the
 * part's available quantity in its warehouse (ILOSC_DYSP), shared by the
 * lots of that warehouse. With `skipUnavailable`, lots with nothing
 * available are not suggested. Returns as few lots as the order needs.
 */
export function suggestSources(
  item: GroupStockItem,
  needed: number,
  skipUnavailable: boolean
): SourcePick[] {
  const left = new Map<string, number>();
  const candidates = item.lots
    .filter((l) => !l.is_own && l.qty > 0)
    .sort((a, b) => Number(b.blocks) - Number(a.blocks) || b.days - a.days || b.value - a.value);
  const picks: SourcePick[] = [];
  let rest = needed > 0 ? needed : 1;
  for (const lot of candidates) {
    if (rest <= 0) break;
    if (!left.has(lot.warehouse_id))
      left.set(lot.warehouse_id, lot.qty_available ?? Number.POSITIVE_INFINITY);
    const available = left.get(lot.warehouse_id)!;
    if (skipUnavailable && available <= 0) continue;
    const take = Math.min(rest, lot.qty, skipUnavailable ? available : lot.qty);
    if (take <= 0) continue;
    picks.push({ lot, qty: take });
    left.set(lot.warehouse_id, available - take);
    rest -= take;
  }
  return picks;
}
