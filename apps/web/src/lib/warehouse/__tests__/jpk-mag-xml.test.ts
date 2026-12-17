import { describe, expect, it } from "vitest";
import {
  buildJpkMagXml,
  formatAmount,
  formatQuantity,
  isValidKsefNumber,
  type JpkMagExport,
} from "../jpk-mag-xml";

const sample: JpkMagExport = {
  warehouse: { id: "w1", code: "91591", name: "Magazyn A & B" },
  date_from: "2026-12-01",
  date_to: "2026-12-31",
  profile: {
    nip: "5265877635",
    full_name: "Ambra sp. z o.o.",
    regon: null,
    wojewodztwo: "mazowieckie",
    powiat: "Warszawa",
    gmina: "Warszawa",
    ulica: "Prosta",
    nr_domu: "1",
    nr_lokalu: null,
    miejscowosc: "Warszawa",
    kod_pocztowy: "00-001",
    kod_urzedu: "1471",
    jpk_mag_method: 2,
  },
  documents: [
    {
      movement_id: "m-rw",
      section: "RW",
      document_number: "RW(91591)/1/26/9159",
      movement_type_code: "291",
      document_date: "2026-12-03",
      operation_date: "2026-12-03",
      counterparty: "Lakiernia",
      invoice_reference: null,
      ksef_reference: null,
      invoice_date: null,
      total_value: null,
      lines: [
        {
          line_number: 1,
          code: "A1",
          name: "Część",
          quantity: 1,
          unit: "szt",
          unit_price: null,
          value: null,
        },
      ],
    },
    {
      movement_id: "m-pz",
      section: "PZ",
      document_number: "PZ(91591)/1/26/9159",
      movement_type_code: "101",
      document_date: "2026-12-02",
      operation_date: "2026-12-02",
      counterparty: null,
      invoice_reference: "FV/1",
      ksef_reference: "5265877635-20261217-0A1B2C-D3E4F5-7A",
      invoice_date: "2026-12-01",
      total_value: 50,
      lines: [
        {
          line_number: 3,
          code: "A1",
          name: "Część <1>",
          quantity: 2.5,
          unit: "szt",
          unit_price: 10,
          value: 25,
        },
        {
          line_number: 4,
          code: null,
          name: "Część 2",
          quantity: -2.5,
          unit: null,
          unit_price: 10,
          value: -25,
        },
      ],
    },
    {
      movement_id: "m-mm",
      section: "MMWY",
      document_number: "MM(91591)/1/26/9159",
      movement_type_code: "801",
      document_date: "2026-12-04",
      operation_date: "2026-12-04",
      counterparty: null,
      invoice_reference: null,
      ksef_reference: null,
      invoice_date: null,
      total_value: null,
      lines: [
        {
          line_number: 1,
          code: "A1",
          name: "Część",
          quantity: 2,
          unit: "szt",
          unit_price: null,
          value: null,
        },
      ],
    },
  ],
};

describe("buildJpkMagXml", () => {
  it("refuses an export without the tax profile", () => {
    expect(buildJpkMagXml({ ...sample, profile: null })).toEqual({
      ok: false,
      error: "missing_profile",
    });
  });

  it("builds the header, sections in schema order and escaped text", () => {
    const result = buildJpkMagXml(sample, { generatedAt: new Date("2026-12-17T10:00:00.123Z") });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const xml = result.xml;

    expect(xml).toContain(
      '<tns:KodFormularza kodSystemowy="JPK_MAG (2)" wersjaSchemy="1-0">JPK_MAG</tns:KodFormularza>'
    );
    expect(xml).toContain("<tns:DataWytworzeniaJPK>2026-12-17T10:00:00Z</tns:DataWytworzeniaJPK>");
    expect(xml).toContain("<etd:NIP>5265877635</etd:NIP>");
    expect(xml).toContain("<tns:Magazyn>91591 Magazyn A &amp; B</tns:Magazyn>");
    expect(xml.indexOf("<tns:PZ>")).toBeLessThan(xml.indexOf("<tns:RW>"));
    expect(xml.indexOf("<tns:RW>")).toBeLessThan(xml.indexOf("<tns:MMWY>"));
    expect(xml).toContain("<tns:Dostawca>-</tns:Dostawca>");
    expect(xml).toContain("<tns:NazwaTowaruPZ>Część &lt;1&gt;</tns:NazwaTowaruPZ>");
    expect(xml).toContain("<tns:NrWierszaPZ>2</tns:NrWierszaPZ>");
    expect(xml).toContain("<tns:IloscPrzyjetaPZ>-2.5</tns:IloscPrzyjetaPZ>");
    expect(xml).toContain("<tns:WartoscPZ>50.00</tns:WartoscPZ>");
    expect(xml).toContain("<tns:NrKSeFPZ>5265877635-20261217-0A1B2C-D3E4F5-7A</tns:NrKSeFPZ>");
    expect(xml).not.toContain("WartoscRW");
    expect(xml).toContain("<tns:DokadRW>Lakiernia</tns:DokadRW>");
    expect(result.fileName).toBe("JPK_MAG_91591_2026-12-01_2026-12-31.xml");
  });
});

describe("number formats", () => {
  it("formats amounts with 2 and quantities with up to 6 decimals", () => {
    expect(formatAmount(10)).toBe("10.00");
    expect(formatAmount(-0.125)).toBe("-0.12");
    expect(formatQuantity(3)).toBe("3");
    expect(formatQuantity(0.1234567)).toBe("0.123457");
    expect(formatQuantity(-2.5)).toBe("-2.5");
  });

  it("checks KSeF numbers against the schema pattern", () => {
    expect(isValidKsefNumber("5265877635-20261217-0a1b2c-d3e4f5-7a")).toBe(true);
    expect(isValidKsefNumber("123-20261217-ABCDEF-ABCDEF-AB")).toBe(false);
  });
});
