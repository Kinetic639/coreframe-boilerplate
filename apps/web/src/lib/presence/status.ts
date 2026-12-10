/**
 * Activity status of a person: what others see next to the name.
 *
 * - "available": Ambra is open somewhere and was used in the last 10 minutes
 * - "away": Ambra is open but idle (10 minutes without input), or set by hand
 * - "dnd": "Nie przeszkadzać", set by hand until a given time; no push, sound,
 *   toasts or chat windows popping up (messages and the bell still collect)
 * - "offline": Ambra is not open on any device
 *
 * Online / idle comes from Realtime Presence (one entry per open tab); the
 * hand-set state and the own status text come from `user_status` (database).
 */

export type Availability = "available" | "away" | "dnd" | "offline";
export type ManualAvailability = "auto" | "away" | "dnd";

/** No input for this long: "Zaraz wracam" */
export const IDLE_AFTER_MS = 10 * 60 * 1000;
export const STATUS_TEXT_MAX = 80;

/** A row of `user_statuses()` / `user_status_set()` */
export interface UserStatusRecord {
  user_id: string;
  availability: ManualAvailability;
  availability_until: string | null;
  emoji: string | null;
  text: string | null;
  text_until: string | null;
  updated_at: string;
}

/** One open tab of a person in the presence channel */
export interface PresenceMeta {
  state?: "active" | "idle";
  /** updated_at of the person's status: others refetch statuses when it changes */
  status_at?: string | null;
}

export interface PersonStatus {
  availability: Availability;
  /** End of a hand-set state (dnd, away) */
  until: string | null;
  /** Chosen by the person (not computed from activity) */
  manual: boolean;
  emoji: string | null;
  text: string | null;
  textUntil: string | null;
}

export const OFFLINE_STATUS: PersonStatus = {
  availability: "offline",
  until: null,
  manual: false,
  emoji: null,
  text: null,
  textUntil: null,
};

function future(value: string | null | undefined, now: number): boolean {
  return !!value && new Date(value).getTime() > now;
}

/** The record with expired parts cleared */
export function liveRecord(
  record: UserStatusRecord | null | undefined,
  now: number
): {
  availability: ManualAvailability;
  until: string | null;
  emoji: string | null;
  text: string | null;
  textUntil: string | null;
} {
  if (!record)
    return { availability: "auto", until: null, emoji: null, text: null, textUntil: null };
  const manualLive =
    record.availability !== "auto" &&
    (record.availability_until === null || future(record.availability_until, now));
  const textLive = record.text_until === null || future(record.text_until, now);
  return {
    availability: manualLive ? record.availability : "auto",
    until: manualLive ? record.availability_until : null,
    emoji: textLive ? record.emoji : null,
    text: textLive ? record.text : null,
    textUntil: textLive ? record.text_until : null,
  };
}

/**
 * What others see. "Nie przeszkadzać" stays on while the person is offline
 * (it says why they do not answer); a hand-set "Zaraz wracam" only while online.
 */
export function resolveStatus(
  metas: readonly PresenceMeta[] | undefined,
  record: UserStatusRecord | null | undefined,
  now: number
): PersonStatus {
  const live = liveRecord(record, now);
  const base = { emoji: live.emoji, text: live.text, textUntil: live.textUntil };
  if (live.availability === "dnd") {
    return { availability: "dnd", until: live.until, manual: true, ...base };
  }
  if (!metas || metas.length === 0) {
    return { availability: "offline", until: null, manual: false, ...base };
  }
  if (live.availability === "away") {
    return { availability: "away", until: live.until, manual: true, ...base };
  }
  const active = metas.some((meta) => meta.state !== "idle");
  return { availability: active ? "available" : "away", until: null, manual: false, ...base };
}

/** Most reachable first (lists sort by it) */
export function availabilityRank(availability: Availability): number {
  return { available: 0, away: 1, dnd: 2, offline: 3 }[availability];
}

