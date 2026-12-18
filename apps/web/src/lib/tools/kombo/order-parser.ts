import type { OrderLine, OrderParseResult } from "./types";
import { normalizePartNumber } from "./normalize";
import { cellNumber, cellText, findHeader, type SheetRows } from "./sheet-utils";

/** Column headers of an AutoStacja order export (as headerKey gives them). */
export const ORDER_COLUMNS = {
  partNumber: "numer katalogowy",
  qty: "ilosc zamawiana",
  importerQty: "ilosc u importera",
  name: "nazwa",
} as const;

/**
 * Reads an order exported from AutoStacja: the first sheet with a
 * "Numer katalogowy" column; "Ilość zamawiana" and "Ilość u importera" when
 * present. The same part on several lines is summed into one line.
 */
export function parseOrderRows(rows: SheetRows): OrderParseResult {
  const header = findHeader(rows, [ORDER_COLUMNS.partNumber]);
  if (!header) return { ok: false, code: "no_header" };
  const at = (row: ReadonlyArray<unknown>, key: string) => {
    const i = header.columns.get(key);
    return i === undefined ? undefined : row[i];
  };

  const byNumber = new Map<string, OrderLine>();
  for (let i = header.index + 1; i < rows.length; i++) {
    const row = rows[i] ?? [];
    const partNumber = cellText(at(row, ORDER_COLUMNS.partNumber));
    const norm = normalizePartNumber(partNumber);
    if (!partNumber || norm.length < 3) continue;
    const qty = cellNumber(at(row, ORDER_COLUMNS.qty));
    const importerQty = cellNumber(at(row, ORDER_COLUMNS.importerQty));
    const existing = byNumber.get(norm);
    if (existing) {
      existing.qty =
        existing.qty === null && qty === null ? null : (existing.qty ?? 0) + (qty ?? 0);
      continue;
    }
    byNumber.set(norm, {
      partNumber,
      qty,
      importerQty,
      name: cellText(at(row, ORDER_COLUMNS.name)),
    });
  }
  const lines = [...byNumber.values()];
  return lines.length ? { ok: true, lines } : { ok: false, code: "no_rows" };
}
