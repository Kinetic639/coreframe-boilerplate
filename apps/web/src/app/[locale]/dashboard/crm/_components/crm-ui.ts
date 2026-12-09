import type { CrmPartyRole } from "@/lib/validations/crm";

/** Counterparty roles in the order the forms and filters show them. */
export const CRM_PARTY_ROLES = [
  "supplier",
  "client",
  "contractor",
  "vendor",
  "partner",
  "receiver",
  "payer",
  "other",
] as const satisfies readonly CrmPartyRole[];

/** Built-in person roles on a counterparty (the organization can add more). */
export const CRM_PERSON_ROLES = [
  "primary",
  "billing",
  "sales",
  "technical",
  "owner",
  "representative",
  "other",
] as const;

export const CRM_VAT_STATUSES = ["active", "exempt", "not_registered", "invalid"] as const;

export interface CrmMemberOption {
  user_id: string;
  display_name: string;
}

/** What the counterparty and contact forms offer, read once on the server. */
export interface CrmFormOptions {
  members: CrmMemberOption[];
  tags: string[];
  contactRoles: { key: string; label: string }[];
  defaultRoles: CrmPartyRole[];
  /** The organization's own branches (a counterparty can stand for one). */
  branches?: { id: string; name: string }[];
}

/** The colour of a VAT status dot. */
export function vatTone(status: string | null | undefined) {
  switch (status) {
    case "active":
      return "bg-emerald-500";
    case "exempt":
      return "bg-sky-500";
    case "not_registered":
    case "invalid":
      return "bg-red-500";
    default:
      return "bg-muted-foreground/40";
  }
}

/** Initials for an avatar: "Jan Kowalski" → "JK". */
export function initials(name: string | null | undefined) {
  const parts = (name ?? "").trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "") + (parts[1]?.[0] ?? "")).toUpperCase() || "?";
}

/** "Ewa Maria Wróbel" → first "Ewa Maria", last "Wróbel" (older records saved one name). */
export function splitPersonName(name: string): { first: string; last: string } {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length < 2) return { first: parts[0] ?? "", last: "" };
  return { first: parts.slice(0, -1).join(" "), last: parts[parts.length - 1] };
}

/** A person's first and last name as saved, or split from the full name when both are empty. */
export function personNameParts(person: {
  first_name?: string | null;
  last_name?: string | null;
  display_name?: string | null;
}): { first: string; last: string } {
  if (person.first_name || person.last_name)
    return { first: person.first_name ?? "", last: person.last_name ?? "" };
  return splitPersonName(person.display_name ?? "");
}

/** The full name shown on lists and cards: "Ewa Wróbel". */
export function joinPersonName(first: string, last: string): string {
  return [first.trim(), last.trim()].filter(Boolean).join(" ");
}
