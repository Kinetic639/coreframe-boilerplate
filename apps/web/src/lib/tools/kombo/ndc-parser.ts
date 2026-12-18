import type { NdcParseResult, NdcRow, NdcRowPayload } from "./types";
import { normalizePartNumber } from "./normalize";
import {
  cellDate,
  cellNumber,
  cellText,
  findHeader,
  headerKey,
  validIso,
  type SheetRows,
} from "./sheet-utils";

/** The sheet the NDC file keeps its data on. */
export const NDC_SHEET = "Wyszukiwarka";

/** Column headers of the NDC file (as headerKey gives them). */
export const NDC_COLUMNS = {
  location: "lokalizacja",
  partNumber: "numer katalogowy",
  partName: "nazwa",
  docNumber: "numer dokumentu pz",
  docDate: "data pz",
  qty: "ilosc",
  value: "wartosc",
  days: "dni zalegania",
  warehouse: "magazyn",
  dataMonth: "data",
  dataDay: "dzien",
  autopart: "pochodzenie autopart",
  qtyAvailable: "ilosc_dysp",
  vgpGroup: "towar_grupa_typmarka_kod",
} as const;

const REQUIRED = [
  NDC_COLUMNS.location,
  NDC_COLUMNS.partNumber,
  NDC_COLUMNS.qty,
  NDC_COLUMNS.value,
  NDC_COLUMNS.days,
  NDC_COLUMNS.warehouse,
] as const;

/** Picks the NDC sheet: by name, else the first sheet with the NDC header. */
export function pickNdcSheet(
  sheetNames: readonly string[],
  rowsOf: (name: string) => SheetRows
): string | null {
  const byName = sheetNames.find((n) => headerKey(n) === headerKey(NDC_SHEET));
  if (byName) return byName;
  return sheetNames.find((n) => findHeader(rowsOf(n), REQUIRED) !== null) ?? null;
}

/**
 * The date of the data. The file has "Data" (month, "2026-12", or a date)
 * and "Dzień" (day of month) columns, the same on every row.
 */
export function ndcDataDate(month: unknown, day: unknown): string | null {
  const dayNum = cellNumber(day);
  if (month instanceof Date || typeof month === "number") {
    const iso = cellDate(month);
    if (!iso) return null;
    if (dayNum === null) return iso;
    const [y, m] = iso.split("-").map(Number);
    return validIso(y, m, dayNum);
  }
  const text = cellText(month);
  if (!text) return null;
  const ym = /^(\d{4})-(\d{1,2})$/.exec(text);
  if (ym && dayNum !== null) return validIso(+ym[1], +ym[2], dayNum);
  const full = cellDate(text);
  if (!full) return null;
  if (dayNum === null) return full;
  const [y, m] = full.split("-").map(Number);
  return validIso(y, m, dayNum);
}

/** Reads the NDC rows from a sheet given as rows of cells. */
export function parseNdcRows(rows: SheetRows): NdcParseResult {
  const header = findHeader(rows, REQUIRED);
  if (!header) {
    const loose = findHeader(rows, [NDC_COLUMNS.partNumber]);
    if (!loose) return { ok: false, code: "no_header" };
    return {
      ok: false,
      code: "missing_columns",
      missing: REQUIRED.filter((k) => !loose.columns.has(k)),
    };
  }
  const col = (key: string) => header.columns.get(key);
  const get = (row: ReadonlyArray<unknown>, key: string) => {
    const i = col(key);
    return i === undefined ? undefined : row[i];
  };

  const out: NdcRow[] = [];
  let skipped = 0;
  let dataDate: string | null = null;

  for (let i = header.index + 1; i < rows.length; i++) {
    const row = rows[i] ?? [];
    const partNumber = cellText(get(row, NDC_COLUMNS.partNumber));
    if (!partNumber) continue; // empty line
    const location = cellText(get(row, NDC_COLUMNS.location));
    const warehouse = cellText(get(row, NDC_COLUMNS.warehouse));
    const qty = cellNumber(get(row, NDC_COLUMNS.qty));
    const value = cellNumber(get(row, NDC_COLUMNS.value));
    const days = cellNumber(get(row, NDC_COLUMNS.days));
    if (
      !location ||
      !warehouse ||
      qty === null ||
      value === null ||
      days === null ||
      normalizePartNumber(partNumber) === ""
    ) {
      skipped++;
      continue;
    }
    if (!dataDate)
      dataDate = ndcDataDate(get(row, NDC_COLUMNS.dataMonth), get(row, NDC_COLUMNS.dataDay));
    out.push({
      location,
      partNumber,
      partName: cellText(get(row, NDC_COLUMNS.partName)),
      docNumber: cellText(get(row, NDC_COLUMNS.docNumber)),
      docDate: cellDate(get(row, NDC_COLUMNS.docDate)),
      qty,
      value,
      days: Math.round(days),
      warehouse,
      autopart: cellText(get(row, NDC_COLUMNS.autopart)),
      qtyAvailable: cellNumber(get(row, NDC_COLUMNS.qtyAvailable)),
      vgpGroup: cellText(get(row, NDC_COLUMNS.vgpGroup)),
    });
  }

  if (out.length === 0) return { ok: false, code: "no_rows" };
  if (!dataDate) return { ok: false, code: "no_date" };
  return { ok: true, dataDate, rows: out, skipped };
}

/** Rows in the compact shape the import function takes. */
export function toImportPayload(rows: readonly NdcRow[]): NdcRowPayload[] {
  return rows.map((r) => ({
    l: r.location,
    n: r.partNumber,
    nm: r.partName,
    d: r.docNumber,
    dd: r.docDate,
    q: r.qty,
    v: r.value,
    dz: r.days,
    m: r.warehouse,
    a: r.autopart,
    qa: r.qtyAvailable,
    g: r.vgpGroup,
  }));
}

/** Splits rows into chunks for upload. */
export function chunk<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** Rows per upload request: about 1.5 MB of JSON for the real file. */
export const NDC_CHUNK_SIZE = 5000;
