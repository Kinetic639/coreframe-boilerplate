import type { WarehouseLocation } from "@/lib/warehouse/location-tree";

/**
 * The locations tree as rows (the list, the narrow list beside a record and
 * the parent picker draw it the same way). Pure, so it is tested alone.
 */

export interface TreeRow {
  location: WarehouseLocation;
  depth: number;
  hasChildren: boolean;
  expanded: boolean;
  /** With a search: the row matches it (its ancestors are shown greyed out). */
  match: boolean;
}

export interface StockSummary {
  /** On the location itself. */
  directQuantity: number;
  directSkus: number;
  /** The location and everything under it. */
  totalQuantity: number;
  totalSkus: number;
}

type Children = Map<string | null, WarehouseLocation[]>;

function byOrder(a: WarehouseLocation, b: WarehouseLocation) {
  return (
    (a.sort_order ?? 0) - (b.sort_order ?? 0) ||
    (a.code ?? a.name).localeCompare(b.code ?? b.name, "pl", { numeric: true })
  );
}

/** Children of every location (null: the top level), each list in tree order. */
export function childrenIndex(locations: WarehouseLocation[]): Children {
  const ids = new Set(locations.map((l) => l.id));
  const out: Children = new Map();
  for (const location of locations) {
    const parent = location.parent_id && ids.has(location.parent_id) ? location.parent_id : null;
    const bucket = out.get(parent);
    if (bucket) bucket.push(location);
    else out.set(parent, [location]);
  }
  for (const bucket of out.values()) bucket.sort(byOrder);
  return out;
}

/** The location and its ancestors, from the top down. */
export function locationPath(
  byId: Map<string, WarehouseLocation>,
  id: string | null | undefined
): WarehouseLocation[] {
  const out: WarehouseLocation[] = [];
  const seen = new Set<string>();
  let current = id ? byId.get(id) : undefined;
  while (current && !seen.has(current.id)) {
    seen.add(current.id);
    out.unshift(current);
    current = current.parent_id ? byId.get(current.parent_id) : undefined;
  }
  return out;
}

export function descendantIds(children: Children, id: string): string[] {
  const out: string[] = [];
  const stack = [...(children.get(id) ?? [])];
  while (stack.length) {
    const next = stack.pop()!;
    out.push(next.id);
    stack.push(...(children.get(next.id) ?? []));
  }
  return out;
}

/** Quantity and distinct SKUs on each location, alone and with everything under it. */
export function stockSummaries(
  locations: WarehouseLocation[],
  balances: { locationId: string; variantId: string; onHandQuantity: number }[]
): Map<string, StockSummary> {
  const direct = new Map<string, { quantity: number; skus: Set<string> }>();
  for (const line of balances) {
    const entry = direct.get(line.locationId) ?? { quantity: 0, skus: new Set<string>() };
    entry.quantity += line.onHandQuantity;
    entry.skus.add(line.variantId);
    direct.set(line.locationId, entry);
  }
  const children = childrenIndex(locations);
  const totals = new Map<string, { quantity: number; skus: Set<string> }>();
  const visit = (location: WarehouseLocation): { quantity: number; skus: Set<string> } => {
    const cached = totals.get(location.id);
    if (cached) return cached;
    const own = direct.get(location.id);
    const total = { quantity: own?.quantity ?? 0, skus: new Set(own?.skus ?? []) };
    for (const child of children.get(location.id) ?? []) {
      const sub = visit(child);
      total.quantity += sub.quantity;
      sub.skus.forEach((s) => total.skus.add(s));
    }
    totals.set(location.id, total);
    return total;
  };
  const out = new Map<string, StockSummary>();
  for (const location of locations) {
    const total = visit(location);
    const own = direct.get(location.id);
    out.set(location.id, {
      directQuantity: own?.quantity ?? 0,
      directSkus: own?.skus.size ?? 0,
      totalQuantity: total.quantity,
      totalSkus: total.skus.size,
    });
  }
  return out;
}

/** Folds Polish letters and case, so "polka" finds "Półka". */
export function foldText(text: string) {
  return text.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/ł/g, "l");
}

/** The top level and the ancestors of `selectedId` are open at first. */
export function initialExpanded(locations: WarehouseLocation[], selectedId: string | null) {
  const byId = new Map(locations.map((l) => [l.id, l]));
  const out = new Set<string>();
  for (const location of locations) {
    if (!location.parent_id || !byId.has(location.parent_id)) out.add(location.id);
  }
  for (const ancestor of locationPath(byId, selectedId).slice(0, -1)) out.add(ancestor.id);
  return out;
}

/**
 * The rows to draw. Without a search: the open branches. With one: every
 * match and the ancestors that lead to it, all open.
 */
export function visibleTreeRows(
  locations: WarehouseLocation[],
  expanded: ReadonlySet<string>,
  query = "",
  /** Filters: only locations it passes match (their parents are shown too). */
  filter?: (location: WarehouseLocation) => boolean
): TreeRow[] {
  const children = childrenIndex(locations);
  const q = foldText(query.trim());
  let shown: Set<string> | null = null;
  const matches = new Set<string>();
  if (q || filter) {
    const byId = new Map(locations.map((l) => [l.id, l]));
    shown = new Set();
    for (const location of locations) {
      if (
        (!q || foldText(`${location.code ?? ""} ${location.name}`).includes(q)) &&
        (!filter || filter(location))
      ) {
        matches.add(location.id);
        for (const step of locationPath(byId, location.id)) shown.add(step.id);
      }
    }
  }
  const rows: TreeRow[] = [];
  const walk = (parent: string | null, depth: number) => {
    for (const location of children.get(parent) ?? []) {
      if (shown && !shown.has(location.id)) continue;
      const kids = children.get(location.id) ?? [];
      const hasChildren = shown ? kids.some((k) => shown!.has(k.id)) : kids.length > 0;
      const open = shown ? true : expanded.has(location.id);
      rows.push({
        location,
        depth,
        hasChildren: kids.length > 0,
        expanded: hasChildren && open,
        match: shown ? matches.has(location.id) : true,
      });
      if (hasChildren && open) walk(location.id, depth + 1);
    }
  };
  walk(null, 0);
  return rows;
}

/** A location and its descendants cannot become its own parent. */
export function forbiddenParents(locations: WarehouseLocation[], id: string | null) {
  if (!id) return new Set<string>();
  return new Set([id, ...descendantIds(childrenIndex(locations), id)]);
}
