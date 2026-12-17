/**
 * JPK_MAG(2), schema v1-0 (http://jpk.mf.gov.pl/wzor/2025/11/24/11242/).
 * Builds the XML file of one magazyn and period from the jsonb returned by
 * the SQL function inventory_jpk_mag_export. Pure: no I/O, easy to test.
 */

export const JPK_MAG_NAMESPACE = "http://jpk.mf.gov.pl/wzor/2025/11/24/11242/";
export const ETD_NAMESPACE =
  "http://crd.gov.pl/xml/schematy/dziedzinowe/mf/2022/01/05/eD/DefinicjeTypy/";

export type JpkMagSection = "PZ" | "PW" | "WZ" | "RW" | "MMWE" | "MMWY";

export type JpkTaxProfile = {
  nip: string;
  full_name: string;
  regon: string | null;
  wojewodztwo: string;
  powiat: string;
  gmina: string;
  ulica: string | null;
  nr_domu: string;
  nr_lokalu: string | null;
  miejscowosc: string;
  kod_pocztowy: string;
  kod_urzedu: string;
  jpk_mag_method: number;
};

export type JpkMagLine = {
  line_number: number;
  code: string | null;
  name: string;
  quantity: number;
  unit: string | null;
  unit_price: number | null;
  value: number | null;
};

export type JpkMagDocument = {
  movement_id: string;
  section: JpkMagSection;
  document_number: string | null;
  movement_type_code: string;
  document_date: string;
  operation_date: string;
  counterparty: string | null;
  invoice_reference: string | null;
  ksef_reference: string | null;
  invoice_date: string | null;
  total_value: number | null;
  lines: JpkMagLine[];
};

export type JpkMagExport = {
  warehouse: { id: string; code: string; name: string };
  date_from: string;
  date_to: string;
  profile: JpkTaxProfile | null;
  documents: JpkMagDocument[];
};

type SectionSpec = {
  /** Header date of the goods moving: DataOtrzymaniaPZ, DataWydaniaWZ … */
  movedDate: string;
  /** Required party element (Dostawca, OdbiorcaWZ) or optional one (DokadRW …). */
  party: { name: string; required: boolean } | null;
  /** Invoice elements, in schema order, before or after the party. */
  invoice: "afterParty" | "beforeParty" | null;
  goodsCode: string;
  goodsName: string;
  quantity: string;
};

const SECTIONS: Record<JpkMagSection, SectionSpec> = {
  PZ: {
    movedDate: "DataOtrzymaniaPZ",
    party: { name: "Dostawca", required: true },
    invoice: "afterParty",
    goodsCode: "KodTowaruPZ",
    goodsName: "NazwaTowaruPZ",
    quantity: "IloscPrzyjetaPZ",
  },
  PW: {
    movedDate: "DataOtrzymaniaPW",
    party: null,
    invoice: null,
    goodsCode: "KodProduktuPW",
    goodsName: "NazwaProduktuPW",
    quantity: "IloscPrzyjetaPW",
  },
  WZ: {
    movedDate: "DataWydaniaWZ",
    party: { name: "OdbiorcaWZ", required: true },
    invoice: "afterParty",
    goodsCode: "KodTowaruWZ",
    goodsName: "NazwaTowaruWZ",
    quantity: "IloscWydanaWZ",
  },
  RW: {
    movedDate: "DataWydaniaRW",
    party: { name: "DokadRW", required: false },
    invoice: "beforeParty",
    goodsCode: "KodTowaruRW",
    goodsName: "NazwaTowaruRW",
    quantity: "IloscWydanaRW",
  },
  MMWE: {
    movedDate: "DataPrzyjeciaMMWE",
    party: { name: "SkadMMWE", required: false },
    invoice: null,
    goodsCode: "KodTowaruMMWE",
    goodsName: "NazwaTowaruMMWE",
    quantity: "IloscPrzyjetaMMWE",
  },
  MMWY: {
    movedDate: "DataWydaniaMMWY",
    party: { name: "DokadMMWY", required: false },
    invoice: null,
    goodsCode: "KodTowaruMMWY",
    goodsName: "NazwaTowaruMMWY",
    quantity: "IloscWydanaMMWY",
  },
};

