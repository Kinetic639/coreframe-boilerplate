import { describe, expect, it } from "vitest";
import { toCsv } from "../_csv";
import { validateAuditFilters } from "../_query";

describe("toCsv", () => {
  it("writes a BOM, semicolons, CRLF and quotes values that need it", () => {
    expect(
      toCsv([
        ["a", 'b "c"', "d;e"],
        [1, null, "line\nbreak"],
      ])
    ).toBe('﻿a;"b ""c""";"d;e"\r\n1;;"line\nbreak"\r\n');
  });

  it("defuses spreadsheet formulas", () => {
    expect(toCsv([["=SUM(A1)", "+1", "-2", "@x", "ok"]])).toBe("﻿'=SUM(A1);'+1;'-2;'@x;ok\r\n");
  });
});

describe("validateAuditFilters", () => {
  it("keeps well-formed values only", () => {
    expect(
      validateAuditFilters({ module: "warehouse", from: "2026-12-01", to: "2026-12-03" })
    ).toEqual({ module: "warehouse", from: "2026-12-01", to: "2026-12-03" });
    expect(validateAuditFilters({ module: "x'; drop", from: "yesterday", to: 5 })).toEqual({});
    expect(validateAuditFilters(null)).toEqual({});
  });
});
