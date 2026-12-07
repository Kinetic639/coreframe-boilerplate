import { describe, expect, it } from "vitest";
import { quickTaskDueFields } from "../calendar-quick-task-dialog";

describe("quickTaskDueFields", () => {
  it("sends the day as seen here and the exact moment for a timed task", () => {
    const fields = quickTaskDueFields("2026-12-09", "00:30");
    expect(fields.due_date).toBe("2026-12-09");
    expect(fields.due_has_time).toBe(true);
    const moment = new Date(fields.due_at as string);
    expect([moment.getFullYear(), moment.getMonth(), moment.getDate()]).toEqual([2026, 11, 9]);
    expect([moment.getHours(), moment.getMinutes()]).toEqual([0, 30]);
  });

  it("stores a plain deadline at noon of its day", () => {
    const fields = quickTaskDueFields("2026-12-09", null);
    expect(fields.due_date).toBe("2026-12-09");
    expect(fields.due_has_time).toBe(false);
    expect(new Date(fields.due_at as string).getHours()).toBe(12);
  });
});
