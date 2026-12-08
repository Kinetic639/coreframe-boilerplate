import { describe, expect, it } from "vitest";
import {
  DEFAULT_CALENDAR_UI_PREFS,
  eventsQueryInput,
  isPoolQueryKey,
  parseCalendarUiPrefs,
  planningCalendarKeys,
  poolQueryInput,
  rangeForView,
  rangeFromQueryKey,
  resolveInitialCalendarState,
  serializeCalendarUiPrefs,
  splitCalendarData,
  stepCalendarDate,
  todayInTimeZone,
  matchesCalendarFilters,
  NO_CALENDAR_FILTERS,
  activeCalendarFilterCount,
  matchesCalendarSearch,
} from "../calendar-state";
import type { PlanningCalendarData } from "@/lib/types/planning-calendar";

describe("calendar UI prefs", () => {
  it("falls back to defaults for a missing or broken cookie", () => {
    expect(parseCalendarUiPrefs(undefined)).toEqual(DEFAULT_CALENDAR_UI_PREFS);
    expect(parseCalendarUiPrefs("not json")).toEqual(DEFAULT_CALENDAR_UI_PREFS);
  });

  it("round-trips through the cookie", () => {
    const prefs = {
      view: "week" as const,
      timeZone: "America/New_York",
      showWeekends: false,
      showWeekNumbers: false,
      showTaskPool: true,
      mineOnly: true,
      hideCompleted: true,
    };
    expect(parseCalendarUiPrefs(serializeCalendarUiPrefs(prefs))).toEqual({
      ...prefs,
      viewRemembered: true,
    });
  });

  it("drops an unknown view and an invalid zone", () => {
    const raw = encodeURIComponent(JSON.stringify({ v: "timeline", z: "Mars/Base" }));
    expect(parseCalendarUiPrefs(raw)).toMatchObject({
      view: "month",
      timeZone: null,
      viewRemembered: false,
    });
  });
});

describe("initial state", () => {
  it("prefers the address, then the cookie, then today", () => {
    const prefs = { ...DEFAULT_CALENDAR_UI_PREFS, view: "week" as const };
    expect(
      resolveInitialCalendarState({ view: "day", date: "2026-03-02", prefs, today: "2026-12-07" })
    ).toEqual({ view: "day", date: "2026-03-02" });
    expect(
      resolveInitialCalendarState({ view: "bad", date: "03/02/2026", prefs, today: "2026-12-07" })
    ).toEqual({ view: "week", date: "2026-12-07" });
  });

  it("reads today in the given zone", () => {
    const lateEvening = new Date("2026-12-07T23:30:00Z");
    expect(todayInTimeZone("Europe/Warsaw", lateEvening)).toBe("2026-12-08");
    expect(todayInTimeZone("America/New_York", lateEvening)).toBe("2026-12-07");
  });
});

describe("ranges", () => {
  it("asks for the six weeks the month grid draws", () => {
    // December 2026 starts on a Tuesday: the grid starts on Monday 30 November.
    expect(rangeForView("month", "2026-12-07")).toEqual({
      rangeStart: "2026-11-30",
      rangeEnd: "2027-01-10",
    });
  });

  it("asks for Monday to Sunday in the week view", () => {
    expect(rangeForView("week", "2026-12-10")).toEqual({
      rangeStart: "2026-12-07",
      rangeEnd: "2026-12-13",
    });
  });

  it("steps by the view's unit", () => {
    expect(stepCalendarDate("month", "2026-01-31", 1)).toBe("2026-02-28");
    expect(stepCalendarDate("week", "2026-12-07", -1)).toBe("2026-11-30");
    expect(stepCalendarDate("day", "2026-12-31", 1)).toBe("2027-01-01");
    expect(stepCalendarDate("year", "2026-12-07", 1)).toBe("2027-12-07");
  });
});

