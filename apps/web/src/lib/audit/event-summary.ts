/**
 * Turns a projected event into the sentence shown in activity feeds.
 *
 * Primary path: the event's translation key (`events.*.<perspective>`) with
 * its `summaryParams`, so text follows the viewer's language. The message is
 * used only when every `{argument}` it names has a value; otherwise, and for
 * events without a translation, the legacy English `summary` is shown with any
 * leftover `{{placeholder}}` removed. The raw template never reaches the UI.
 *
 * Shared by client feeds and server widgets — no server-only imports.
 */

import type { ProjectedEvent } from "@/server/audit/types";

type SummaryParamValue = string | number | boolean | null;

/** The subset of a next-intl translator this helper needs (root namespace). */
export interface EventSummaryTranslator {
  (key: string, values?: Record<string, string | number | boolean>): string;
  has(key: string): boolean;
  raw(key: string): unknown;
}

type SummarySource = Pick<
  ProjectedEvent,
  "summary" | "summaryKey" | "summaryPerspective" | "summaryParams"
>;

const ARGUMENT = /\{\s*([a-zA-Z0-9_]+)\s*\}/g;

export function resolveEventSummary(t: EventSummaryTranslator, event: SummarySource): string {
  const key = event.summaryKey ? `${event.summaryKey}.${event.summaryPerspective}` : "";
  if (key && t.has(key)) {
    const raw = t.raw(key);
    const params = event.summaryParams ?? {};
    if (typeof raw === "string" && hasAllArguments(raw, params)) {
      return tidy(t(key, definedParams(params)));
    }
  }
  return tidy((event.summary ?? "").replace(/\{\{[^}]*\}\}/g, ""));
}

function hasAllArguments(message: string, params: Record<string, SummaryParamValue>): boolean {
  for (const match of message.matchAll(ARGUMENT)) {
    const value = params[match[1]];
    if (value === undefined || value === null) return false;
  }
  return true;
}

function definedParams(
  params: Record<string, SummaryParamValue>
): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {};
  for (const [name, value] of Object.entries(params)) {
    if (value !== null && value !== undefined) out[name] = value;
  }
  return out;
}

/** Collapses the gaps an empty argument leaves ("produkt  " → "produkt"). */
function tidy(text: string): string {
  return text
    .replace(/\s{2,}/g, " ")
    .replace(/\(\s*\)/g, "")
    .replace(/[\s:]+$/, "")
    .trim();
}
