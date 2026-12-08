import { describe, expect, it } from "vitest";
import { contactToVCard, vCardFileName } from "../vcard";

describe("contactToVCard", () => {
  it("writes a vCard 3.0 with escaped values", () => {
    const card = contactToVCard({
      display_name: "Anna Nowak",
      first_name: "Anna",
      last_name: "Nowak",
      email: "anna@x.pl",
      phone: "22 100 20 30",
      mobile: null,
      job_title: "Kierownik, serwis",
      notes: "linia 1\nlinia 2; koniec",
      organization: "Detto",
    });
    expect(card.split("\r\n")).toEqual([
      "BEGIN:VCARD",
      "VERSION:3.0",
      "N:Nowak;Anna;;;",
      "FN:Anna Nowak",
      "ORG:Detto",
      "TITLE:Kierownik\\, serwis",
      "EMAIL;TYPE=INTERNET:anna@x.pl",
      "TEL;TYPE=WORK,VOICE:22 100 20 30",
      "NOTE:linia 1\\nlinia 2\\; koniec",
      "END:VCARD",
      "",
    ]);
  });

  it("folds long lines at 75 octets without splitting a letter", () => {
    const card = contactToVCard({
      display_name: "Ż".repeat(60),
      first_name: null,
      last_name: null,
      email: null,
      phone: null,
      mobile: null,
      job_title: null,
      notes: null,
    });
    const encoder = new TextEncoder();
    const lines = card.split("\r\n");
    for (const line of lines) expect(encoder.encode(line).length).toBeLessThanOrEqual(75);
    const fn = card.slice(card.indexOf("FN:"), card.indexOf("\r\nEND")).replace(/\r\n /g, "");
    expect(fn).toBe(`FN:${"Ż".repeat(60)}`);
  });
});

describe("vCardFileName", () => {
  it("keeps ASCII letters and digits", () => {
    expect(vCardFileName("Łukasz Żółć (serwis)")).toBe("Lukasz-Zolc-serwis.vcf");
    expect(vCardFileName("???")).toBe("kontakt.vcf");
  });
});
