import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseBranchBook, splitAddress } from "../branch-book";

describe("branch book", () => {
  it("splits a Polish address", () => {
    expect(splitAddress("ul. Lipowa 11, 00-000 Poznań")).toEqual({
      street: "ul. Lipowa",
      building_number: "11",
      postal_code: "00-000",
      city: "Poznań",
    });
    expect(splitAddress("Rynek 5/2A, 61-001 Poznań")?.building_number).toBe("5/2A");
    expect(splitAddress("Bez numeru")).toEqual({
      street: "Bez numeru",
      building_number: null,
      postal_code: null,
      city: null,
    });
    expect(splitAddress(null)).toBeNull();
  });

  it("reads rows by header names, skipping blanks and repeated locations", () => {
    const csv = [
      "Lokalizacja;Kod jednostki;Kod dealera;Magazyny;Adres;Telefon;E-mail działu części;Osoba kontaktowa;Uwagi",
      "Poznań, Lipowa VW/Seat;31;VWO_9030;Magazyn 110 (części) 31 VWO_9030 | Magazyn 115 (blacharnia części) 31 VWO_9030;ul. Lipowa 11, 00-000 Poznań;+48 600 100 100;czesci@example.com;Piotr Demo;",
      ";;;;;;;;",
      "poznan, lipowa vw/seat;31;;;;;;;",
      "Kraków, Wiśniowa;51;VWO_9045;;;;;;nowy",
    ].join("\r\n");
    const r = parseBranchBook(csv);
    if (!r.ok) throw new Error("not ok");
    expect(r.rows).toHaveLength(2);
    expect(r.skipped).toEqual([4]);
    expect(r.rows[0]).toMatchObject({
      row: 2,
      unit_code: "31",
      dealer_code: "VWO_9030",
      warehouses: [
        "Magazyn 110 (części) 31 VWO_9030",
        "Magazyn 115 (blacharnia części) 31 VWO_9030",
      ],
      contact: "Piotr Demo",
      notes: null,
    });
    expect(r.rows[1]).toMatchObject({
      location: "Kraków, Wiśniowa",
      warehouses: [],
      notes: "nowy",
    });
  });

  it("needs the location column", () => {
    expect(parseBranchBook("Nazwa;Telefon\nA;1")).toEqual({
      ok: false,
      code: "missing_columns",
      missing: ["Lokalizacja"],
    });
    expect(parseBranchBook("Lokalizacja\n")).toEqual({ ok: false, code: "no_rows" });
  });

  it("reads the fictional test file", () => {
    const path = "/mnt/project-files/kombo-dane-testowe/Oddzialy_kontakty_TEST.csv";
    let text: string;
    try {
      text = readFileSync(path, "utf8");
    } catch {
      return; // the shared test data is not on every machine
    }
    const r = parseBranchBook(text);
    if (!r.ok) throw new Error("not ok");
    expect(r.rows.length).toBe(15);
    expect(r.rows.every((x) => x.warehouses.length > 0)).toBe(true);
  });
});
