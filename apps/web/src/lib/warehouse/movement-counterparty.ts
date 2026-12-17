/**
 * Kontrahent z CRM na ruchu magazynowym (decyzja 2026-11-29).
 *
 * Każdy ruch zewnętrzny wymaga kontrahenta wybranego z CRM: PZ (101), jego
 * korekta (102), WZ (201, odbiorca) i zwrot do dostawcy (122, odbiorca). Ruchy wewnętrzne (inwentaryzacja, przesunięcia BIN, rozchód
 * wewnętrzny na zlecenie) i między oddziałami (strona to oddział) nie wymagają
 * kontrahenta, bo strony wpisuje system. Nowy typ ruchu zewnętrznego (np. WZ)
 * dopisz tutaj.
 */
import type { MovementPartyDetails } from "./inventory-types";

export const CRM_COUNTERPARTY_REQUIRED_CODES: ReadonlySet<string> = new Set([
  "101",
  "102",
  "122",
  "201",
]);

export function movementRequiresCrmCounterparty(typeCode: string | null | undefined): boolean {
  return !!typeCode && CRM_COUNTERPARTY_REQUIRED_CODES.has(typeCode);
}

type PartyDetailsLike = { crmPartyId?: unknown } | null | undefined;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The CRM party a movement side names, or null when it is free text or a branch. */
export function crmPartyIdOf(details: PartyDetailsLike): string | null {
  const id = details && typeof details === "object" ? details.crmPartyId : null;
  return typeof id === "string" && UUID_RE.test(id) ? id : null;
}

/** The CRM party of the movement: the sender, or the recipient when only it names one. */
export function movementCrmPartyId(
  senderDetails: PartyDetailsLike,
  recipientDetails: PartyDetailsLike
): string | null {
  return crmPartyIdOf(senderDetails) ?? crmPartyIdOf(recipientDetails);
}

type CrmPartySnapshot = NonNullable<MovementPartyDetails["counterpartySnapshot"]>;

/** A movement side filled from a CRM party, as the editor fills it on a pick. */
export function movementPartyDetailsFromCrm(party: CrmPartySnapshot): MovementPartyDetails {
  const address = party.address ?? null;
  const street = [address?.street, address?.building_number, address?.unit_number]
    .filter(Boolean)
    .join(" ");
  const details: MovementPartyDetails = {
    name: (party.legal_name ?? party.display_name).slice(0, 200),
    entityNumber: party.counterparty_number,
    crmPartyId: party.id,
    counterpartyNumber: party.counterparty_number,
    counterpartySnapshot: party,
  };
  if (party.tax_id) details.nip = party.tax_id.slice(0, 20);
  if (party.phone) details.phone = party.phone.slice(0, 50);
  if (street) details.street = street.slice(0, 200);
  if (address?.postal_code) details.postalCode = address.postal_code.slice(0, 10);
  if (address?.city) details.city = address.city.slice(0, 100);
  return details;
}
