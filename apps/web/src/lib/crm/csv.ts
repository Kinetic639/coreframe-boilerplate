/**
 * CSV import and export of CRM counterparties and people.
 *
 * Export: semicolons, a BOM and Polish headers, the format Excel in Polish
 * opens as it is. Import: the same file back, or any CSV with a header row
 * (semicolons, commas or tabs), with Polish or English column names. Each row
 * is checked here; the database adds the rows in one call and reports each.
 */
import {
  createCrmContactSchema,
  createCrmPartySchema,
  crmPartyContactRelationshipSchema,
  crmPartyRoleSchema,
  type CrmPartyRole,
} from "@/lib/validations/crm";

// ---------------------------------------------------------------------------
// Writing
// ---------------------------------------------------------------------------

type Cell = string | number | null | undefined;

/**
 * Rows as CSV: semicolons, CRLF, a UTF-8 BOM, quotes where needed. A value
 * starting with = + - @ gets a ' so a spreadsheet does not run it as a
 * formula; the import takes the ' off again.
 */
export function toCrmCsv(rows: ReadonlyArray<ReadonlyArray<Cell>>): string {
  return "\uFEFF" + rows.map((row) => row.map(csvCell).join(";")).join("\r\n") + "\r\n";
}

function csvCell(value: Cell): string {
  let text = value === null || value === undefined ? "" : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[";\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

/** The separator of the header line: semicolon, comma or tab, outside quotes. */
export function detectDelimiter(text: string): ";" | "," | "\t" {
  const counts = { ";": 0, ",": 0, "\t": 0 };
  let quoted = false;
  for (const char of text) {
    if (char === '"') quoted = !quoted;
    else if (!quoted && (char === "\n" || char === "\r")) break;
    else if (!quoted && char in counts) counts[char as keyof typeof counts] += 1;
  }
  if (counts[";"] >= counts[","] && counts[";"] >= counts["\t"] && counts[";"] > 0) return ";";
  if (counts["\t"] > counts[","]) return "\t";
  return ",";
}

/**
 * All rows of a CSV text (quotes, doubled quotes and line breaks in quotes).
 * Blank rows stay, so a row's position is its row number in a spreadsheet.
 */
export function parseCrmCsv(input: string): string[][] {
  const text = input.replace(/^\uFEFF/, "");
  const delimiter = detectDelimiter(text);
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quoted) {
      if (char === '"' && text[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        cell += char;
      }
      continue;
    }
    if (char === '"') {
      quoted = true;
    } else if (char === delimiter) {
      row.push(cell);
      cell = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[index + 1] === "\n") index += 1;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += char;
    }
  }
  if (cell !== "" || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

function isBlank(record: string[]): boolean {
  return record.every((value) => value.trim() === "");
}

/** A header or a value for matching: lower case, no Polish letters, no spaces. */
export function normalizeKey(value: string): string {
  return value
    .toLowerCase()
    .replace(/ł/g, "l")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]/g, "");
}

/** The cell as typed, without the ' the export puts before = + - @. */
function clean(value: string | undefined): string {
  const text = (value ?? "").trim();
  return /^'[=+\-@]/.test(text) ? text.slice(1) : text;
}

function list(value: string): string[] {
  return value
    .split(/[,|]/)
    .map((item) => item.trim())
    .filter(Boolean);
}

type ColumnDef<K extends string> = { key: K; label: string; aliases?: string[] };

/** Column index of each known key, by header (key, Polish label or alias). */
function mapHeaders<K extends string>(
  headers: string[],
  columns: ReadonlyArray<ColumnDef<K>>
): Map<K, number> {
  const lookup = new Map<string, K>();
  for (const column of columns) {
    for (const name of [column.key, column.label, ...(column.aliases ?? [])]) {
      lookup.set(normalizeKey(name), column.key);
    }
  }
  const map = new Map<K, number>();
  headers.forEach((header, index) => {
    const key = lookup.get(normalizeKey(header));
    if (key && !map.has(key)) map.set(key, index);
  });
  return map;
}

export type CrmImportRowError = { row: number; field: string | null; message: string };

export type CrmImportPlan<T> = {
  rows: T[];
  errors: CrmImportRowError[];
  /** Header names the file has that no column matched (ignored). */
  unknownColumns: string[];
  total: number;
};

