import { describe, expect, it } from "vitest";
import {
  contactsToCsv,
  detectDelimiter,
  parseCrmCsv,
  parsePartyRoles,
  partiesToCsv,
  planContactImport,
  planPartyImport,
  type CrmPartyExportRecord,
} from "../csv";

const party: CrmPartyExportRecord = {
  counterparty_number: 12,
  display_name: 'Hurtownia "Auto"; Sp. z o.o.',
  legal_name: null,
  party_kind: "organization",
  tax_id: "2345432342",
  vat_id: null,
  regon: null,
  krs: null,
  email: "biuro@auto.pl",
  phone: "+48 22 100 20 30",
  website: null,
  roles: ["client", "supplier"],
  status: "active",
  tags: ["VIP", "części"],
  country_code: "PL",
  default_payment_days: 30,
  default_currency: "PLN",
  address: {
    street: "Prosta",
    building_number: "1",
    unit_number: null,
    postal_code: "00-001",
    city: "Warszawa",
  },
  notes: "linia 1\nlinia 2",
};

describe("parseCrmCsv", () => {
  it("detects the separator of the header line", () => {
    expect(detectDelimiter("a;b;c\n1,2;3")).toBe(";");
    expect(detectDelimiter("a,b,c\n")).toBe(",");
    expect(detectDelimiter("a\tb\tc\n")).toBe("\t");
    expect(detectDelimiter('"a;b",c,d\n')).toBe(",");
  });

  it("reads quotes, doubled quotes, line breaks in quotes and a BOM", () => {
    const rows = parseCrmCsv('\uFEFFNazwa;Uwagi\r\n"A ""B"";C";"x\ny"\r\n\r\n');
    expect(rows).toEqual([["Nazwa", "Uwagi"], ['A "B";C', "x\ny"], [""]]);
  });
});

describe("export and import round trip", () => {
  it("imports its own counterparty export", () => {
    const csv = partiesToCsv([party]);
    expect(csv.startsWith("\uFEFFNumer;Nazwa;")).toBe(true);
    // The phone is guarded against formulas and comes back as typed.
    expect(csv).toContain("'+48 22 100 20 30");

    const plan = planPartyImport(csv, ["client"]);
    expect(plan.errors).toEqual([]);
    expect(plan.unknownColumns).toEqual([]);
    expect(plan.rows).toHaveLength(1);
    expect(plan.rows[0]).toMatchObject({
      row: 2,
      roles: ["client", "supplier"],
      party: {
        display_name: 'Hurtownia "Auto"; Sp. z o.o.',
        tax_id: "2345432342",
        phone: "+48 22 100 20 30",
        tags: ["VIP", "części"],
        default_payment_days: 30,
        default_currency: "PLN",
        notes: "linia 1\nlinia 2",
      },
      address: { street: "Prosta", building_number: "1", postal_code: "00-001", city: "Warszawa" },
    });
  });

  it("writes one line per counterparty link of a person", () => {
    const csv = contactsToCsv([
      {
        display_name: "Anna Nowak",
        first_name: "Anna",
        last_name: "Nowak",
        email: "anna@x.pl",
        phone: null,
        mobile: null,
        job_title: null,
        visibility_scope: "organization",
        notes: null,
        links: [
          { party_name: "A", party_tax_id: "1", party_number: 1, relationship_type: "billing" },
          { party_name: "B", party_tax_id: null, party_number: 2, relationship_type: "sales" },
        ],
      },
    ]);
    const lines = csv.trim().split("\r\n");
    expect(lines).toHaveLength(3);
    expect(lines[2]).toContain(";B;;2;sales;");
  });
});

describe("planPartyImport", () => {
  it("takes Polish role names, English headers and the default roles", () => {
    const plan = planPartyImport("name,tax id,roles,kind\nA,,dostawca|Płatnik,firma\nB,,,osoba\n", [
      "client",
    ]);
    expect(plan.errors).toEqual([]);
    expect(plan.rows.map((row) => row.roles)).toEqual([["supplier", "payer"], ["client"]]);
    expect(plan.rows[1].party.party_kind).toBe("individual");
  });

  it("lists rows with errors and keeps the rest", () => {
    const plan = planPartyImport("Nazwa;NIP;Role\n;;\nZły NIP;1234567890;\nX;;smok\nOK;;\n", [
      "client",
    ]);
    expect(plan.total).toBe(3);
    expect(plan.rows.map((row) => row.party.display_name)).toEqual(["OK"]);
    expect(plan.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ row: 3, field: "tax_id", message: "crm_invalid_tax_id" }),
        expect.objectContaining({ row: 4, field: "roles", message: "crm_import_unknown_role" }),
      ])
    );
  });

  it("refuses a file without a name column", () => {
    const plan = planPartyImport("NIP;Miasto\n2345432342;Kraków\n", ["client"]);
    expect(plan.rows).toEqual([]);
    expect(plan.errors[0].message).toBe("crm_import_missing_name_column");
    expect(plan.unknownColumns).toEqual([]);
  });

  it("reads role keys and names", () => {
    expect(parsePartyRoles("supplier, Klient, smok")).toEqual(["supplier", "client", null]);
  });
});

describe("planContactImport", () => {
  const options = {
    defaultVisibility: "organization" as const,
    branchId: "b1",
    customRoles: [{ key: "x_serwis_aut", label: "Serwis aut" }],
  };

  it("builds names, visibility, party keys and person roles", () => {
    const plan = planContactImport(
      "Imię;Nazwisko;E-mail;Widoczność;NIP kontrahenta;Numer kontrahenta;Rola przy kontrahencie\n" +
        "Anna;Nowak;anna@x.pl;oddział;PL 234-543-23-42;;Serwis aut\n" +
        "Jan;;;;;7;księgowość\n",
      options
    );
    expect(plan.errors).toEqual([]);
    expect(plan.rows[0]).toMatchObject({
      contact: { display_name: "Anna Nowak", visibility_scope: "branch", branch_id: "b1" },
      party_tax_id: "PL 234-543-23-42",
      party_number: null,
      relationship_type: "x_serwis_aut",
    });
    expect(plan.rows[1]).toMatchObject({
      contact: { display_name: "Jan", visibility_scope: "organization", branch_id: null },
      party_number: 7,
      relationship_type: "billing",
    });
  });

  it("refuses an unknown role and branch visibility without a branch", () => {
    const plan = planContactImport("Nazwa;Widoczność;Rola\nA;oddział;\nB;;smok\n", {
      ...options,
      branchId: null,
    });
    expect(plan.rows).toEqual([]);
    expect(plan.errors.map((error) => error.message)).toEqual([
      "crm_import_no_branch",
      "crm_unknown_contact_role",
    ]);
  });
});
