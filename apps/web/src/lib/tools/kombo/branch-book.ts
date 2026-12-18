import { parseCrmCsv } from "@/lib/crm/csv";
import { headerKey } from "./sheet-utils";

/** One branch from the branch book file, as the import sends it. */
export interface BranchBookRow {
  row: number;
  location: string;
  unit_code: string | null;
  dealer_code: string | null;
  warehouses: string[];
  address: {
    street: string | null;
    building_number: string | null;
    postal_code: string | null;
    city: string | null;
  } | null;
  phone: string | null;
  email: string | null;
  contact: string | null;
  notes: string | null;
}

export type BranchBookResult =
  | { ok: true; rows: BranchBookRow[]; skipped: number[] }
  | { ok: false; code: "no_rows" | "missing_columns"; missing?: string[] };

/** Header names the file may use, per field (compared without accents). */
const COLUMNS: Record<keyof Omit<BranchBookRow, "row" | "address">, string[]> & {
  address: string[];
} = {
  location: ["lokalizacja", "oddzial", "nazwa oddzialu"],
  unit_code: ["kod jednostki", "jednostka", "kod jedn"],
  dealer_code: ["kod dealera", "dealer"],
  warehouses: ["magazyny", "magazyn"],
  address: ["adres"],
  phone: ["telefon", "tel"],
  email: ["e-mail dzialu czesci", "e-mail", "email", "mail"],
  contact: ["osoba kontaktowa", "kontakt", "osoba"],
  notes: ["uwagi", "notatki"],
};

const text = (v: string | undefined) => {
  const s = (v ?? "").trim();
  return s ? s : null;
};

/**
 * "ul. Lipowa 11, 00-000 Poznań" → street, number, postal code, city.
 * Anything it cannot split stays in street.
 */
export function splitAddress(value: string | null): BranchBookRow["address"] {
  if (!value) return null;
  const [first, ...rest] = value.split(",").map((s) => s.trim());
  const tail = rest.join(", ");
  const post = /^(\d{2}-\d{3})\s+(.+)$/.exec(tail);
  const num = /^(.*?)\s+(\d+[A-Za-z]?(?:\/\d+[A-Za-z]?)?)$/.exec(first);
  return {
    street: (num ? num[1] : first) || null,
    building_number: num ? num[2] : null,
    postal_code: post ? post[1] : null,
    city: post ? post[2] : tail || null,
  };
}

/** Reads the branch book (CSV with ; , or tab). One row per branch location. */
export function parseBranchBook(csv: string): BranchBookResult {
  const table = parseCrmCsv(csv.replace(/^\uFEFF/, ""));
  if (table.length < 2) return { ok: false, code: "no_rows" };
  const header = table[0].map(headerKey);
  const index = Object.fromEntries(
    Object.entries(COLUMNS).map(([field, names]) => [
      field,
      header.findIndex((h) => names.includes(h)),
    ])
  ) as Record<keyof typeof COLUMNS, number>;
  if (index.location < 0) return { ok: false, code: "missing_columns", missing: ["Lokalizacja"] };

  const rows: BranchBookRow[] = [];
  const skipped: number[] = [];
  const seen = new Set<string>();
  table.slice(1).forEach((cells, i) => {
    const get = (f: keyof typeof COLUMNS) => (index[f] >= 0 ? cells[index[f]] : undefined);
    const location = text(get("location"));
    const rowNumber = i + 2;
    if (!location) {
      if (cells.some((c) => c.trim())) skipped.push(rowNumber);
      return;
    }
    const key = headerKey(location);
    if (seen.has(key)) {
      skipped.push(rowNumber);
      return;
    }
    seen.add(key);
    rows.push({
      row: rowNumber,
      location,
      unit_code: text(get("unit_code")),
      dealer_code: text(get("dealer_code")),
      warehouses: (get("warehouses") ?? "")
        .split(/\s*[|\n]\s*/)
        .map((s) => s.trim())
        .filter(Boolean),
      address: splitAddress(text(get("address"))),
      phone: text(get("phone")),
      email: text(get("email")),
      contact: text(get("contact")),
      notes: text(get("notes")),
    });
  });
  if (!rows.length) return { ok: false, code: "no_rows" };
  return { ok: true, rows, skipped };
}
