import { describe, expect, it } from "vitest";
import { acceptedDays, addDays, dailyDayAt, periodRange } from "../daily";

describe("daily chain days", () => {
  it("uses the day in Poland", () => {
    // 23:30 UTC in winter is already the next day in Warsaw (UTC+1)
    expect(dailyDayAt(new Date("2027-01-10T23:30:00Z"))).toBe("2027-01-11");
    // Summer time (UTC+2)
    expect(dailyDayAt(new Date("2027-07-10T21:59:00Z"))).toBe("2027-07-10");
    expect(dailyDayAt(new Date("2027-07-10T22:01:00Z"))).toBe("2027-07-11");
  });

  it("accepts yesterday's puzzle only just after midnight", () => {
    expect(acceptedDays(new Date("2027-01-10T23:05:00Z"))).toEqual(["2027-01-11", "2027-01-10"]);
    expect(acceptedDays(new Date("2027-01-10T23:30:00Z"))).toEqual(["2027-01-11"]);
  });

  it("adds days across months and years", () => {
    expect(addDays("2027-12-31", 1)).toBe("2028-01-01");
    expect(addDays("2028-03-01", -1)).toBe("2028-02-29");
  });

  it("gives Monday to Sunday weeks", () => {
    // 2027-01-13 is a Wednesday
    expect(periodRange("week", "2027-01-13")).toEqual({ from: "2027-01-11", to: "2027-01-17" });
    expect(periodRange("week", "2027-01-17")).toEqual({ from: "2027-01-11", to: "2027-01-17" });
    expect(periodRange("week", "2027-01-11")).toEqual({ from: "2027-01-11", to: "2027-01-17" });
    expect(periodRange("day", "2027-01-13")).toEqual({ from: "2027-01-13", to: "2027-01-13" });
    expect(periodRange("all", "2027-01-13").to).toBe("2027-01-13");
  });
});