function zodErrors(
  row: number,
  issues: ReadonlyArray<{ path: ReadonlyArray<PropertyKey>; message: string }>
): CrmImportRowError[] {
  return issues.map((issue) => ({
    row,
    field: issue.path.length ? String(issue.path[0]) : null,
    message: issue.message,
  }));
}

// ---------------------------------------------------------------------------
// Counterparties
// ---------------------------------------------------------------------------

export const CRM_PARTY_CSV_COLUMNS = [
  { key: "counterparty_number", label: "Numer", aliases: ["nr", "number"] },
  { key: "display_name", label: "Nazwa", aliases: ["name", "nazwa skrocona"] },
  { key: "legal_name", label: "Pełna nazwa", aliases: ["nazwa pelna", "legal name"] },
  { key: "party_kind", label: "Rodzaj", aliases: ["kind", "typ"] },
  { key: "tax_id", label: "NIP", aliases: ["tax id", "nip kontrahenta"] },
  { key: "vat_id", label: "NIP UE", aliases: ["vat id", "vat ue"] },
  { key: "regon", label: "REGON" },
  { key: "krs", label: "KRS" },
  { key: "email", label: "E-mail", aliases: ["mail"] },
  { key: "phone", label: "Telefon", aliases: ["tel"] },
  { key: "website", label: "Strona www", aliases: ["www", "strona"] },
  { key: "roles", label: "Role", aliases: ["rola"] },
  { key: "status", label: "Status" },
  { key: "tags", label: "Tagi", aliases: ["tag"] },
  { key: "country_code", label: "Kraj", aliases: ["country"] },
  {
    key: "default_payment_days",
    label: "Termin płatności",
    aliases: ["termin platnosci dni", "payment days"],
  },
  { key: "default_currency", label: "Waluta", aliases: ["currency"] },
  { key: "street", label: "Ulica" },
  { key: "building_number", label: "Nr budynku", aliases: ["numer budynku", "nr domu"] },
  { key: "unit_number", label: "Nr lokalu", aliases: ["numer lokalu"] },
  { key: "postal_code", label: "Kod pocztowy", aliases: ["kod"] },
  { key: "city", label: "Miasto", aliases: ["miejscowosc"] },
  { key: "notes", label: "Uwagi", aliases: ["notatki"] },
] as const satisfies ReadonlyArray<ColumnDef<string>>;

type PartyColumn = (typeof CRM_PARTY_CSV_COLUMNS)[number]["key"];

const ROLE_NAMES: Record<string, CrmPartyRole> = {
  dostawca: "supplier",
  klient: "client",
  kontrahent: "contractor",
  wykonawca: "contractor",
  sprzedawca: "vendor",
  partner: "partner",
  odbiorca: "receiver",
  platnik: "payer",
  inny: "other",
  inna: "other",
};

const KIND_NAMES: Record<string, "organization" | "individual"> = {
  organization: "organization",
  firma: "organization",
  organizacja: "organization",
  individual: "individual",
  osoba: "individual",
  osobafizyczna: "individual",
};

const STATUS_NAMES: Record<string, "active" | "inactive" | "archived"> = {
  active: "active",
  aktywny: "active",
  inactive: "inactive",
  nieaktywny: "inactive",
  archived: "archived",
  archiwum: "archived",
  zarchiwizowany: "archived",
};

/** Role keys from a cell ("dostawca, klient" or "supplier|client"); unknown names are null. */
export function parsePartyRoles(value: string): Array<CrmPartyRole | null> {
  return list(value).map((name) => {
    const key = normalizeKey(name);
    const parsed = crmPartyRoleSchema.safeParse(key);
    return parsed.success ? parsed.data : (ROLE_NAMES[key] ?? null);
  });
}

/** One counterparty for crm_import_parties. */
export type CrmPartyImportRow = {
  row: number;
  party: Record<string, unknown>;
  roles: CrmPartyRole[];
  address: Record<string, string> | null;
};

/**
 * Counterparty rows from a CSV text. Rows without roles get the default
 * roles (from the CRM settings); rows with errors are left out and listed.
 */
