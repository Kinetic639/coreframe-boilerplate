import { describe, expect, it } from "vitest";
import {
  classifyTaxId,
  isValidNip,
  isValidRegon,
  normalizeBankAccount,
  normalizeTaxId,
  parsePolishAddress,
  taxIdProblem,
} from "../tax-id";

describe("tax ids", () => {
  it("normalizes NIP spelling and drops the PL prefix", () => {
    expect(normalizeTaxId("PL 526-104-08-28")).toBe("5261040828");
    expect(normalizeTaxId("de123456789")).toBe("DE123456789");
    expect(normalizeTaxId("  ")).toBeNull();
  });

  it("checks the NIP check digit", () => {
    expect(isValidNip("526-104-08-28")).toBe(true);
    expect(isValidNip("5261040827")).toBe(false);
    expect(isValidNip("123")).toBe(false);
  });

  it("checks 9- and 14-digit REGON", () => {
    expect(isValidRegon("123456785")).toBe(true);
    expect(isValidRegon("123456784")).toBe(false);
    expect(isValidRegon("12345678512347")).toBe(true);
    expect(isValidRegon("12345678512346")).toBe(false);
  });

  it("tells a NIP from an EU VAT number and from other ids", () => {
    expect(classifyTaxId("PL5261040828")).toEqual({
      kind: "nip",
      normalized: "5261040828",
      country: "PL",
      number: "5261040828",
    });
    expect(classifyTaxId("DE 123 456 789")).toEqual(
      expect.objectContaining({ kind: "eu_vat", country: "DE", number: "123456789" })
    );
    expect(classifyTaxId("US-12-3456789").kind).toBe("other");
  });

  it("refuses only a ten-digit NIP with a wrong check digit", () => {
    expect(taxIdProblem("5261040827")).toBe("invalid_nip");
    expect(taxIdProblem("5261040828")).toBeNull();
    expect(taxIdProblem("DE123456789")).toBeNull();
    expect(taxIdProblem("ABC-123")).toBeNull();
  });

  it("splits a white list address into fields", () => {
    expect(parsePolishAddress("UL. PROSTA 49/2, 00-838 WARSZAWA")).toEqual({
      street: "UL. PROSTA",
      building_number: "49",
      unit_number: "2",
      postal_code: "00-838",
      city: "WARSZAWA",
    });
    expect(parsePolishAddress("ŚWIĘTOKRZYSKA 12 00-916 WARSZAWA")).toEqual({
      street: "ŚWIĘTOKRZYSKA",
      building_number: "12",
      unit_number: null,
      postal_code: "00-916",
      city: "WARSZAWA",
    });
    expect(parsePolishAddress("")).toBeNull();
  });

  it("normalizes bank account numbers", () => {
    expect(normalizeBankAccount("PL61 1090 1014 0000 0712 1981 2874")).toBe(
      "61109010140000071219812874"
    );
    expect(normalizeBankAccount("DE89 3704 0044 0532 0130 00")).toBe("DE89370400440532013000");
  });
});