export type DndPreset = "30m" | "1h" | "2h" | "workday" | "tomorrow";
export const DND_PRESETS: DndPreset[] = ["30m", "1h", "2h", "workday", "tomorrow"];

/** End of the working day and start of the next one (local time) */
const WORKDAY_END_HOUR = 16;
const WORKDAY_START_HOUR = 8;

/** End time of a "Nie przeszkadzać" preset; null when it would already be over */
export function dndPresetUntil(preset: DndPreset, now: Date): Date | null {
  const at = (days: number, hour: number) => {
    const d = new Date(now);
    d.setDate(d.getDate() + days);
    d.setHours(hour, 0, 0, 0);
    return d;
  };
  switch (preset) {
    case "30m":
      return new Date(now.getTime() + 30 * 60_000);
    case "1h":
      return new Date(now.getTime() + 60 * 60_000);
    case "2h":
      return new Date(now.getTime() + 120 * 60_000);
    case "workday": {
      const end = at(0, WORKDAY_END_HOUR);
      return end.getTime() > now.getTime() + 60_000 ? end : null;
    }
    case "tomorrow":
      return at(1, WORKDAY_START_HOUR);
  }
}

export type ClearAfter = "30m" | "1h" | "4h" | "today" | "week" | "never" | "custom";
export const CLEAR_AFTER: ClearAfter[] = ["30m", "1h", "4h", "today", "week", "never"];

/** When an own status set now is cleared; null = never ("custom" is picked by hand) */
export function clearAfterUntil(option: ClearAfter, now: Date, custom?: Date | null): Date | null {
  switch (option) {
    case "30m":
      return new Date(now.getTime() + 30 * 60_000);
    case "1h":
      return new Date(now.getTime() + 60 * 60_000);
    case "4h":
      return new Date(now.getTime() + 4 * 60 * 60_000);
    case "today": {
      const d = new Date(now);
      d.setHours(23, 59, 0, 0);
      return d;
    }
    case "week": {
      // Sunday evening of this week (Monday-first)
      const d = new Date(now);
      const toSunday = (7 - d.getDay()) % 7;
      d.setDate(d.getDate() + toSunday);
      d.setHours(23, 59, 0, 0);
      return d;
    }
    case "never":
      return null;
    case "custom":
      return custom ?? null;
  }
}

/** Ready-made own statuses for work in Ambra */
export interface StatusPreset {
  key: "meeting" | "travel" | "warehouse" | "remote" | "vacation" | "sick";
  emoji: string;
  clearAfter: ClearAfter;
  /** Also switches "Nie przeszkadzać" on for the same time */
  dnd: boolean;
}

export const STATUS_PRESETS: StatusPreset[] = [
  { key: "meeting", emoji: "📅", clearAfter: "1h", dnd: true },
  { key: "travel", emoji: "🚗", clearAfter: "today", dnd: false },
  { key: "warehouse", emoji: "📦", clearAfter: "1h", dnd: false },
  { key: "remote", emoji: "🏠", clearAfter: "today", dnd: false },
  { key: "vacation", emoji: "🌴", clearAfter: "week", dnd: false },
  { key: "sick", emoji: "🤒", clearAfter: "today", dnd: false },
];

/** Values sent to `user_status_set` (the whole status at once) */
export interface StatusInput {
  availability: ManualAvailability;
  availabilityUntil: Date | null;
  emoji: string | null;
  text: string | null;
  textUntil: Date | null;
}

/** The current record as input, to change one part and keep the rest */
export function inputFromRecord(
  record: UserStatusRecord | null | undefined,
  now: number
): StatusInput {
  const live = liveRecord(record, now);
  return {
    availability: live.availability,
    availabilityUntil: live.until ? new Date(live.until) : null,
    emoji: live.emoji,
    text: live.text,
    textUntil: live.textUntil ? new Date(live.textUntil) : null,
  };
}