describe("query keys and inputs", () => {
  it("reads the range back from an events key and tells the pool apart", () => {
    const range = { rangeStart: "2026-11-30", rangeEnd: "2027-01-10" };
    const eventsKey = planningCalendarKeys.range(range, "Europe/Warsaw");
    const poolKey = planningCalendarKeys.poolPage(50, "");
    expect(rangeFromQueryKey(eventsKey)).toEqual(range);
    expect(rangeFromQueryKey(poolKey)).toBeNull();
    expect(isPoolQueryKey(poolKey)).toBe(true);
    expect(isPoolQueryKey(eventsKey)).toBe(false);
  });

  it("asks for the events without the pool, and the pool without events", () => {
    const events = eventsQueryInput({ rangeStart: "2026-12-07", rangeEnd: "2026-12-13" }, "UTC");
    expect(events).toMatchObject({ includeUnscheduled: false, includeScheduled: true });
    const pool = poolQueryInput(100, "faktura");
    expect(pool).toMatchObject({
      includeUnscheduled: true,
      includeScheduled: false,
      unscheduledLimit: 100,
      unscheduledSearch: "faktura",
    });
  });

  it("splits one combined read into the two cache entries", () => {
    const data = {
      sources: [],
      events: [{ id: "e" }],
      unscheduled: [{ id: "u" }],
      hasMoreUnscheduled: true,
    } as unknown as PlanningCalendarData;
    const { events, pool } = splitCalendarData(data);
    expect(events.unscheduled).toEqual([]);
    expect(events.hasMoreUnscheduled).toBe(false);
    expect(pool.events).toEqual([]);
    expect(pool.unscheduled).toHaveLength(1);
    expect(pool.hasMoreUnscheduled).toBe(true);
  });
});

describe("filters", () => {
  const ME = "me";
  const task = (metadata: Record<string, unknown>) => ({ sourceType: "planning_task", metadata });

  it("shows everything without filters", () => {
    expect(matchesCalendarFilters(task({ status: "completed" }), NO_CALENDAR_FILTERS, ME)).toBe(
      true
    );
    expect(activeCalendarFilterCount(NO_CALENDAR_FILTERS)).toBe(0);
  });

  it("keeps only the viewer's tasks, but never hides calendar events", () => {
    const filters = { ...NO_CALENDAR_FILTERS, mineOnly: true };
    expect(matchesCalendarFilters(task({ assignedTo: ME }), filters, ME)).toBe(true);
    expect(matchesCalendarFilters(task({ assignedTo: "other" }), filters, ME)).toBe(false);
    expect(matchesCalendarFilters(task({ assignedTo: null }), filters, ME)).toBe(false);
    expect(matchesCalendarFilters({ sourceType: "native_event" }, filters, ME)).toBe(true);
    expect(
      matchesCalendarFilters({ sourceType: "helpdesk_ticket", metadata: {} }, filters, ME)
    ).toBe(true);
  });

  it("filters by person, priority and completion", () => {
    expect(
      matchesCalendarFilters(
        task({ assignedTo: "anna" }),
        { ...NO_CALENDAR_FILTERS, assignee: "anna" },
        ME
      )
    ).toBe(true);
    const urgent = { ...NO_CALENDAR_FILTERS, priorities: ["urgent"] };
    expect(matchesCalendarFilters(task({ priority: "urgent" }), urgent, ME)).toBe(true);
    expect(matchesCalendarFilters(task({ priority: "low" }), urgent, ME)).toBe(false);
    const hide = { ...NO_CALENDAR_FILTERS, hideCompleted: true };
    expect(matchesCalendarFilters(task({ status: "completed" }), hide, ME)).toBe(false);
    expect(
      matchesCalendarFilters(
        { sourceType: "helpdesk_ticket", metadata: { status: "resolved" } },
        hide,
        ME
      )
    ).toBe(false);
    expect(activeCalendarFilterCount({ ...urgent, hideCompleted: true, mineOnly: true })).toBe(3);
  });
});

describe("matchesCalendarSearch", () => {
  it("matches every word in the title, without case or Polish letters", () => {
    expect(matchesCalendarSearch({ title: "Dostawa łożysk" }, "LOZYSK dostawa")).toBe(true);
    expect(matchesCalendarSearch({ title: "Dostawa łożysk" }, "dostawa śrub")).toBe(false);
  });

  it("matches numbers and the supplier from the metadata", () => {
    const item = { title: "Zamówienie", metadata: { poNumber: "PO-104", supplierName: "Acme" } };
    expect(matchesCalendarSearch(item, "po-104")).toBe(true);
    expect(matchesCalendarSearch(item, "acme")).toBe(true);
    expect(matchesCalendarSearch({ title: "X", metadata: { taskNumber: 42 } }, "42")).toBe(true);
  });

  it("matches everything for an empty query", () => {
    expect(matchesCalendarSearch({ title: "Cokolwiek" }, "   ")).toBe(true);
  });
});
