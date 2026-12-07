import { describe, expect, it } from "vitest";
import {
  nextOccurrence,
  occurrenceDays,
  shiftIsoByDays,
  isoDayInTimeZone,
} from "../recurrence-occurrences";

describe("nextOccurrence (same rule as the database)", () => {
  it("steps days and weeks", () => {
    expect(nextOccurrence({ freq: "daily" }, "2026-12-31")).toBe("2027-01-01");
    expect(nextOccurrence({ freq: "daily", interval: 3 }, "2026-12-07")).toBe("2026-12-10");
    expect(nextOccurrence({ freq: "weekly" }, "2026-12-07")).toBe("2026-12-14");
  });

  it("goes to later weekdays of the same week first", () => {
    // 2026-12-07 is a Monday.
    const rule = { freq: "weekly" as const, weekdays: [1, 3, 5] };
    expect(nextOccurrence(rule, "2026-12-07")).toBe("2026-12-09");
    expect(nextOccurrence(rule, "2026-12-09")).toBe("2026-12-11");
    expect(nextOccurrence(rule, "2026-12-11")).toBe("2026-12-14");
    expect(nextOccurrence({ ...rule, interval: 2 }, "2026-12-11")).toBe("2026-12-21");
  });

  it("clamps the day of the month", () => {
    expect(nextOccurrence({ freq: "monthly", monthday: 31 }, "2026-01-31")).toBe("2026-02-28");
    expect(nextOccurrence({ freq: "monthly", monthday: 31 }, "2026-02-28")).toBe("2026-03-31");
    expect(nextOccurrence({ freq: "monthly" }, "2026-01-15")).toBe("2026-02-15");
    expect(nextOccurrence({ freq: "yearly" }, "2028-02-29")).toBe("2029-02-28");
  });
});

describe("occurrenceDays", () => {
  it("lists the occurrences after the current one inside the range", () => {
    expect(
      occurrenceDays({ freq: "weekly" }, "2026-12-07", "2026-12-07", "2026-11-30", "2027-01-10")
    ).toEqual(["2026-12-14", "2026-12-21", "2026-12-28", "2027-01-04"]);
  });

  it("stops at the end day and skips days not after today", () => {
    expect(
      occurrenceDays(
        { freq: "daily", until: "2026-12-12" },
        "2026-12-01",
        "2026-12-09",
        "2026-12-01",
        "2026-12-31"
      )
    ).toEqual(["2026-12-10", "2026-12-11", "2026-12-12"]);
  });

  it("starts from a far anchor without listing days before the range", () => {
    const days = occurrenceDays(
      { freq: "daily" },
      "2024-01-01",
      "2026-12-07",
      "2026-12-28",
      "2026-12-31"
    );
    expect(days).toEqual(["2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31"]);
  });
});

describe("skipped days", () => {
  it("leaves out days the series skips", () => {
    expect(
      occurrenceDays(
        { freq: "weekly", skip: ["2026-12-21"] },
        "2026-12-07",
        "2026-12-07",
        "2026-12-01",
        "2026-12-31"
      )
    ).toEqual(["2026-12-14", "2026-12-28"]);
  });
});

describe("shiftIsoByDays", () => {
  it("keeps the wall-clock time across a DST change", () => {
    // 9:00 in Warsaw on 20 March (UTC+1) → 9:00 on 3 April (UTC+2).
    expect(shiftIsoByDays("2026-03-20T08:00:00.000Z", 14, "Europe/Warsaw")).toBe(
      "2026-04-03T07:00:00.000Z"
    );
    expect(isoDayInTimeZone("2026-12-08T23:30:00.000Z", "Europe/Warsaw")).toBe("2026-12-09");
  });
});
