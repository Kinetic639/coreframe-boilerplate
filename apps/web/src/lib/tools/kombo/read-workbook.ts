import type { NdcParseResult, OrderParseResult } from "./types";
import { parseNdcRows, pickNdcSheet } from "./ndc-parser";
import { parseOrderRows } from "./order-parser";
import type { SheetRows } from "./sheet-utils";

type Xlsx = typeof import("xlsx");

async function loadWorkbook(data: ArrayBuffer | Uint8Array, xlsx?: Xlsx) {
  const XLSX = xlsx ?? (await import("xlsx"));
  const wb = XLSX.read(data, { type: "array", cellDates: true, dense: true });
  const cache = new Map<string, SheetRows>();
  const rowsOf = (name: string): SheetRows => {
    let rows = cache.get(name);
    if (!rows) {
      const sheet = wb.Sheets[name];
      rows = sheet
        ? (XLSX.utils.sheet_to_json(sheet, { header: 1, raw: true, defval: null }) as unknown[][])
        : [];
      cache.set(name, rows);
    }
    return rows;
  };
  return { names: wb.SheetNames, rowsOf };
}

/** Reads the NDC file (.xlsx / .xlsm). */
export async function readNdcWorkbook(
  data: ArrayBuffer | Uint8Array,
  xlsx?: Xlsx
): Promise<NdcParseResult> {
  const { names, rowsOf } = await loadWorkbook(data, xlsx);
  const sheet = pickNdcSheet(names, rowsOf);
  if (!sheet) return { ok: false, code: "no_sheet" };
  return parseNdcRows(rowsOf(sheet));
}

/** Reads an order exported from AutoStacja (.xls / .xlsx / .csv). */
export async function readOrderWorkbook(
  data: ArrayBuffer | Uint8Array,
  xlsx?: Xlsx
): Promise<OrderParseResult> {
  const { names, rowsOf } = await loadWorkbook(data, xlsx);
  for (const name of names) {
    const result = parseOrderRows(rowsOf(name));
    if (result.ok) return result;
  }
  return { ok: false, code: "no_header" };
}
