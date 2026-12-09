import "server-only";

import { normalizeBankAccount, parsePolishAddress, type ParsedAddress } from "@/lib/crm/tax-id";

/**
 * Public registries for counterparty data, both free and without a key:
 * the Polish VAT white list (Ministry of Finance) and the EU VIES service.
 * Called only from the server.
 */

const WHITELIST_URL = "https://wl-api.mf.gov.pl";
const VIES_URL = "https://ec.europa.eu/taxation_customs/vies/rest-api";
const TIMEOUT_MS = 8000;

export type RegistrySource = "whitelist" | "vies";
export type VatStatus = "active" | "exempt" | "not_registered" | "invalid";

/** What a registry says about a company, in one shape for both sources. */
export interface RegistryCompany {
  source: RegistrySource;
  found: boolean;
  /** VIES: the VAT number is valid for intra-EU trade. */
  valid: boolean | null;
  name: string | null;
  tax_id: string;
  country_code: string;
  regon: string | null;
  krs: string | null;
  vat_status: VatStatus | null;
  address: (ParsedAddress & { country: string; raw: string }) | null;
  bank_accounts: string[];
  request_id: string | null;
  checked_at: string;
}

export class RegistryUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RegistryUnavailableError";
  }
}

type Fetch = typeof fetch;

/** Today in Poland, as the white list wants it (YYYY-MM-DD). */
export function warsawDate(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Warsaw",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

export function vatStatusFromWhitelist(value: string | null | undefined): VatStatus | null {
  switch ((value ?? "").trim().toLowerCase()) {
    case "czynny":
      return "active";
    case "zwolniony":
      return "exempt";
    case "":
      return null;
    default:
      return "not_registered";
  }
}

async function getJson(fetchImpl: Fetch, url: string): Promise<{ status: number; body: unknown }> {
  let response: Response;
  try {
    response = await fetchImpl(url, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    });
  } catch (error) {
    throw new RegistryUnavailableError(error instanceof Error ? error.message : String(error));
  }
  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  return { status: response.status, body };
}

type WhitelistSubject = {
  name?: string | null;
  nip?: string | null;
  statusVat?: string | null;
  regon?: string | null;
  krs?: string | null;
  residenceAddress?: string | null;
  workingAddress?: string | null;
  accountNumbers?: string[] | null;
};

/** The VAT white list entry for a NIP (one of the 100 daily searches). */
export async function fetchWhitelistByNip(
  nip: string,
  fetchImpl: Fetch = fetch,
  now = new Date()
): Promise<RegistryCompany> {
  const { status, body } = await getJson(
    fetchImpl,
    `${WHITELIST_URL}/api/search/nip/${encodeURIComponent(nip)}?date=${warsawDate(now)}`
  );
  const result = (body as { result?: { subject?: WhitelistSubject | null; requestId?: string } })
    ?.result;
  if (status >= 500 || (status !== 200 && status !== 400) || (status === 200 && !result)) {
    throw new RegistryUnavailableError(`White list answered ${status}`);
  }

  const subject = result?.subject ?? null;
  const rawAddress = subject?.workingAddress || subject?.residenceAddress || null;
  const parsed = parsePolishAddress(rawAddress);
  return {
    source: "whitelist",
    found: Boolean(subject),
    valid: null,
    name: subject?.name?.trim() || null,
    tax_id: subject?.nip ?? nip,
    country_code: "PL",
    regon: subject?.regon?.trim() || null,
    krs: subject?.krs?.trim() || null,
    vat_status: subject ? vatStatusFromWhitelist(subject.statusVat) : null,
    address: parsed && rawAddress ? { ...parsed, country: "PL", raw: rawAddress } : null,
    bank_accounts: (subject?.accountNumbers ?? [])
      .map((account) => normalizeBankAccount(account))
      .filter((account): account is string => Boolean(account)),
    request_id: result?.requestId ?? null,
    checked_at: now.toISOString(),
  };
}

/**
 * The VAT status alone, from the white list's status service (50 000 a day,
 * apart from the 100 searches): for the periodic check of suppliers.
 */
export async function fetchWhitelistStatus(
  nip: string,
  fetchImpl: Fetch = fetch
): Promise<VatStatus> {
  const { status, body } = await getJson(
    fetchImpl,
    `${WHITELIST_URL}/api2/status/nip/${encodeURIComponent(nip)}`
  );
  if (status !== 200) throw new RegistryUnavailableError(`White list status answered ${status}`);
  const subject = (body as { result?: { subject?: { statusCode?: string; statusVat?: string } } })
    ?.result?.subject;
  if (!subject) throw new RegistryUnavailableError("White list status without subject");
  // statusCode "I": the NIP itself is wrong.
  if (subject.statusCode === "I") return "invalid";
  return vatStatusFromWhitelist(subject.statusVat) ?? "not_registered";
}

type ViesBody = {
  isValid?: boolean;
  name?: string | null;
  address?: string | null;
  vatNumber?: string | null;
  userError?: string | null;
};

/** VIES: whether an EU VAT number is valid, with the name and address if given. */
export async function fetchVies(
  country: string,
  number: string,
  fetchImpl: Fetch = fetch,
  now = new Date()
): Promise<RegistryCompany> {
  const { status, body } = await getJson(
    fetchImpl,
    `${VIES_URL}/ms/${encodeURIComponent(country)}/vat/${encodeURIComponent(number)}`
  );
  const data = body as ViesBody | null;
  if (status !== 200 || !data || typeof data.isValid !== "boolean") {
    throw new RegistryUnavailableError(`VIES answered ${status}`);
  }
  // VIES says "---" for data a member state does not share.
  const clean = (value: string | null | undefined) => {
    const text = (value ?? "").replace(/\s+/g, " ").trim();
    return text && text !== "---" ? text : null;
  };
  const rawAddress = clean(data.address);
  const parsed = country === "PL" ? parsePolishAddress(rawAddress) : null;
  return {
    source: "vies",
    found: data.isValid,
    valid: data.isValid,
    name: clean(data.name),
    tax_id: `${country}${number}`,
    country_code: country === "EL" ? "GR" : country,
    regon: null,
    krs: null,
    vat_status: data.isValid ? "active" : "not_registered",
    address: rawAddress
      ? {
          ...(parsed ?? {
            street: rawAddress,
            building_number: null,
            unit_number: null,
            postal_code: null,
            city: null,
          }),
          country: country === "EL" ? "GR" : country,
          raw: rawAddress,
        }
      : null,
    bank_accounts: [],
    request_id: null,
    checked_at: now.toISOString(),
  };
}
