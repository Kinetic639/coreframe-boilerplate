import { describe, expect, it } from "vitest";
import type { CalendarEvent } from "@/components/primitives/scheduler";
import type { PlanningAbsence } from "@/lib/types/planning-absences";
import {
  buildTeamRows,
  eventHoursOnDay,
  formatHours,
  loadRatio,
  UNASSIGNED_ROW_ID,
} from "../team-workload";

const ME = "me";
const ANNA = "anna";
const members = [
  { user_id: ANNA, name: "Anna Nowak", email: "a@x.pl" },
  { user_id: ME, name: "Zenon Kowalski", email: "z@x.pl" },
];
// Monday 7 – Sunday 13 December 2026
const days = Array.from({ length: 7 }, (_, index) => new Date(2026, 11, 7 + index));

function task(id: string, assignedTo: string | null, start: Date, end: Date, allDay = false) {
  return {
    id,
    title: id,
    start,
    end,
    allDay,
    category: "task",
    sourceType: "planning_task",
    metadata: { assignedTo },
  } as CalendarEvent;
}

describe("eventHoursOnDay", () => {
  it("counts the part of a timed item on the day", () => {
    const event = task("t", ME, new Date(2026, 11, 7, 22), new Date(2026, 11, 8, 2));
    expect(eventHoursOnDay(event, days[0])).toBe(2);
    expect(eventHoursOnDay(event, days[1])).toBe(2);
  });

  it("gives all-day items and deadlines no length", () => {
    expect(eventHoursOnDay(task("a", ME, days[0], days[0], true), days[0])).toBe(0);
    const deadline = { ...task("d", ME, days[0], days[0]), displayMode: "deadline" as const };
    expect(eventHoursOnDay(deadline, days[0])).toBe(0);
  });
});

describe("buildTeamRows", () => {
  const absence: PlanningAbsence = {
    id: "abs",
    userId: ANNA,
    kind: "vacation",
    startDate: "2026-12-09",
    endDate: "2026-12-11",
    status: "approved",
    note: null,
    approvedBy: ME,
    createdBy: ME,
  };

  const rows = buildTeamRows({
    members,
    events: [
      task("mine", ME, new Date(2026, 11, 7, 8), new Date(2026, 11, 7, 11)),
      task("anna", ANNA, new Date(2026, 11, 8, 9), new Date(2026, 11, 8, 10)),
      task("nobody", null, days[2], days[2], true),
      { ...task("meeting", null, days[0], days[0]), sourceType: "native_event" },
    ],
    absences: [absence],
    days,
    holidays: new Set(["2026-12-10"]),
    firstUserId: ME,
  });

  it("puts the viewer first, then people by name, then unassigned items", () => {
    expect(rows.map((row) => row.userId)).toEqual([ME, ANNA, UNASSIGNED_ROW_ID]);
  });

  it("sums hours and capacity without weekends, holidays and approved absences", () => {
    const [me, anna, nobody] = rows;
    expect(me.cells[0].hours).toBe(3);
    expect(me.totalCapacity).toBe(4 * 8); // Mon, Tue, Wed, Fri
    expect(anna.totalHours).toBe(1);
    expect(anna.totalCapacity).toBe(2 * 8); // Mon, Tue
    expect(anna.cells[2].absence?.id).toBe("abs");
    expect(anna.cells[1].absence).toBeNull();
    expect(nobody.cells[2].events.map((event) => event.id)).toEqual(["nobody"]);
    expect(nobody.totalCapacity).toBe(0);
  });

  it("leaves out items without a person (meetings)", () => {
    expect(
      rows.flatMap((row) => row.cells.flatMap((cell) => cell.events.map((e) => e.id)))
    ).not.toContain("meeting");
  });

  it("keeps capacity on days of a request that is not approved", () => {
    // Without a viewer, people go by name: Anna first.
    const [anna] = buildTeamRows({
      members,
      events: [],
      absences: [{ ...absence, status: "requested" }],
      days,
      holidays: new Set(),
    });
    expect(anna.cells[2].absence?.status).toBe("requested");
    expect(anna.cells[2].capacity).toBe(8);
  });
});

describe("buildTeamRows with working hours and attendees", () => {
  it("takes capacity and days off from the working hours", () => {
    const [anna] = buildTeamRows({
      members,
      events: [],
      absences: [],
      days,
      holidays: new Set(),
      dailyCapacity: 6,
      workingDays: [1, 2, 3, 4, 5, 6],
    });
    expect(anna.cells.map((cell) => cell.capacity)).toEqual([6, 6, 6, 6, 6, 6, 0]);
  });

  it("puts an event on each of its attendees", () => {
    const meeting = {
      id: "briefing",
      title: "Odprawa",
      start: new Date(2026, 11, 7, 9),
      end: new Date(2026, 11, 7, 10, 30),
      allDay: false,
      category: "meeting",
      sourceType: "native_event",
      metadata: { attendeeIds: [ME, ANNA] },
    } as CalendarEvent;
    const rows = buildTeamRows({
      members,
      events: [meeting],
      absences: [],
      days,
      holidays: new Set(),
      firstUserId: ME,
    });
    expect(rows.map((row) => [row.userId, row.cells[0].hours])).toEqual([
      [ME, 1.5],
      [ANNA, 1.5],
    ]);
  });
});

describe("loadRatio and formatHours", () => {
  it("reads the share of capacity", () => {
    expect(loadRatio({ hours: 4, capacity: 8 })).toBe(0.5);
    expect(loadRatio({ hours: 0, capacity: 0 })).toBeNull();
    expect(loadRatio({ hours: 1, capacity: 0 })).toBe(Infinity);
    expect(formatHours(5.5, "pl")).toBe("5,5");
    expect(formatHours(4, "pl")).toBe("4");
  });
});
