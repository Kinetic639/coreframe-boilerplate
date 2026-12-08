/**
 * Tax identifiers of counterparties: Polish NIP and REGON with their check
 * digits, EU VAT numbers with a country prefix, and the one-line addresses
 * the VAT white list returns.
 */

const NIP_WEIGHTS = [6, 5, 7, 2, 3, 4, 5, 6, 7];
const REGON9_WEIGHTS = [8, 9, 2, 3, 4, 5, 6, 7];
const REGON14_WEIGHTS = [2, 4, 8, 5, 0, 9, 7, 3, 6, 1, 2, 4, 8];

/** EU member states in VIES (EL is Greece there; XI is Northern Ireland). */
export const VIES_COUNTRIES = [
  "AT",
  "BE",
  "BG",
  "CY",
  "CZ",
  "DE",
  "DK",
  "EE",
  "EL",
  "ES",
  "FI",
  "FR",
  "HR",
  "HU",
  "IE",
  "IT",
  "LT",
  "LU",
  "LV",
  "MT",
  "NL",
  "PL",
  "PT",
  "RO",
  "SE",
  "SI",
  "SK",
  "XI",
] as const;
export type ViesCountry = (typeof VIES_COUNTRIES)[number];

/** Upper case, without spaces, dashes and dots; a Polish NIP without "PL". */
export function normalizeTaxId(value: string | null | undefined): string | null {
  const compact = (value ?? "").toUpperCase().replace(/[^0-9A-Z]/g, "");
  if (!compact) return null;
  const polish = compact.match(/^PL(\d{10})$/);
  return polish ? polish[1] : compact;
}

function checksum(digits: string, weights: number[], modulo = 11): number {
  const sum = weights.reduce((total, weight, index) => total + weight * Number(digits[index]), 0);
  return sum % modulo;
}

export function isValidNip(value: string | null | undefined): boolean {
  const nip = normalizeTaxId(value);
  if (!nip || !/^\d{10}$/.test(nip)) return false;
  const control = checksum(nip, NIP_WEIGHTS);
  return control !== 10 && control === Number(nip[9]);
}

export function isValidRegon(value: string | null | undefined): boolean {
  const regon = (value ?? "").replace(/\D/g, "");
  if (regon.length === 9) {
    return checksum(regon, REGON9_WEIGHTS) % 10 === Number(regon[8]);
  }
  if (regon.length === 14) {
    return checksum(regon, REGON14_WEIGHTS) % 10 === Number(regon[13]);
  }
  return false;
}

export function isValidKrs(value: string | null | undefined): boolean {
  return /^\d{10}$/.test((value ?? "").replace(/\s/g, ""));
}

export type TaxIdKind = "nip" | "eu_vat" | "other";

/**
 * What a tax id is: a Polish NIP (10 digits, with or without "PL"), an EU VAT
 * number (country prefix of a VIES state) or anything else.
 */
export function classifyTaxId(value: string | null | undefined): {
  kind: TaxIdKind;
  normalized: string | null;
  country: ViesCountry | null;
  number: string | null;
} {
  const normalized = normalizeTaxId(value);
  if (!normalized) return { kind: "other", normalized: null, country: null, number: null };
  if (/^\d{10}$/.test(normalized)) {
    return { kind: "nip", normalized, country: "PL", number: normalized };
  }
  const prefix = normalized.slice(0, 2) as ViesCountry;
  const rest = normalized.slice(2);
  if (VIES_COUNTRIES.includes(prefix) && /^[0-9A-Z+*]{2,12}$/.test(rest)) {
    return { kind: "eu_vat", normalized, country: prefix, number: rest };
  }
  return { kind: "other", normalized, country: null, number: null };
}

/**
 * A tax id the form may save: a valid NIP, an EU VAT number, or another
 * foreign identifier. Ten digits with a wrong check digit are a typo.
 */
export function taxIdProblem(value: string | null | undefined): "invalid_nip" | null {
  const { kind, normalized } = classifyTaxId(value);
  if (kind === "nip" && !isValidNip(normalized)) return "invalid_nip";
  return null;
}

export interface ParsedAddress {
  street: string | null;
  building_number: string | null;
  unit_number: string | null;
  postal_code: string | null;
  city: string | null;
}

/**
 * Splits a Polish one-line address ("UL. PROSTA 49/2, 00-838 WARSZAWA") into
 * fields. What cannot be told apart stays in the street.
 */
export function parsePolishAddress(value: string | null | undefined): ParsedAddress | null {
  const text = (value ?? "").replace(/\s+/g, " ").trim();
  if (!text) return null;

  const postal = text.match(/(\d{2}-\d{3})\s+(.+)$/);
  const postalCode = postal?.[1] ?? null;
  const city = postal?.[2]?.trim() || null;
  const streetPart = (postal ? text.slice(0, postal.index) : text).replace(/[,\s]+$/, "").trim();

  // "ul. Prosta 49/2" or "Prosta 49 lok. 2": the last number group is the building.
  const building = streetPart.match(/^(.*?)\s+(\d+[A-Za-z]?)(?:\s*(?:\/|lok\.?|m\.)\s*(\w+))?$/i);
  return {
    street: (building ? building[1] : streetPart) || null,
    building_number: building?.[2] ?? null,
    unit_number: building?.[3] ?? null,
    postal_code: postalCode,
    city,
  };
}

/** A bank account number without spaces; Polish 26 digits get no prefix. */
export function normalizeBankAccount(value: string | null | undefined): string | null {
  const compact = (value ?? "").toUpperCase().replace(/[^0-9A-Z]/g, "");
  if (!compact) return null;
  const polish = compact.match(/^PL(\d{26})$/);
  return polish ? polish[1] : compact;
}
