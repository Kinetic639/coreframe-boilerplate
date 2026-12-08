import { describe, expect, it } from "vitest";
import { formatConflictTime } from "../resource-conflicts";

function local(y: number, m: number, d: number, h = 0, min = 0) {
  return new Date(y, m - 1, d, h, min).toISOString();
}

describe("formatConflictTime", () => {
  const base = { eventId: "e", title: null };

  it("shows the hours of a timed booking on one day", () => {
    expect(
      formatConflictTime({
        ...base,
        allDay: false,
        startsAt: local(2026, 12, 10, 8),
        endsAt: local(2026, 12, 10, 10, 30),
      })
    ).toBe("10 Dec 08:00–10:30");
  });

  it("shows one day for a one-day all-day booking (its end is the next midnight)", () => {
    expect(
      formatConflictTime({
        ...base,
        allDay: true,
        startsAt: local(2026, 12, 10),
        endsAt: local(2026, 12, 11),
      })
    ).toBe("10 Dec");
  });

  it("shows the first and the last day of a longer all-day booking", () => {
    expect(
      formatConflictTime({
        ...base,
        allDay: true,
        startsAt: local(2026, 12, 10),
        endsAt: local(2026, 12, 13),
      })
    ).toBe("10 Dec–12 Dec");
  });
});
