import { describe, expect, it } from "vitest";
import { easterSunday, polishPublicHolidays, publicHolidaysBetween } from "../public-holidays";

describe("easterSunday", () => {
  it.each([
    [2024, 3, 31],
    [2025, 4, 20],
    [2026, 4, 5],
    [2027, 3, 28],
    [2038, 4, 25],
  ])("finds Easter %i", (year, month, day) => {
    expect(easterSunday(year)).toEqual({ month, day });
  });
});

describe("polishPublicHolidays", () => {
  it("lists the 14 days off in 2026, in order, with movable feasts", () => {
    const holidays = polishPublicHolidays(2026);
    expect(holidays).toHaveLength(14);
    expect(holidays.map((holiday) => holiday.date)).toEqual(
      [...holidays.map((holiday) => holiday.date)].sort()
    );
    const byKey = Object.fromEntries(holidays.map((holiday) => [holiday.key, holiday.date]));
    expect(byKey.easterMonday).toBe("2026-04-06");
    expect(byKey.pentecost).toBe("2026-05-24");
    expect(byKey.corpusChristi).toBe("2026-06-04");
    expect(byKey.christmasEve).toBe("2026-12-24");
  });

  it("leaves Christmas Eve out before 2025", () => {
    expect(polishPublicHolidays(2024).some((holiday) => holiday.key === "christmasEve")).toBe(
      false
    );
  });
});

describe("publicHolidaysBetween", () => {
  it("includes both ends and crosses the new year", () => {
    expect(publicHolidaysBetween("2026-12-26", "2027-01-06").map((h) => h.key)).toEqual([
      "boxingDay",
      "newYear",
      "epiphany",
    ]);
  });

  it("returns nothing for a reversed range", () => {
    expect(publicHolidaysBetween("2026-12-31", "2026-01-01")).toEqual([]);
  });
});
