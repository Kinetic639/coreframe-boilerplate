/**
 * @vitest-environment node
 */

import { describe, expect, it, vi } from "vitest";
import { mapResource, scheduleBounds } from "../planning-resources.service";

vi.mock("server-only", () => ({}));

describe("scheduleBounds", () => {
  it("keeps the moments of a timed schedule", () => {
    expect(
      scheduleBounds({
        allDay: false,
        startAt: "2026-12-10T08:00:00.000Z",
        endAt: "2026-12-10T09:00:00.000Z",
        timezone: "Europe/Warsaw",
      })
    ).toEqual({ start: "2026-12-10T08:00:00.000Z", end: "2026-12-10T09:00:00.000Z" });
  });

  it("takes whole days of an all-day schedule in its own zone", () => {
    expect(
      scheduleBounds({
        allDay: true,
        startDate: "2026-12-10",
        endDate: "2026-12-11",
        timezone: "Europe/Warsaw",
      })
    ).toEqual({ start: "2026-12-09T23:00:00.000Z", end: "2026-12-11T23:00:00.000Z" });
  });
});

describe("mapResource", () => {
  it("reads a row and falls back to 'other' for an unknown kind", () => {
    expect(
      mapResource({
        id: "r1",
        name: "Rampa 1",
        kind: "dock",
        color: null,
        description: "",
        is_active: true,
      })
    ).toEqual({
      id: "r1",
      name: "Rampa 1",
      kind: "dock",
      color: null,
      description: null,
      isActive: true,
    });
    expect(mapResource({ id: "r2", name: "X", kind: "ufo", is_active: false })).toMatchObject({
      kind: "other",
      isActive: false,
    });
  });
});
