import type { CountLineStatus, EnrichedCountLine } from "./count-session-types";

/**
 * Count saves kept on the device until the server has them.
 *
 * Every save on the count screen is written here first and sent from here, so
 * a count is never lost to a dropped connection, a closed tab or a reload.
 * Saves of the same line are merged into one (the last value of each field
 * wins): the server only needs the line's final state, and the move from its
 * stored status to that state is checked there.
 */

export interface CountLinePatch {
  counted_quantity?: number | null;
  status?: CountLineStatus;
  reason_code?: string | null;
  note?: string | null;
}

export interface QueuedCountLinePatch {
  lineId: string;
  patch: CountLinePatch;
  /** Changes on every merge, so a send that started before it is not taken
   * as having delivered the newer values. */
  version: number;
  queuedAt: string;
}

const STORAGE_PREFIX = "ambra:count-queue:";

function storageKey(sessionId: string) {
  return `${STORAGE_PREFIX}${sessionId}`;
}

function storage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

function isEntry(value: unknown): value is QueuedCountLinePatch {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.lineId === "string" &&
    typeof v.version === "number" &&
    !!v.patch &&
    typeof v.patch === "object"
  );
}

export function readCountQueue(sessionId: string): QueuedCountLinePatch[] {
  const raw = storage()?.getItem(storageKey(sessionId));
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter(isEntry) : [];
  } catch {
    return [];
  }
}

export function writeCountQueue(sessionId: string, entries: QueuedCountLinePatch[]): void {
  const store = storage();
  if (!store) return;
  try {
    if (entries.length === 0) store.removeItem(storageKey(sessionId));
    else store.setItem(storageKey(sessionId), JSON.stringify(entries));
  } catch {
    // Storage full or blocked: the save still goes out from memory.
  }
}

/** Adds a save, merged into the line's waiting save if there is one. */
export function enqueueCountPatch(
  entries: QueuedCountLinePatch[],
  lineId: string,
  patch: CountLinePatch,
  now: Date = new Date()
): QueuedCountLinePatch[] {
  const existing = entries.find((e) => e.lineId === lineId);
  if (!existing) {
    return [...entries, { lineId, patch: { ...patch }, version: 1, queuedAt: now.toISOString() }];
  }
  return entries.map((e) =>
    e.lineId === lineId ? { ...e, patch: { ...e.patch, ...patch }, version: e.version + 1 } : e
  );
}

/** Drops a line's save once the server has it, unless it changed meanwhile. */
export function removeSentCountPatch(
  entries: QueuedCountLinePatch[],
  lineId: string,
  version: number
): QueuedCountLinePatch[] {
  return entries.filter((e) => !(e.lineId === lineId && e.version === version));
}

/** Lines as the counter sees them: the server's, with the waiting saves on top. */
export function applyQueuedCountPatches(
  lines: EnrichedCountLine[],
  entries: QueuedCountLinePatch[]
): EnrichedCountLine[] {
  if (entries.length === 0) return lines;
  const byLine = new Map(entries.map((e) => [e.lineId, e.patch]));
  return lines.map((line) => {
    const patch = byLine.get(line.id);
    if (!patch) return line;
    const next = { ...line, ...patch } as EnrichedCountLine;
    // variance_quantity is computed by the database; mirror it until the
    // server's line comes back.
    if (next.counted_quantity != null) {
      next.variance_quantity = next.counted_quantity - line.expected_quantity;
    }
    return next;
  });
}
