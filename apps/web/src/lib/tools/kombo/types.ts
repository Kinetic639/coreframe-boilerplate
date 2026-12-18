/** One row of the NDC file ("Wyszukiwarka numerów katalogowych_NDC"), sheet "Wyszukiwarka". */
export interface NdcRow {
  /** LOKALIZACJA, e.g. "Poznań, Lipowa VW/Seat" */
  location: string;
  /** Numer katalogowy as written in the file */
  partNumber: string;
  partName: string | null;
  /** Numer dokumentu PZ (also MM+, MMJ+, INWP, BO ...) */
  docNumber: string | null;
  /** Data PZ, ISO date */
  docDate: string | null;
  qty: number;
  /** Purchase value of the lot */
  value: number;
  /** Dni zalegania as of the file date */
  days: number;
  /** Full warehouse name, e.g. "Magazyn 115 (blacharnia części) 31 VWO_9030" */
  warehouse: string;
  autopart: string | null;
  /** ILOSC_DYSP: available quantity of the part in that warehouse */
  qtyAvailable: number | null;
  /** TOWAR_GRUPA_TYPMARKA_KOD */
  vgpGroup: string | null;
}

/** The compact row the database function group_stock_import_add_rows takes. */
export interface NdcRowPayload {
  l: string;
  n: string;
  nm: string | null;
  d: string | null;
  dd: string | null;
  q: number;
  v: number;
  dz: number;
  m: string;
  a: string | null;
  qa: number | null;
  g: string | null;
}

export type NdcParseErrorCode =
  | "no_sheet"
  | "no_header"
  | "missing_columns"
  | "no_rows"
  | "no_date";

export type NdcParseResult =
  | {
      ok: true;
      /** Date of the data (columns "Data" + "Dzień"), ISO */
      dataDate: string;
      rows: NdcRow[];
      /** Rows skipped because a required value was missing or not a number */
      skipped: number;
    }
  | { ok: false; code: NdcParseErrorCode; missing?: string[] };

export interface OrderLine {
  partNumber: string;
  qty: number | null;
  importerQty: number | null;
  name: string | null;
}

export type OrderParseResult =
  | { ok: true; lines: OrderLine[] }
  | { ok: false; code: "no_header" | "no_rows" };

/** One lot as returned by group_stock_search. */
export interface GroupStockLot {
  warehouse_id: string;
  warehouse: string;
  warehouse_code: string | null;
  warehouse_kind: string | null;
  location: string | null;
  party_id: string | null;
  is_own: boolean;
  doc_number: string;
  doc_date: string | null;
  qty: number;
  value: number;
  days: number;
  qty_available: number | null;
  blocks: boolean;
}

export interface GroupStockItem {
  number: string;
  part_number: string | null;
  part_name: string | null;
  rejects: boolean;
  own_qty: number;
  group_qty: number;
  max_days: number | null;
  lots: GroupStockLot[];
}

export interface GroupStockRule {
  reject_min_days: number;
  reject_min_value: number;
  value_basis: "lot" | "part_warehouse";
  warn_days: number;
  skip_unavailable: boolean;
  days_added: number;
}

export interface GroupStockSearchResult {
  import: {
    id: string;
    data_date: string;
    finished_at: string;
    file_name: string;
    stale: boolean;
  } | null;
  rule: GroupStockRule;
  items: GroupStockItem[];
}

/** Status of an order line, as on the Kombo screen. */
export type KomboStatus = "rejects" | "own" | "aging" | "in_group" | "none";