const SECTION_ORDER: JpkMagSection[] = ["PZ", "PW", "WZ", "RW", "MMWE", "MMWY"];

export function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/** TZnakowyJPK: token of 1–256 characters. */
function text(value: string | null | undefined, max = 256): string | null {
  if (value == null) return null;
  const token = value.replace(/\s+/g, " ").trim();
  if (!token) return null;
  return Array.from(token).slice(0, max).join("");
}

/** TKwotowy: up to 2 decimals. */
export function formatAmount(value: number): string {
  return (Math.round(value * 100) / 100).toFixed(2);
}

/** TIlosciJPK: up to 6 decimals, no trailing zeros. */
export function formatQuantity(value: number): string {
  const fixed = (Math.round(value * 1e6) / 1e6).toFixed(6);
  return fixed.replace(/\.?0+$/, "");
}

function el(tag: string, value: string | null | undefined, indent: string): string {
  if (value == null || value === "") return "";
  return `${indent}<${tag}>${escapeXml(value)}</${tag}>\n`;
}

export type JpkMagBuildError = "missing_profile";

export function buildJpkMagXml(
  data: JpkMagExport,
  options: { generatedAt?: Date; currency?: string } = {}
): { ok: true; xml: string; fileName: string } | { ok: false; error: JpkMagBuildError } {
  const profile = data.profile;
  if (!profile) return { ok: false, error: "missing_profile" };

  const generatedAt = (options.generatedAt ?? new Date()).toISOString().replace(/\.\d{3}Z$/, "Z");
  const out: string[] = [];
  out.push('<?xml version="1.0" encoding="UTF-8"?>\n');
  out.push(`<tns:JPK xmlns:tns="${JPK_MAG_NAMESPACE}" xmlns:etd="${ETD_NAMESPACE}">\n`);

  out.push("  <tns:Naglowek>\n");
  out.push(
    '    <tns:KodFormularza kodSystemowy="JPK_MAG (2)" wersjaSchemy="1-0">JPK_MAG</tns:KodFormularza>\n'
  );
  out.push("    <tns:WariantFormularza>2</tns:WariantFormularza>\n");
  out.push("    <tns:CelZlozenia>1</tns:CelZlozenia>\n");
  out.push(el("tns:DataWytworzeniaJPK", generatedAt, "    "));
  out.push(el("tns:DataOd", data.date_from, "    "));
  out.push(el("tns:DataDo", data.date_to, "    "));
  out.push(el("tns:DomyslnyKodWaluty", options.currency ?? "PLN", "    "));
  out.push(el("tns:KodUrzedu", profile.kod_urzedu, "    "));
  out.push("  </tns:Naglowek>\n");

  out.push("  <tns:Podmiot1>\n");
  out.push("    <tns:IdentyfikatorPodmiotu>\n");
  out.push(el("etd:NIP", profile.nip, "      "));
  out.push(el("etd:PelnaNazwa", text(profile.full_name, 240), "      "));
  out.push(el("etd:REGON", profile.regon, "      "));
  out.push("    </tns:IdentyfikatorPodmiotu>\n");
  out.push("    <tns:Adres>\n");
  out.push("      <tns:AdresPol>\n");
  out.push(el("etd:KodKraju", "PL", "        "));
  out.push(el("etd:Wojewodztwo", text(profile.wojewodztwo), "        "));
  out.push(el("etd:Powiat", text(profile.powiat), "        "));
  out.push(el("etd:Gmina", text(profile.gmina), "        "));
  out.push(el("etd:Ulica", text(profile.ulica), "        "));
  out.push(el("etd:NrDomu", text(profile.nr_domu), "        "));
  out.push(el("etd:NrLokalu", text(profile.nr_lokalu), "        "));
  out.push(el("etd:Miejscowosc", text(profile.miejscowosc), "        "));
  out.push(el("etd:KodPocztowy", profile.kod_pocztowy, "        "));
  out.push("      </tns:AdresPol>\n");
  out.push("    </tns:Adres>\n");
  out.push("  </tns:Podmiot1>\n");

  out.push(el("tns:Magazyn", text(`${data.warehouse.code} ${data.warehouse.name}`), "  "));
  out.push(el("tns:Metoda", String(profile.jpk_mag_method), "  "));

  for (const section of SECTION_ORDER) {
    const spec = SECTIONS[section];
    for (const doc of data.documents.filter((d) => d.section === section)) {
      out.push(buildDocument(section, spec, doc));
    }
  }

  out.push("</tns:JPK>\n");

  const fileName = `JPK_MAG_${data.warehouse.code}_${data.date_from}_${data.date_to}.xml`.replace(
    /[^A-Za-z0-9_.-]/g,
    "_"
  );
  return { ok: true, xml: out.join(""), fileName };
}

