/**
 * Builds an iCalendar (RFC 5545) feed from the rows planning_calendar_feed returns.
 * Pure: no I/O, so it is tested on its own.
 */

import { addDaysToDateOnly } from "@/lib/planning/recurrence-occurrences";

export interface CalendarFeedRow {
  kind: "task" | "card" | "absence";
  id: string;
  /** Task title; for an absence, its kind (vacation, sick, …). */
  title: string;
  status: string;
  task_number: string | null;
  all_day: boolean;
  start_at: string | null;
  end_at: string | null;
  start_date: string | null;
  end_date: string | null;
  recurrence: unknown;
  updated_at: string | null;
  time_zone: string | null;
}

export interface CalendarFeedLabels {
  calendarName: string;
  absence: Record<string, string>;
  /** Shown before an absence that is not approved yet. */
  requested: string;
  /** Link to the item in Ambra, by kind and id. */
  itemUrl?: (row: CalendarFeedRow) => string | null;
}

const WEEKDAY_CODES = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"];
const DEFAULT_TIME_ZONE = "Europe/Warsaw";

/** Escapes a TEXT value (backslash, semicolon, comma, new lines). */
export function escapeText(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r?\n/g, "\\n");
}

/** Folds a content line at 75 octets (UTF-8), continuing with a space. */
export function foldLine(line: string): string {
  const encoder = new TextEncoder();
  if (encoder.encode(line).length <= 75) return line;
  const parts: string[] = [];
  let current = "";
  let currentBytes = 0;
  for (const char of line) {
    const bytes = encoder.encode(char).length;
    const limit = parts.length === 0 ? 75 : 74;
    if (currentBytes + bytes > limit) {
      parts.push(current);
      current = "";
      currentBytes = 0;
    }
    current += char;
    currentBytes += bytes;
  }
  parts.push(current);
  return parts.join("\r\n ");
}

function compactDate(date: string): string {
  return date.replace(/-/g, "");
}

/** 2026-12-07T08:30:00.000Z → 20261207T083000Z */
export function utcStamp(iso: string): string {
  return new Date(iso)
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}/, "");
}

/** Wall-clock time in a zone: 20261207T093000 (null for an unknown zone). */
export function zonedStamp(iso: string, timeZone: string): string | null {
  try {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    }).formatToParts(new Date(iso));
    const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "00";
    return `${get("year")}${get("month")}${get("day")}T${get("hour")}${get("minute")}${get("second")}`;
  } catch {
    return null;
  }
}

interface RecurrenceRule {
  freq?: string;
  interval?: number;
  weekdays?: number[];
  monthday?: number;
  until?: string;
  skip?: string[];
}

function asRule(value: unknown): RecurrenceRule | null {
  if (!value || typeof value !== "object") return null;
  const rule = value as RecurrenceRule;
  return ["daily", "weekly", "monthly", "yearly"].includes(rule.freq ?? "") ? rule : null;
}

/**
 * RRULE for an Ambra rule. A month day past 28 keeps Ambra's "last day of a
 * shorter month" (BYMONTHDAY=28..N with BYSETPOS=-1).
 */
export function recurrenceToRrule(value: unknown, allDay: boolean): string | null {
  const rule = asRule(value);
  if (!rule) return null;
  const parts = [`FREQ=${rule.freq!.toUpperCase()}`];
  const interval = Math.max(1, Math.floor(rule.interval ?? 1));
  if (interval > 1) parts.push(`INTERVAL=${interval}`);
  if (rule.freq === "weekly" && rule.weekdays?.length) {
    const days = [...new Set(rule.weekdays)]
      .filter((day) => day >= 1 && day <= 7)
      .sort((a, b) => a - b)
      .map((day) => WEEKDAY_CODES[day - 1]);
    if (days.length) parts.push(`BYDAY=${days.join(",")}`);
  }
  if (rule.freq === "monthly" && rule.monthday) {
    const day = Math.min(31, Math.max(1, Math.floor(rule.monthday)));
    if (day <= 28) parts.push(`BYMONTHDAY=${day}`);
    else {
      const days = Array.from({ length: day - 27 }, (_, index) => 28 + index);
      parts.push(`BYMONTHDAY=${days.join(",")}`, "BYSETPOS=-1");
    }
  }
  if (rule.until && /^\d{4}-\d{2}-\d{2}$/.test(rule.until)) {
    parts.push(`UNTIL=${compactDate(rule.until)}${allDay ? "" : "T235959Z"}`);
  }
  return `RRULE:${parts.join(";")}`;
}