export function planPartyImport(
  csv: string,
  defaultRoles: CrmPartyRole[]
): CrmImportPlan<CrmPartyImportRow> {
  const [header = [], ...records] = parseCrmCsv(csv);
  const columns = mapHeaders<PartyColumn>(header, CRM_PARTY_CSV_COLUMNS);
  const unknownColumns = header.filter(
    (_, index) => ![...columns.values()].includes(index) && header[index].trim() !== ""
  );
  const rows: CrmPartyImportRow[] = [];
  const errors: CrmImportRowError[] = [];

  if (!columns.has("display_name") && !columns.has("legal_name")) {
    errors.push({ row: 1, field: "display_name", message: "crm_import_missing_name_column" });
    return {
      rows,
      errors,
      unknownColumns,
      total: records.filter((record) => !isBlank(record)).length,
    };
  }

  records.forEach((record, index) => {
    if (isBlank(record)) return;
    const row = index + 2;
    const get = (key: PartyColumn) => {
      const position = columns.get(key);
      return position === undefined ? "" : clean(record[position]);
    };
    const rowErrors: CrmImportRowError[] = [];

    const roles = parsePartyRoles(get("roles"));
    if (roles.some((role) => role === null)) {
      rowErrors.push({ row, field: "roles", message: "crm_import_unknown_role" });
    }
    const kindText = get("party_kind");
    const kind = kindText ? KIND_NAMES[normalizeKey(kindText)] : "organization";
    if (!kind) rowErrors.push({ row, field: "party_kind", message: "crm_invalid" });
    const statusText = get("status");
    const status = statusText ? STATUS_NAMES[normalizeKey(statusText)] : "active";
    if (!status) rowErrors.push({ row, field: "status", message: "crm_invalid" });
    const daysText = get("default_payment_days");
    const days = daysText ? Number(daysText.replace(/\s|dni/gi, "")) : null;
    if (days !== null && !Number.isInteger(days)) {
      rowErrors.push({ row, field: "default_payment_days", message: "crm_invalid" });
    }

    const name = get("display_name") || get("legal_name");
    const parsed = createCrmPartySchema.safeParse({
      party_kind: kind ?? "organization",
      display_name: name,
      legal_name: get("legal_name"),
      tax_id: get("tax_id"),
      vat_id: get("vat_id"),
      regon: get("regon"),
      krs: get("krs"),
      email: get("email"),
      phone: get("phone"),
      website: get("website"),
      status: status ?? "active",
      notes: get("notes"),
      country_code: get("country_code") || undefined,
      default_payment_days: Number.isInteger(days) ? days : null,
      default_currency: get("default_currency") || null,
      tags: list(get("tags")),
    });
    if (!parsed.success) rowErrors.push(...zodErrors(row, parsed.error.issues));

    if (rowErrors.length > 0 || !parsed.success) {
      errors.push(...rowErrors);
      return;
    }

    const address = {
      street: get("street"),
      building_number: get("building_number"),
      unit_number: get("unit_number"),
      postal_code: get("postal_code"),
      city: get("city"),
    };
    const hasAddress = Object.values(address).some(Boolean);
    const party: Record<string, unknown> = { ...parsed.data };
    for (const key of ["roles", "addresses", "contacts", "bank_accounts"]) delete party[key];
    const known = roles.filter((role): role is CrmPartyRole => role !== null);

    rows.push({
      row,
      party,
      roles: known.length ? Array.from(new Set(known)) : defaultRoles,
      address: hasAddress ? { address_type: "registered", ...address } : null,
    });
  });

  return {
    rows,
    errors,
    unknownColumns,
    total: records.filter((record) => !isBlank(record)).length,
  };
}

/** A counterparty as the export reads it. */
export type CrmPartyExportRecord = {
  counterparty_number: number;
  display_name: string;
  legal_name: string | null;
  party_kind: string;
  tax_id: string | null;
  vat_id: string | null;
  regon: string | null;
  krs: string | null;
  email: string | null;
  phone: string | null;
  website: string | null;
  roles: string[];
  status: string;
  tags: string[];
  country_code: string | null;
  default_payment_days: number | null;
  default_currency: string | null;
  address: {
    street: string | null;
    building_number: string | null;
    unit_number: string | null;
    postal_code: string | null;
    city: string | null;
  } | null;
  notes: string | null;
};

