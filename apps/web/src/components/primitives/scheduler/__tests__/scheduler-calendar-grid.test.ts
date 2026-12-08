import { describe, expect, it } from "vitest";
import { format, getDay } from "date-fns";
import {
  formatDateRangeTitle,
  getMonthGridDays,
  getVisibleRange,
  getWeekdayHeadings,
  offHoursRanges,
  withTimeOfDay,
} from "../scheduler-utils";

const day = (d: Date) => format(d, "yyyy-MM-dd");

describe("month grid", () => {
  it("starts on the Monday on or before the 1st and has six full weeks", () => {
    // December 2026 starts on a Tuesday.
    const days = getMonthGridDays(new Date(2026, 11, 7));
    expect(days).toHaveLength(42);
    expect(day(days[0])).toBe("2026-11-30");
    expect(day(days[41])).toBe("2027-01-10");
    days.forEach((d, i) => expect(getDay(d)).toBe((i + 1) % 7));
  });

  it("puts every day under the heading of its own weekday", () => {
    const headings = getWeekdayHeadings();
    const days = getMonthGridDays(new Date(2026, 11, 1));
    days.forEach((d, i) => expect(getDay(d)).toBe(getDay(headings[i % 7])));
    // Monday 7 December 2026 is in the Monday column.
    const index = days.findIndex((d) => day(d) === "2026-12-07");
    expect(getDay(headings[index % 7])).toBe(1);
  });

  it("starts a month that begins on Monday on the 1st itself", () => {
    // February 2027 begins on a Monday.
    expect(day(getMonthGridDays(new Date(2027, 1, 15))[0])).toBe("2027-02-01");
  });

  it("keeps headings and days aligned without weekends", () => {
    const headings = getWeekdayHeadings(false);
    const days = getMonthGridDays(new Date(2026, 11, 1), false);
    expect(headings).toHaveLength(5);
    expect(days).toHaveLength(30);
    days.forEach((d, i) => expect(getDay(d)).toBe(getDay(headings[i % 5])));
  });
});

describe("visible range", () => {
  it("fetches exactly the days the month grid draws", () => {
    const anchor = new Date(2026, 11, 7);
    const days = getMonthGridDays(anchor);
    const range = getVisibleRange("month", anchor);
    expect(day(range.start)).toBe(day(days[0]));
    expect(day(range.end)).toBe(day(days[days.length - 1]));
  });

  it("covers Monday to Sunday in the week view", () => {
    const range = getVisibleRange("week", new Date(2026, 11, 10));
    expect(day(range.start)).toBe("2026-12-07");
    expect(day(range.end)).toBe("2026-12-13");
  });

  it("covers one day in the day view", () => {
    const range = getVisibleRange("day", new Date(2026, 11, 10, 15));
    expect(day(range.start)).toBe("2026-12-10");
    expect(day(range.end)).toBe("2026-12-10");
  });
});

describe("helpers", () => {
  it("keeps a timed event's time of day when moved to another day", () => {
    const moved = withTimeOfDay(new Date(2026, 11, 9), {
      start: new Date(2026, 11, 7, 14, 30),
      allDay: false,
    });
    expect(format(moved, "yyyy-MM-dd HH:mm")).toBe("2026-12-09 14:30");
  });

  it("moves an all-day event to midnight", () => {
    const moved = withTimeOfDay(new Date(2026, 11, 9, 10), {
      start: new Date(2026, 11, 7, 14, 30),
      allDay: true,
    });
    expect(format(moved, "yyyy-MM-dd HH:mm")).toBe("2026-12-09 00:00");
  });

  it("names the ISO week in the week title", () => {
    expect(formatDateRangeTitle(new Date(2026, 11, 9), "week", "pl", "Local")).toContain(
      "Tydz. 50"
    );
  });
});

describe("offHoursRanges", () => {
  const hours = { days: [1, 2, 3, 4, 5], startMinutes: 8 * 60, endMinutes: 16 * 60 };

  it("shades before the start and after the end of a working day", () => {
    const monday = new Date(2026, 11, 7);
    const ranges = offHoursRanges(monday, hours);
    expect(ranges.map((r) => [r.start.getHours(), r.end.getHours(), r.end.getDate()])).toEqual([
      [0, 8, 7],
      [16, 0, 8],
    ]);
  });

  it("shades the whole of a day off", () => {
    const sunday = new Date(2026, 11, 13);
    const ranges = offHoursRanges(sunday, hours);
    expect(ranges).toHaveLength(1);
    expect(ranges[0].end.getTime() - ranges[0].start.getTime()).toBe(24 * 3600 * 1000);
  });
});