function isOpen(status: string) {
  return status !== "completed" && status !== "cancelled";
}

/** The lines of one VEVENT, or null when the row has no day. */
export function eventLines(
  row: CalendarFeedRow,
  labels: CalendarFeedLabels,
  now: Date
): string[] | null {
  const lines = ["BEGIN:VEVENT", `UID:${row.kind}-${row.id}@ambra-system.com`];
  lines.push(`DTSTAMP:${utcStamp(row.updated_at ?? now.toISOString())}`);

  const timed = !row.all_day && row.start_at;
  const repeating = row.kind !== "absence" && isOpen(row.status) && asRule(row.recurrence) !== null;
  // A repeating timed item keeps its wall-clock time across DST: written in its zone.
  const zone = timed && repeating ? (row.time_zone ?? DEFAULT_TIME_ZONE) : null;
  const zonedStart = zone ? zonedStamp(row.start_at!, zone) : null;
  if (timed) {
    const end = row.end_at && row.end_at > row.start_at! ? row.end_at : row.start_at!;
    const zonedEnd = zone ? zonedStamp(end, zone) : null;
    if (zonedStart && zonedEnd) {
      lines.push(`DTSTART;TZID=${zone}:${zonedStart}`, `DTEND;TZID=${zone}:${zonedEnd}`);
    } else {
      lines.push(`DTSTART:${utcStamp(row.start_at!)}`, `DTEND:${utcStamp(end)}`);
    }
  } else {
    if (!row.start_date) return null;
    const endDate = row.end_date && row.end_date >= row.start_date ? row.end_date : row.start_date;
    // All-day DTEND is the day after the last day.
    lines.push(
      `DTSTART;VALUE=DATE:${compactDate(row.start_date)}`,
      `DTEND;VALUE=DATE:${compactDate(addDaysToDateOnly(endDate, 1))}`
    );
  }

  let summary: string;
  if (row.kind === "absence") {
    const label = labels.absence[row.title] ?? labels.absence.other ?? row.title;
    summary = row.status === "approved" ? label : `${label} (${labels.requested})`;
    lines.push(`STATUS:${row.status === "approved" ? "CONFIRMED" : "TENTATIVE"}`, "TRANSP:OPAQUE");
  } else {
    summary = row.status === "completed" ? `✓ ${row.title}` : row.title;
    lines.push("TRANSP:TRANSPARENT");
    // A finished task is a single past event; an open repeating one carries its rule.
    const rrule = isOpen(row.status) ? recurrenceToRrule(row.recurrence, !timed) : null;
    if (rrule) {
      lines.push(rrule);
      const skip = asRule(row.recurrence)?.skip ?? [];
      for (const day of skip) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) continue;
        if (!timed) lines.push(`EXDATE;VALUE=DATE:${compactDate(day)}`);
        else if (zonedStart)
          lines.push(`EXDATE;TZID=${zone}:${compactDate(day)}${zonedStart.slice(8)}`);
        else lines.push(`EXDATE:${compactDate(day)}${utcStamp(row.start_at!).slice(8)}`);
      }
    }
    const description = row.task_number ? `${row.task_number}` : null;
    if (description) lines.push(`DESCRIPTION:${escapeText(description)}`);
  }
  lines.push(`SUMMARY:${escapeText(summary)}`);
  const url = labels.itemUrl?.(row);
  if (url) lines.push(`URL:${url}`);
  lines.push("END:VEVENT");
  return lines;
}

export function buildIcs(rows: CalendarFeedRow[], labels: CalendarFeedLabels, now = new Date()) {
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Ambra//Planowanie//PL",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${escapeText(labels.calendarName)}`,
    // How often calendar apps should read the feed again.
    "REFRESH-INTERVAL;VALUE=DURATION:PT1H",
    "X-PUBLISHED-TTL:PT1H",
  ];
  for (const row of rows) {
    const event = eventLines(row, labels, now);
    if (event) lines.push(...event);
  }
  lines.push("END:VCALENDAR");
  return lines.map(foldLine).join("\r\n") + "\r\n";
}
