export type CodeSuggestion = {
  code: string;
  /** "siblings": continues the codes next to it; "prefix": the kind's prefix. */
  from: "siblings" | "prefix";
  /** With "siblings": the code it follows. */
  after?: string;
};

const MAX = 20;

/**
 * The next free code for a new location. When the locations next to it share
 * a pattern, it continues that pattern ("R01-A", "R01-B" → "R01-C";
 * "P1", "P2" → "P3"). Otherwise the parent's code, a dash, the kind's prefix
 * and the next number ("R01" + "P" → "R01-P1"). Null when nothing fits.
 */
export function suggestLocationCode({
  parentCode,
  prefix,
  siblingCodes,
}: {
  parentCode: string | null;
  prefix: string | null;
  siblingCodes: (string | null)[];
}): CodeSuggestion | null {
  const codes = siblingCodes.map((c) => (c ?? "").trim().toUpperCase()).filter(Boolean);
  const taken = new Set(codes);
  const cleanPrefix = (prefix ?? "").trim().toUpperCase();

  // With a prefix, siblings with that prefix decide the next number first.
  if (cleanPrefix) {
    const base = parentCode?.trim()
      ? `${parentCode.trim().toUpperCase()}-${cleanPrefix}`
      : cleanPrefix;
    const own = numbered(codes).filter((n) => n.stem === base);
    if (own.length) return fit(nextNumber(base, own, taken), "siblings", own);
  }

  // The pattern the siblings already follow: a number or a single letter at the end.
  const byStem = new Map<string, Part[]>();
  for (const part of [...numbered(codes), ...lettered(codes)]) {
    const list = byStem.get(part.stem + part.kind) ?? [];
    list.push(part);
    byStem.set(part.stem + part.kind, list);
  }
  const best = [...byStem.values()].sort((a, b) => b.length - a.length)[0];
  if (best && best.length >= 2) {
    const stem = best[0].stem;
    const code =
      best[0].kind === "n" ? nextNumber(stem, best, taken) : nextLetter(stem, best, taken);
    if (code) return fit(code, "siblings", best);
  }

  if (!cleanPrefix) return null;
  const base = parentCode?.trim()
    ? `${parentCode.trim().toUpperCase()}-${cleanPrefix}`
    : cleanPrefix;
  return fit(nextNumber(base, [], taken), "prefix", []);
}

type Part = { stem: string; kind: "n" | "l"; value: number; width: number; code: string };

function numbered(codes: string[]): Part[] {
  const out: Part[] = [];
  for (const code of codes) {
    const match = /^(.*?)(\d+)$/.exec(code);
    if (match) {
      out.push({
        stem: match[1],
        kind: "n",
        value: Number(match[2]),
        width: match[2].length,
        code,
      });
    }
  }
  return out;
}

function lettered(codes: string[]): Part[] {
  const out: Part[] = [];
  for (const code of codes) {
    const match = /^(.*[-_/\d])([A-Z])$/.exec(code);
    if (match) {
      out.push({ stem: match[1], kind: "l", value: match[2].charCodeAt(0), width: 1, code });
    }
  }
  return out;
}

function nextNumber(stem: string, parts: Part[], taken: Set<string>) {
  let value = parts.reduce((max, p) => Math.max(max, p.value), 0) + 1;
  const width = parts.reduce((max, p) => Math.max(max, p.width), 1);
  let code = `${stem}${String(value).padStart(width, "0")}`;
  while (taken.has(code)) code = `${stem}${String(++value).padStart(width, "0")}`;
  return code;
}

function nextLetter(stem: string, parts: Part[], taken: Set<string>) {
  let value = parts.reduce((max, p) => Math.max(max, p.value), 64) + 1;
  while (value <= 90 && taken.has(`${stem}${String.fromCharCode(value)}`)) value += 1;
  return value <= 90 ? `${stem}${String.fromCharCode(value)}` : null;
}

function fit(
  code: string | null,
  from: CodeSuggestion["from"],
  parts: Part[]
): CodeSuggestion | null {
  if (!code || code.length > MAX) return null;
  const last = [...parts].sort((a, b) => a.value - b.value).at(-1);
  return from === "siblings" ? { code, from, after: last?.code } : { code, from };
}