export function partiesToCsv(parties: ReadonlyArray<CrmPartyExportRecord>): string {
  const header = CRM_PARTY_CSV_COLUMNS.map((column) => column.label);
  const rows = parties.map((party) =>
    CRM_PARTY_CSV_COLUMNS.map((column): Cell => {
      switch (column.key) {
        case "roles":
          return party.roles.join(", ");
        case "tags":
          return party.tags.join(", ");
        case "street":
        case "building_number":
        case "unit_number":
        case "postal_code":
        case "city":
          return party.address?.[column.key] ?? null;
        default:
          return party[column.key];
      }
    })
  );
  return toCrmCsv([header, ...rows]);
}

// ---------------------------------------------------------------------------
// People
// ---------------------------------------------------------------------------

export const CRM_CONTACT_CSV_COLUMNS = [
  { key: "display_name", label: "Nazwa", aliases: ["imie i nazwisko", "name", "osoba"] },
  { key: "first_name", label: "Imię", aliases: ["first name"] },
  { key: "last_name", label: "Nazwisko", aliases: ["last name"] },
  { key: "email", label: "E-mail", aliases: ["mail"] },
  { key: "phone", label: "Telefon", aliases: ["tel"] },
  { key: "mobile", label: "Komórka", aliases: ["telefon komorkowy", "mobile"] },
  { key: "job_title", label: "Stanowisko", aliases: ["job title", "funkcja"] },
  { key: "visibility_scope", label: "Widoczność", aliases: ["visibility"] },
  { key: "party_name", label: "Kontrahent", aliases: ["firma"] },
  { key: "party_tax_id", label: "NIP kontrahenta", aliases: ["nip"] },
  { key: "party_number", label: "Numer kontrahenta", aliases: ["nr kontrahenta"] },
  { key: "relationship_type", label: "Rola przy kontrahencie", aliases: ["rola"] },
  { key: "notes", label: "Uwagi", aliases: ["notatki"] },
] as const satisfies ReadonlyArray<ColumnDef<string>>;

type ContactColumn = (typeof CRM_CONTACT_CSV_COLUMNS)[number]["key"];

const VISIBILITY_NAMES: Record<string, "private" | "branch" | "organization"> = {
  private: "private",
  prywatny: "private",
  prywatna: "private",
  branch: "branch",
  oddzial: "branch",
  oddzialowy: "branch",
  organization: "organization",
  organizacja: "organization",
  wszyscy: "organization",
};

const RELATIONSHIP_NAMES: Record<string, string> = {
  glowny: "primary",
  glowna: "primary",
  ksiegowosc: "billing",
  rozliczenia: "billing",
  sprzedaz: "sales",
  handlowiec: "sales",
  techniczny: "technical",
  serwis: "technical",
  wlasciciel: "owner",
  przedstawiciel: "representative",
  inny: "other",
  inna: "other",
};

/** One person for crm_import_contacts. */
export type CrmContactImportRow = {
  row: number;
  contact: Record<string, unknown>;
  party_tax_id: string | null;
  party_number: number | null;
  relationship_type: string;
};

/**
 * Person rows from a CSV text. A row without visibility gets the default
 * one; branch visibility uses the active branch. Custom person roles match
 * their key or label in the settings.
 */
