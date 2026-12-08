import { describe, expect, it } from "vitest";
import {
  DEFAULT_WORKING_HOURS,
  dailyWorkingHours,
  parseWorkingHours,
  workingHoursToMinutes,
} from "../working-hours";
import { workingHoursSchema } from "@/lib/validations/planning-working-hours";

describe("parseWorkingHours", () => {
  it("reads stored hours and sorts the days", () => {
    expect(parseWorkingHours({ days: [5, 1, 1, 3], start: "07:00", end: "15:30" })).toEqual({
      days: [1, 3, 5],
      start: "07:00",
      end: "15:30",
    });
  });

  it("falls back to Monday–Friday 8–16 for missing or broken values", () => {
    expect(parseWorkingHours(null)).toEqual(DEFAULT_WORKING_HOURS);
    expect(parseWorkingHours({ days: [1], start: "16:00", end: "08:00" })).toEqual(
      DEFAULT_WORKING_HOURS
    );
    expect(parseWorkingHours({ days: "1-5", start: "08:00", end: "16:00" })).toEqual(
      DEFAULT_WORKING_HOURS
    );
  });
});

describe("working time in minutes and hours", () => {
  it("converts for the scheduler and the team view", () => {
    const hours = { days: [1, 2], start: "07:30", end: "15:30" };
    expect(workingHoursToMinutes(hours)).toEqual({
      days: [1, 2],
      startMinutes: 450,
      endMinutes: 930,
    });
    expect(dailyWorkingHours(hours)).toBe(8);
  });
});

describe("workingHoursSchema", () => {
  it("accepts valid hours and refuses an end before the start", () => {
    expect(
      workingHoursSchema.safeParse({ days: [1, 1, 2], start: "06:00", end: "14:00" })
    ).toMatchObject({
      success: true,
      data: { days: [1, 2] },
    });
    expect(workingHoursSchema.safeParse({ days: [1], start: "14:00", end: "06:00" }).success).toBe(
      false
    );
    expect(workingHoursSchema.safeParse({ days: [7], start: "06:00", end: "14:00" }).success).toBe(
      false
    );
  });
});