function buildDocument(section: JpkMagSection, spec: SectionSpec, doc: JpkMagDocument): string {
  const p = "tns:";
  const i2 = "    ";
  const i3 = "      ";
  const parts: string[] = [];
  parts.push(`  <${p}${section}>\n`);
  parts.push(`${i2}<${p}${section}Wartosc>\n`);
  parts.push(el(`${p}Numer${section}`, text(doc.document_number) ?? doc.movement_id, i3));
  parts.push(el(`${p}Data${section}`, doc.document_date, i3));
  if (doc.total_value != null) {
    parts.push(el(`${p}Wartosc${section}`, formatAmount(doc.total_value), i3));
  }
  parts.push(el(`${p}${spec.movedDate}`, doc.operation_date, i3));

  const invoice = () =>
    el(`${p}NumerFa${section}`, text(doc.invoice_reference), i3) +
    el(`${p}NrKSeF${section}`, text(doc.ksef_reference), i3) +
    el(`${p}DataFa${section}`, doc.invoice_date, i3);

  if (spec.invoice === "beforeParty") parts.push(invoice());
  if (spec.party) {
    const party = text(doc.counterparty) ?? (spec.party.required ? "-" : null);
    parts.push(el(`${p}${spec.party.name}`, party, i3));
  }
  if (spec.invoice === "afterParty") parts.push(invoice());

  doc.lines.forEach((line, index) => {
    const i4 = "        ";
    parts.push(`${i3}<${p}${section}Wiersz>\n`);
    parts.push(el(`${p}NrWiersza${section}`, String(index + 1), i4));
    parts.push(el(`${p}${spec.goodsCode}`, text(line.code), i4));
    parts.push(el(`${p}${spec.goodsName}`, text(line.name) ?? "-", i4));
    parts.push(el(`${p}${spec.quantity}`, formatQuantity(line.quantity), i4));
    parts.push(el(`${p}JednostkaMiary${section}`, text(line.unit), i4));
    if (line.unit_price != null) {
      parts.push(el(`${p}CenaJedn${section}`, formatAmount(line.unit_price), i4));
    }
    if (line.value != null) {
      parts.push(el(`${p}WartoscPozycji${section}`, formatAmount(line.value), i4));
    }
    parts.push(`${i3}</${p}${section}Wiersz>\n`);
  });

  parts.push(`${i2}</${p}${section}Wartosc>\n`);
  parts.push(`  </${p}${section}>\n`);
  return parts.join("");
}

/** The KSeF number pattern of the JPK_MAG(2) schema (TNumerKSeF). */
export const KSEF_NUMBER_PATTERN =
  /^([1-9]((\d[1-9])|([1-9]\d))\d{7}|M\d{9}|[A-Z]{3}\d{7})-(20[2-9][0-9]|2[1-9][0-9]{2}|[3-9][0-9]{3})(0[1-9]|1[0-2])(0[1-9]|[1-2][0-9]|3[0-1])-([0-9A-F]{6})-?([0-9A-F]{6})-([0-9A-F]{2})$/;

export function isValidKsefNumber(value: string): boolean {
  return KSEF_NUMBER_PATTERN.test(value.trim().toUpperCase());
}
