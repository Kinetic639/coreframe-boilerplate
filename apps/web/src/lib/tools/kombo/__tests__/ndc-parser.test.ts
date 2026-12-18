/**
 * @vitest-environment node
 */
import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import { chunk, ndcDataDate, parseNdcRows, toImportPayload } from "../ndc-parser";
import { readNdcWorkbook } from "../read-workbook";

const HEADER = [
  null,
  null,
  "LOKALIZACJA",
  "Numer katalogowy",
  "Nazwa",
  "Numer dokumentu PZ",
  "Data PZ",
  "Ilość",
  "Wartość",
  "Dni zalegania",
  "Magazyn",
  "Data",
  "Dzień",
  "Pochodzenie Autopart",
  "ILOSC_DYSP",
  "TOWAR_GRUPA_TYPMARKA_KOD",
];

/** Fictional rows in the layout of the NDC file: header on row 10, data from column C. */
function ndcSheet(rows: unknown[][]): unknown[][] {
  return [...Array.from({ length: 9 }, () => []), HEADER, ...rows];
}

const ROW_A = [
  null,
  null,
  "Gdańsk, Stoczniowa Seat",
  "XN2 270 388 BJ",
  "Uszczelka drzwi",
  "PZ(510)/1927/25/4550",
  new Date(2025, 10, 7),
  2,
  3467.68,
  406,
  "Magazyn 510 (części) 45 Seat_9091",
  "2026-12",
  "18",
  1,
  0,
  "CZ_VW_PC",
];

describe("parseNdcRows", () => {
  it("reads the rows and the data date", () => {
    const r = parseNdcRows(ndcSheet([ROW_A]));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.dataDate).toBe("2026-12-18");
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]).toMatchObject({
      location: "Gdańsk, Stoczniowa Seat",
      partNumber: "XN2 270 388 BJ",
      docNumber: "PZ(510)/1927/25/4550",
      docDate: "2025-11-07",
      qty: 2,
      value: 3467.68,
      days: 406,
      warehouse: "Magazyn 510 (części) 45 Seat_9091",
      qtyAvailable: 0,
      vgpGroup: "CZ_VW_PC",
    });
  });

  it("skips empty lines and counts rows with missing values", () => {
    const bad = [...ROW_A];
    bad[7] = "dwa";
    const r = parseNdcRows(ndcSheet([ROW_A, [], bad]));
    expect(r.ok && r.rows.length).toBe(1);
    expect(r.ok && r.skipped).toBe(1);
  });

  it("accepts Polish number formats", () => {
    const row = [...ROW_A];
    row[8] = "1 234,56";
    const r = parseNdcRows(ndcSheet([row]));
    expect(r.ok && r.rows[0].value).toBe(1234.56);
  });

  it("names the missing columns", () => {
    const rows = ndcSheet([ROW_A]).map((r) =>
      Array.isArray(r) && r[2] === "LOKALIZACJA" ? r.map((c) => (c === "Magazyn" ? "Mag" : c)) : r
    );
    expect(parseNdcRows(rows)).toEqual({
      ok: false,
      code: "missing_columns",
      missing: ["magazyn"],
    });
  });

  it("reports a sheet without the header and a file without rows", () => {
    expect(parseNdcRows([["a", "b"]])).toEqual({ ok: false, code: "no_header" });
    expect(parseNdcRows(ndcSheet([]))).toEqual({ ok: false, code: "no_rows" });
  });

  it("needs the data date", () => {
    const row = [...ROW_A];
    row[11] = null;
    expect(parseNdcRows(ndcSheet([row]))).toEqual({ ok: false, code: "no_date" });
  });
});

describe("ndcDataDate", () => {
  it("joins month and day", () => {
    expect(ndcDataDate("2026-12", "18")).toBe("2026-12-18");
    expect(ndcDataDate("2026-12", 5)).toBe("2026-12-05");
    expect(ndcDataDate(new Date(2026, 11, 1), 18)).toBe("2026-12-18");
    expect(ndcDataDate("18.12.2026", null)).toBe("2026-12-18");
  });

  it("rejects impossible dates", () => {
    expect(ndcDataDate("2026-02", "31")).toBeNull();
    expect(ndcDataDate("abc", "1")).toBeNull();
  });
});

describe("toImportPayload and chunk", () => {
  it("uses the short keys of the import function", () => {
    const r = parseNdcRows(ndcSheet([ROW_A]));
    if (!r.ok) throw new Error("parse failed");
    expect(toImportPayload(r.rows)[0]).toEqual({
      l: "Gdańsk, Stoczniowa Seat",
      n: "XN2 270 388 BJ",
      nm: "Uszczelka drzwi",
      d: "PZ(510)/1927/25/4550",
      dd: "2025-11-07",
      q: 2,
      v: 3467.68,
      dz: 406,
      m: "Magazyn 510 (części) 45 Seat_9091",
      a: "1",
      qa: 0,
      g: "CZ_VW_PC",
    });
  });

  it("splits into chunks", () => {
    expect(chunk([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
  });
});

describe("readNdcWorkbook", () => {
  function workbook(sheets: Record<string, unknown[][]>): Uint8Array {
    const wb = XLSX.utils.book_new();
    for (const [name, rows] of Object.entries(sheets))
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows, { cellDates: true }), name);
    return new Uint8Array(XLSX.write(wb, { type: "array", bookType: "xlsx" }));
  }

  it("reads the Wyszukiwarka sheet of a real workbook", async () => {
    const data = workbook({ Config: [["x"]], Wyszukiwarka: ndcSheet([ROW_A, ROW_A]) });
    const r = await readNdcWorkbook(data, XLSX);
    expect(r.ok && r.rows.length).toBe(2);
    expect(r.ok && r.rows[0].docDate).toBe("2025-11-07");
    expect(r.ok && r.dataDate).toBe("2026-12-18");
  });

  it("finds the data on a renamed sheet", async () => {
    const r = await readNdcWorkbook(workbook({ Arkusz1: ndcSheet([ROW_A]) }), XLSX);
    expect(r.ok).toBe(true);
  });

  it("says when no sheet has the data", async () => {
    const r = await readNdcWorkbook(workbook({ Arkusz1: [["Lp.", "Coś"]] }), XLSX);
    expect(r).toEqual({ ok: false, code: "no_sheet" });
  });
});