export function planContactImport(
  csv: string,
  options: {
    defaultVisibility: "private" | "branch" | "organization";
    branchId: string | null;
    customRoles: ReadonlyArray<{ key: string; label: string }>;
  }
): CrmImportPlan<CrmContactImportRow> {
  const [header = [], ...records] = parseCrmCsv(csv);
  const columns = mapHeaders<ContactColumn>(header, CRM_CONTACT_CSV_COLUMNS);
  const unknownColumns = header.filter(
    (_, index) => ![...columns.values()].includes(index) && header[index].trim() !== ""
  );
  const rows: CrmContactImportRow[] = [];
  const errors: CrmImportRowError[] = [];

  if (!columns.has("display_name") && !columns.has("first_name") && !columns.has("last_name")) {
    errors.push({ row: 1, field: "display_name", message: "crm_import_missing_name_column" });
    return {
      rows,
      errors,
      unknownColumns,
      total: records.filter((record) => !isBlank(record)).length,
    };
  }

  const customByName = new Map<string, string>();
  for (const role of options.customRoles) {
    customByName.set(normalizeKey(role.key), role.key);
    customByName.set(normalizeKey(role.label), role.key);
  }

  records.forEach((record, index) => {
    if (isBlank(record)) return;
    const row = index + 2;
    const get = (key: ContactColumn) => {
      const position = columns.get(key);
      return position === undefined ? "" : clean(record[position]);
    };
    const rowErrors: CrmImportRowError[] = [];

    const visibilityText = get("visibility_scope");
    const visibility = visibilityText
      ? VISIBILITY_NAMES[normalizeKey(visibilityText)]
      : options.defaultVisibility;
    if (!visibility) rowErrors.push({ row, field: "visibility_scope", message: "crm_invalid" });
    if (visibility === "branch" && !options.branchId) {
      rowErrors.push({ row, field: "visibility_scope", message: "crm_import_no_branch" });
    }

    const relationshipText = get("relationship_type");
    let relationship = "primary";
    if (relationshipText) {
      const key = normalizeKey(relationshipText);
      const builtIn = crmPartyContactRelationshipSchema.safeParse(relationshipText.trim());
      const custom = customByName.get(key);
      const named = RELATIONSHIP_NAMES[key];
      const resolved = custom ?? (builtIn.success ? builtIn.data : named);
      if (resolved) relationship = resolved;
      else rowErrors.push({ row, field: "relationship_type", message: "crm_unknown_contact_role" });
    }

    const numberText = get("party_number");
    const partyNumber = numberText ? Number(numberText) : null;
    if (partyNumber !== null && !(Number.isInteger(partyNumber) && partyNumber > 0)) {
      rowErrors.push({ row, field: "party_number", message: "crm_invalid" });
    }

    const firstName = get("first_name");
    const lastName = get("last_name");
    const parsed = createCrmContactSchema.safeParse({
      visibility_scope: visibility ?? options.defaultVisibility,
      display_name: get("display_name") || [firstName, lastName].filter(Boolean).join(" "),
      first_name: firstName,
      last_name: lastName,
      email: get("email"),
      phone: get("phone"),
      mobile: get("mobile"),
      job_title: get("job_title"),
      notes: get("notes"),
    });
    if (!parsed.success) rowErrors.push(...zodErrors(row, parsed.error.issues));

    if (rowErrors.length > 0 || !parsed.success) {
      errors.push(...rowErrors);
      return;
    }

    rows.push({
      row,
      contact: {
        ...parsed.data,
        branch_id: parsed.data.visibility_scope === "branch" ? options.branchId : null,
      },
      party_tax_id: get("party_tax_id") || null,
      party_number: partyNumber,
      relationship_type: relationship,
    });
  });

  return {
    rows,
    errors,
    unknownColumns,
    total: records.filter((record) => !isBlank(record)).length,
  };
}

/** A person as the export reads it: one line per link to a counterparty. */
export type CrmContactExportRecord = {
  display_name: string;
  first_name: string | null;
  last_name: string | null;
  email: string | null;
  phone: string | null;
  mobile: string | null;
  job_title: string | null;
  visibility_scope: string;
  notes: string | null;
  links: Array<{
    party_name: string | null;
    party_tax_id: string | null;
    party_number: number | null;
    relationship_type: string;
  }>;
};

export function contactsToCsv(contacts: ReadonlyArray<CrmContactExportRecord>): string {
  const header = CRM_CONTACT_CSV_COLUMNS.map((column) => column.label);
  const rows: Cell[][] = [];
  for (const contact of contacts) {
    const links = contact.links.length ? contact.links : [null];
    for (const link of links) {
      rows.push(
        CRM_CONTACT_CSV_COLUMNS.map((column): Cell => {
          switch (column.key) {
            case "party_name":
              return link?.party_name ?? null;
            case "party_tax_id":
              return link?.party_tax_id ?? null;
            case "party_number":
              return link?.party_number ?? null;
            case "relationship_type":
              return link?.relationship_type ?? null;
            default:
              return contact[column.key];
          }
        })
      );
    }
  }
  return toCrmCsv([header, ...rows]);
}
