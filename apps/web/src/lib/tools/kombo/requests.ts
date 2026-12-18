import type { GroupStockLot } from "./types";

/** One part to ask a branch for: a lot and how many pieces. */
export interface RequestItem {
  number: string;
  name: string | null;
  qty: number;
  lot: GroupStockLot;
}

/** The items for one branch: one request, one e-mail. */
export interface RequestGroup {
  /** party_id, or the location when the warehouse has no CRM branch */
  key: string;
  partyId: string | null;
  location: string;
  items: RequestItem[];
}

/** Groups items by branch, in the order the branches first appear. */
export function groupRequestItems(items: RequestItem[]): RequestGroup[] {
  const groups = new Map<string, RequestGroup>();
  for (const item of items) {
    const location = item.lot.location ?? item.lot.warehouse;
    const key = item.lot.party_id ?? `loc:${location}`;
    let g = groups.get(key);
    if (!g) {
      g = { key, partyId: item.lot.party_id, location, items: [] };
      groups.set(key, g);
    }
    g.items.push(item);
  }
  return [...groups.values()];
}

/** "115 · blacharnia części" from "Magazyn 115 (blacharnia części) 31 VWO_9030". */
export function shortWarehouse(name: string): string {
  const m = /^Magazyn\s+(\S+)\s+\(([^)]+)\)/i.exec(name);
  return m ? `${m[1]} · ${m[2]}` : name;
}

function plDay(iso: string | null): string {
  if (!iso) return "";
  const [y, m, d] = iso.slice(0, 10).split("-");
  return `${d}.${m}.${y}`;
}

/**
 * The subject and text of the e-mail to one branch, in Polish (the group's
 * language). The person can still edit both before sending.
 */
export function buildRequestMail(
  group: RequestGroup,
  opts: { ourLocation: string | null; orderRef: string | null; signature: string | null }
): { subject: string; body: string } {
  const first = group.items[0];
  const more = group.items.length > 1 ? ` +${group.items.length - 1}` : "";
  const blocks = group.items.some((i) => i.lot.blocks);
  const subject =
    `Prośba o przesunięcie: ${first.number}${more}` +
    (opts.ourLocation ? ` – ${opts.ourLocation}` : "");

  const lines = group.items.map((i) => {
    const where = [
      `mag. ${shortWarehouse(i.lot.warehouse)}`,
      i.lot.doc_number
        ? `partia ${i.lot.doc_number}${i.lot.doc_date ? ` z ${plDay(i.lot.doc_date)}` : ""}`
        : null,
      `zalega ${i.lot.days} dni`,
    ]
      .filter(Boolean)
      .join(", ");
    return `  ${i.number}  ${i.name ?? ""}  ${i.qty} szt.\n    (${where})`.replace(
      / {3,}(\d)/,
      "  $1"
    );
  });

  const intro = blocks
    ? "AutoStacja odrzuca nasze zamówienie, ponieważ u Państwa zalegają poniższe części."
    : "U Państwa leżą poniższe części, które chcemy zamówić.";
  const target = opts.ourLocation ? ` (${opts.ourLocation})` : "";
  const ref = opts.orderRef ? `, do zlecenia ${opts.orderRef}` : "";

  const body = [
    "Dzień dobry,",
    "",
    `${intro} Prosimy o przesunięcie na nasz oddział${target}${ref}:`,
    "",
    ...lines,
    "",
    "Z góry dziękujemy.",
    ...(opts.signature ? [opts.signature] : []),
  ].join("\n");

  return { subject, body };
}

/** A mailto: link; addresses are joined with commas, text is encoded. */
export function mailtoHref(to: string[], subject: string, body: string): string {
  const params = [`subject=${encodeURIComponent(subject)}`, `body=${encodeURIComponent(body)}`];
  return `mailto:${to.map((t) => encodeURIComponent(t).replace(/%40/g, "@")).join(",")}?${params.join("&")}`;
}

/** Addresses typed by a person: split on commas, semicolons and spaces. */
export function parseEmails(text: string): string[] {
  return [
    ...new Set(
      text
        .split(/[\s,;]+/)
        .map((s) => s.trim())
        .filter((s) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s))
    ),
  ];
}

export type RequestStatus =
  | "sent"
  | "confirmed"
  | "in_transit"
  | "received"
  | "rejected"
  | "cancelled";

/** Status as shown: a sent request past its reminder date has had no answer. */
export function requestDisplayStatus(
  r: { status: RequestStatus; remind_on: string | null },
  todayIso: string
): RequestStatus | "overdue" {
  if (r.status === "sent" && r.remind_on && r.remind_on <= todayIso) return "overdue";
  return r.status;
}

export const OPEN_REQUEST_STATUSES: RequestStatus[] = ["sent", "confirmed", "in_transit"];
