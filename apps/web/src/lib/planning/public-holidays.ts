/**
 * Public holidays (days off work) in Poland, computed locally: no network, no table.
 *
 * Dates are date-only strings (yyyy-MM-dd) so they mean the same day in every time zone.
 * Christmas Eve is a day off from 2025 (Act of 6 Dec 2024).
 */

export type PublicHolidayKey =
  | "newYear"
  | "epiphany"
  | "easter"
  | "easterMonday"
  | "labourDay"
  | "constitutionDay"
  | "pentecost"
  | "corpusChristi"
  | "assumption"
  | "allSaints"
  | "independenceDay"
  | "christmasEve"
  | "christmas"
  | "boxingDay";

export interface PublicHoliday {
  /** yyyy-MM-dd */
  date: string;
  key: PublicHolidayKey;
}

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

function dateOnly(year: number, month: number, day: number): string {
  return `${year}-${pad(month)}-${pad(day)}`;
}

/** Easter Sunday (Gregorian calendar), anonymous algorithm. Month is 1-based. */
export function easterSunday(year: number): { month: number; day: number } {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return { month, day };
}

function easterOffset(year: number, days: number): string {
  const { month, day } = easterSunday(year);
  const date = new Date(Date.UTC(year, month - 1, day + days));
  return dateOnly(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
}

const holidayCache = new Map<number, PublicHoliday[]>();

/** All Polish public holidays in a year, in date order. */
export function polishPublicHolidays(year: number): PublicHoliday[] {
  const cached = holidayCache.get(year);
  if (cached) return cached;

  const holidays = (
    [
      { date: dateOnly(year, 1, 1), key: "newYear" },
      { date: dateOnly(year, 1, 6), key: "epiphany" },
      { date: easterOffset(year, 0), key: "easter" },
      { date: easterOffset(year, 1), key: "easterMonday" },
      { date: dateOnly(year, 5, 1), key: "labourDay" },
      { date: dateOnly(year, 5, 3), key: "constitutionDay" },
      { date: easterOffset(year, 49), key: "pentecost" },
      { date: easterOffset(year, 60), key: "corpusChristi" },
      { date: dateOnly(year, 8, 15), key: "assumption" },
      { date: dateOnly(year, 11, 1), key: "allSaints" },
      { date: dateOnly(year, 11, 11), key: "independenceDay" },
      ...(year >= 2025 ? [{ date: dateOnly(year, 12, 24), key: "christmasEve" } as const] : []),
      { date: dateOnly(year, 12, 25), key: "christmas" },
      { date: dateOnly(year, 12, 26), key: "boxingDay" },
    ] satisfies PublicHoliday[] as PublicHoliday[]
  ).sort((left, right) => left.date.localeCompare(right.date));

  holidayCache.set(year, holidays);
  return holidays;
}

/** Holidays from `start` to `end`, both yyyy-MM-dd and both included. */
export function publicHolidaysBetween(start: string, end: string): PublicHoliday[] {
  if (end < start) return [];
  const firstYear = Number(start.slice(0, 4));
  const lastYear = Number(end.slice(0, 4));
  const result: PublicHoliday[] = [];
  for (let year = firstYear; year <= lastYear; year += 1) {
    for (const holiday of polishPublicHolidays(year)) {
      if (holiday.date >= start && holiday.date <= end) result.push(holiday);
    }
  }
  return result;
}
