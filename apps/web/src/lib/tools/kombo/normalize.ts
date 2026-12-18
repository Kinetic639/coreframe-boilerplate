/**
 * Part numbers are compared without spaces and punctuation, in upper case:
 * "XA0 141 575 BJ", "xa0141575bj" and "XA0-141-575-BJ" are the same part.
 * The database uses the same rule (public.group_stock_norm).
 */
export function normalizePartNumber(value: unknown): string {
  if (value === null || value === undefined) return "";
  return String(value)
    .replace(/[^A-Za-z0-9]/g, "")
    .toUpperCase();
}

/**
 * Numbers pasted by a person: one per line, or separated by commas,
 * semicolons or tabs (a column copied from Excel). Duplicates are dropped,
 * the first spelling is kept, order is kept.
 */
export function parsePastedNumbers(text: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of text.split(/[\n\r,;\t]+/)) {
    const value = raw.trim();
    const norm = normalizePartNumber(value);
    if (norm.length < 3 || seen.has(norm)) continue;
    seen.add(norm);
    out.push(value);
  }
  return out;
}
