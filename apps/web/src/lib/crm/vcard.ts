/**
 * A person as a vCard 3.0 card (phones and Outlook import it). Lines are
 * CRLF, special characters escaped and long lines folded at 75 octets.
 */
export type CrmVCardContact = {
  display_name: string;
  first_name: string | null;
  last_name: string | null;
  email: string | null;
  phone: string | null;
  mobile: string | null;
  job_title: string | null;
  notes: string | null;
  /** The first linked counterparty goes in ORG. */
  organization?: string | null;
};

function escape(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/\r?\n/g, "\\n")
    .replace(/([,;])/g, "\\$1");
}

/** Splits a line into 75-octet pieces without breaking a UTF-8 character. */
function fold(line: string): string {
  const encoder = new TextEncoder();
  if (encoder.encode(line).length <= 75) return line;
  const parts: string[] = [];
  let current = "";
  let size = 0;
  for (const char of line) {
    const length = encoder.encode(char).length;
    const limit = parts.length === 0 ? 75 : 74;
    if (size + length > limit) {
      parts.push(current);
      current = "";
      size = 0;
    }
    current += char;
    size += length;
  }
  parts.push(current);
  return parts.join("\r\n ");
}

export function contactToVCard(contact: CrmVCardContact): string {
  const lines = ["BEGIN:VCARD", "VERSION:3.0"];
  lines.push(`N:${escape(contact.last_name ?? "")};${escape(contact.first_name ?? "")};;;`);
  lines.push(`FN:${escape(contact.display_name)}`);
  if (contact.organization) lines.push(`ORG:${escape(contact.organization)}`);
  if (contact.job_title) lines.push(`TITLE:${escape(contact.job_title)}`);
  if (contact.email) lines.push(`EMAIL;TYPE=INTERNET:${escape(contact.email)}`);
  if (contact.phone) lines.push(`TEL;TYPE=WORK,VOICE:${escape(contact.phone)}`);
  if (contact.mobile) lines.push(`TEL;TYPE=CELL:${escape(contact.mobile)}`);
  if (contact.notes) lines.push(`NOTE:${escape(contact.notes)}`);
  lines.push("END:VCARD");
  return lines.map(fold).join("\r\n") + "\r\n";
}

/** A file name for the card: the name in ASCII letters, digits and dashes. */
export function vCardFileName(displayName: string): string {
  const base = displayName
    .replace(/ł/g, "l")
    .replace(/Ł/g, "L")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^A-Za-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return `${base || "kontakt"}.vcf`;
}
