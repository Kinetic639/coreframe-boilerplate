/** A sheet as rows of cells (XLSX.utils.sheet_to_json with header: 1). */
export type SheetRows = ReadonlyArray<ReadonlyArray<unknown>>;

/** Header text for matching: lower case, no Polish diacritics, single spaces. */
export function headerKey(value: unknown): string {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/ł/g, "l")
    .replace(/Ł/g, "l")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/** A number from a cell: 12, "12", "1 234,56", "1234.56". Null when not a number. */
export function cellNumber(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "string") return null;
  const cleaned = value.replace(/[\s\u00a0]/g, "").replace(",", ".");
  if (!/^-?\d+(\.\d+)?$/.test(cleaned)) return null;
  return Number(cleaned);
}

export function cellText(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const text = (value instanceof Date ? isoDate(value) : String(value)).trim();
  return text === "" ? null : text;
}

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

/** Date parts as written (XLSX gives dates at local midnight). */
export function isoDate(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Excel serial day number (1900 system) to ISO date. */
export function excelSerialToIso(serial: number): string {
  const ms = Math.round((serial - 25569) * 86400 * 1000);
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

/** A date from a cell: Date, Excel serial, "2026-12-18", "18.12.2026". */
export function cellDate(value: unknown): string | null {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : isoDate(value);
  if (typeof value === "number" && value > 1 && value < 2958466) return excelSerialToIso(value);
  if (typeof value !== "string") return null;
  const text = value.trim();
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(text);
  if (m) return validIso(+m[1], +m[2], +m[3]);
  m = /^(\d{1,2})[.\/](\d{1,2})[.\/](\d{4})/.exec(text);
  if (m) return validIso(+m[3], +m[2], +m[1]);
  return null;
}

export function validIso(y: number, m: number, d: number): string | null {
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d)
    return null;
  return `${y}-${pad(m)}-${pad(d)}`;
}

/**
 * Finds the header row: the first of the first `scan` rows holding all the
 * given header keys. Returns the row index and a key → column index map.
 */
export function findHeader(
  rows: SheetRows,
  required: readonly string[],
  scan = 40
): { index: number; columns: Map<string, number> } | null {
  for (let i = 0; i < Math.min(rows.length, scan); i++) {
    const columns = new Map<string, number>();
    (rows[i] ?? []).forEach((cell, col) => {
      const key = headerKey(cell);
      if (key && !columns.has(key)) columns.set(key, col);
    });
    if (required.every((k) => columns.has(k))) return { index: i, columns };
  }
  return null;
}
