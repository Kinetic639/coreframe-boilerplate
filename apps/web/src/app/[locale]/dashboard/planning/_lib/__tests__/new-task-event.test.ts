import { describe, expect, it } from "vitest";
import { newTaskCalendarEvent } from "../new-task-event";
import {
  calendarDataQueries,
  isCalendarDataQueryKey,
  planningCalendarKeys,
} from "../calendar-state";

const source = { color: "#06b6d4", category: "task" as const };

describe("newTaskCalendarEvent", () => {
  it("draws a deadline with a time at that time, for 30 minutes", () => {
    const event = newTaskCalendarEvent(
      {
        id: "t1",
        title: "Dostawa",
        due_at: "2026-12-09T13:30:00.000Z",
        due_date: "2026-12-09",
        due_has_time: true,
        task_number: "ZAD-7",
      },
      source,
      false
    );
    expect(event).toMatchObject({
      id: "planning_task:t1",
      sourceType: "planning_task",
      startAt: "2026-12-09T13:30:00.000Z",
      endAt: "2026-12-09T14:00:00.000Z",
      allDay: false,
      displayMode: "deadline",
      metadata: { taskNumber: "ZAD-7", status: "open", optimistic: false },
    });
  });

  it("draws a day-only deadline all day on the chosen day", () => {
    const event = newTaskCalendarEvent(
      { id: "t2", title: "X", due_at: "2026-12-09T11:00:00.000Z", due_date: "2026-12-09" },
      source,
      true
    );
    expect(event).toMatchObject({ dueDate: "2026-12-09", allDay: true });
    expect(event?.metadata.optimistic).toBe(true);
  });

  it("returns nothing for a task without a deadline", () => {
    expect(newTaskCalendarEvent({ id: "t3", title: "X", due_at: null }, source, false)).toBeNull();
  });
});

describe("calendar cache filter", () => {
  it("covers events and the pool, not resources or absences", () => {
    const range = { rangeStart: "2026-12-01", rangeEnd: "2026-12-31" };
    expect(isCalendarDataQueryKey(planningCalendarKeys.range(range, "Europe/Warsaw"))).toBe(true);
    expect(isCalendarDataQueryKey(planningCalendarKeys.poolPage(50, ""))).toBe(true);
    expect(isCalendarDataQueryKey(planningCalendarKeys.resources())).toBe(false);
    expect(isCalendarDataQueryKey(planningCalendarKeys.absences(range))).toBe(false);
    expect(calendarDataQueries.predicate({ queryKey: planningCalendarKeys.resources() })).toBe(
      false
    );
  });
});
