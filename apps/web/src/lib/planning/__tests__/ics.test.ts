import { describe, expect, it } from "vitest";
import {
  buildIcs,
  escapeText,
  foldLine,
  recurrenceToRrule,
  zonedStamp,
  type CalendarFeedRow,
} from "../ics";
import { calendarFeedPath, calendarFeedUrls, parseCalendarFeedToken } from "../calendar-feed-url";

const labels = {
  calendarName: "Ambra – moje zadania",
  absence: { vacation: "Urlop", sick: "L4", business_trip: "Delegacja", other: "Nieobecność" },
  requested: "wniosek",
  itemUrl: (row: CalendarFeedRow) =>
    row.kind === "absence" ? null : `https://app.example/t/${row.id}`,
};

function row(overrides: Partial<CalendarFeedRow>): CalendarFeedRow {
  return {
    kind: "task",
    id: "t1",
    title: "Raport",
    status: "open",
    task_number: "ZAD-12",
    all_day: true,
    start_at: null,
    end_at: null,
    start_date: "2026-12-07",
    end_date: "2026-12-07",
    recurrence: null,
    updated_at: "2026-12-01T10:00:00Z",
    time_zone: null,
    ...overrides,
  };
}

function unfold(ics: string) {
  return ics.replace(/\r\n /g, "");
}

describe("text helpers", () => {
  it("escapes and folds per RFC 5545", () => {
    expect(escapeText("a,b;c\\d\ne")).toBe("a\\,b\\;c\\\\d\\ne");
    const long = `SUMMARY:${"ż".repeat(60)}`;
    const folded = foldLine(long);
    for (const line of folded.split("\r\n")) {
      expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
    }
    expect(folded.replace(/\r\n /g, "")).toBe(long);
  });

  it("writes wall-clock time in a zone", () => {
    expect(zonedStamp("2026-07-01T06:30:00Z", "Europe/Warsaw")).toBe("20260701T083000");
    expect(zonedStamp("2026-12-01T06:30:00Z", "Europe/Warsaw")).toBe("20261201T073000");
    expect(zonedStamp("2026-12-01T06:30:00Z", "Not/AZone")).toBeNull();
  });
});

describe("recurrenceToRrule", () => {
  it("maps Ambra rules", () => {
    expect(recurrenceToRrule({ freq: "daily" }, true)).toBe("RRULE:FREQ=DAILY");
    expect(recurrenceToRrule({ freq: "weekly", interval: 2, weekdays: [5, 1, 1] }, true)).toBe(
      "RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,FR"
    );
    expect(recurrenceToRrule({ freq: "monthly", monthday: 15, until: "2027-06-30" }, true)).toBe(
      "RRULE:FREQ=MONTHLY;BYMONTHDAY=15;UNTIL=20270630"
    );
    expect(recurrenceToRrule({ freq: "yearly", until: "2030-01-01" }, false)).toBe(
      "RRULE:FREQ=YEARLY;UNTIL=20300101T235959Z"
    );
  });

  it("keeps the last day of shorter months for days past 28", () => {
    expect(recurrenceToRrule({ freq: "monthly", monthday: 31 }, true)).toBe(
      "RRULE:FREQ=MONTHLY;BYMONTHDAY=28,29,30,31;BYSETPOS=-1"
    );
  });

  it("ignores unknown rules", () => {
    expect(recurrenceToRrule(null, true)).toBeNull();
    expect(recurrenceToRrule({ freq: "hourly" }, true)).toBeNull();
  });
});

describe("buildIcs", () => {
  const now = new Date("2026-12-07T12:00:00Z");

  it("writes a calendar with all-day, timed and absence events", () => {
    const ics = unfold(
      buildIcs(
        [
          row({}),
          row({
            id: "t2",
            all_day: false,
            start_at: "2026-12-08T08:00:00Z",
            end_at: "2026-12-08T09:30:00Z",
            status: "completed",
          }),
          row({
            kind: "absence",
            id: "a1",
            title: "vacation",
            status: "requested",
            task_number: null,
            start_date: "2026-12-21",
            end_date: "2026-12-23",
          }),
        ],
        labels,
        now
      )
    );
    expect(ics.startsWith("BEGIN:VCALENDAR\r\nVERSION:2.0")).toBe(true);
    expect(ics.endsWith("END:VCALENDAR\r\n")).toBe(true);
    expect(ics).toContain("X-WR-CALNAME:Ambra – moje zadania");
    expect(ics).toContain("UID:task-t1@ambra-system.com");
    expect(ics).toContain("DTSTART;VALUE=DATE:20261207\r\nDTEND;VALUE=DATE:20261208");
    expect(ics).toContain("DTSTART:20261208T080000Z\r\nDTEND:20261208T093000Z");
    expect(ics).toContain("SUMMARY:✓ Raport");
    expect(ics).toContain("DTSTART;VALUE=DATE:20261221\r\nDTEND;VALUE=DATE:20261224");
    expect(ics).toContain("SUMMARY:Urlop (wniosek)");
    expect(ics).toContain("STATUS:TENTATIVE");
    expect(ics).toContain("URL:https://app.example/t/t1");
    expect(ics).not.toContain("URL:https://app.example/t/a1");
    expect(ics.split("BEGIN:VEVENT")).toHaveLength(4);
  });

  it("gives an open series its rule and the days it skips", () => {
    const ics = unfold(
      buildIcs(
        [
          row({ recurrence: { freq: "weekly", weekdays: [1], skip: ["2026-12-14"] } }),
          row({
            id: "t3",
            all_day: false,
            start_at: "2026-12-07T07:00:00Z",
            end_at: "2026-12-07T08:00:00Z",
            time_zone: "Europe/Warsaw",
            recurrence: { freq: "daily", skip: ["2026-12-09"] },
          }),
          row({ id: "t4", status: "completed", recurrence: { freq: "daily" } }),
        ],
        labels,
        now
      )
    );
    expect(ics).toContain("RRULE:FREQ=WEEKLY;BYDAY=MO\r\nEXDATE;VALUE=DATE:20261214");
    expect(ics).toContain("DTSTART;TZID=Europe/Warsaw:20261207T080000");
    expect(ics).toContain("EXDATE;TZID=Europe/Warsaw:20261209T080000");
    // A finished copy is a single past event.
    const finished = ics.slice(ics.indexOf("UID:task-t4"));
    expect(finished.slice(0, finished.indexOf("END:VEVENT"))).not.toContain("RRULE");
  });

  it("skips rows without a day", () => {
    const ics = buildIcs([row({ start_date: null })], labels, now);
    expect(ics).not.toContain("BEGIN:VEVENT");
  });
});

describe("feed address", () => {
  const token = "a".repeat(64);

  it("builds and reads the path", () => {
    expect(calendarFeedPath(token)).toBe(`/api/planning/calendar-feed/${token}.ics`);
    expect(parseCalendarFeedToken(`${token}.ics`)).toBe(token);
    expect(parseCalendarFeedToken(token)).toBe(token);
    expect(parseCalendarFeedToken("abc.ics")).toBeNull();
    expect(parseCalendarFeedToken(`${"A".repeat(64)}.ics`)).toBeNull();
  });

  it("gives https and webcal addresses", () => {
    expect(calendarFeedUrls("https://app.ambra-system.com", "/x.ics")).toEqual({
      https: "https://app.ambra-system.com/x.ics",
      webcal: "webcal://app.ambra-system.com/x.ics",
    });
  });
});
