import { describe, it, expect, beforeEach } from "vitest";
import {
  applyQueuedCountPatches,
  enqueueCountPatch,
  readCountQueue,
  removeSentCountPatch,
  writeCountQueue,
} from "../count-offline-queue";
import type { EnrichedCountLine } from "../count-session-types";

const NOW = new Date("2026-12-14T07:00:00.000Z");

function line(overrides: Partial<EnrichedCountLine> = {}): EnrichedCountLine {
  return {
    id: "line-1",
    expected_quantity: 10,
    counted_quantity: null,
    variance_quantity: null,
    status: "pending",
    reason_code: null,
    note: null,
    ...overrides,
  } as EnrichedCountLine;
}

beforeEach(() => window.localStorage.clear());

describe("count offline queue", () => {
  it("merges saves of the same line, the last value of each field winning", () => {
    let q = enqueueCountPatch([], "line-1", { counted_quantity: 5, status: "counted" }, NOW);
    q = enqueueCountPatch(q, "line-2", { status: "skipped" }, NOW);
    q = enqueueCountPatch(q, "line-1", { counted_quantity: 7, note: "box torn" }, NOW);

    expect(q).toHaveLength(2);
    expect(q[0]).toEqual({
      lineId: "line-1",
      patch: { counted_quantity: 7, status: "counted", note: "box torn" },
      version: 2,
      queuedAt: NOW.toISOString(),
    });
  });

  it("keeps a save that changed while an older version of it was being sent", () => {
    let q = enqueueCountPatch([], "line-1", { counted_quantity: 5 }, NOW);
    const sentVersion = q[0].version;
    q = enqueueCountPatch(q, "line-1", { counted_quantity: 6 }, NOW);

    expect(removeSentCountPatch(q, "line-1", sentVersion)).toHaveLength(1);
    expect(removeSentCountPatch(q, "line-1", q[0].version)).toHaveLength(0);
  });

  it("stores the queue per session and ignores broken data", () => {
    const q = enqueueCountPatch([], "line-1", { counted_quantity: 5 }, NOW);
    writeCountQueue("s1", q);
    expect(readCountQueue("s1")).toEqual(q);
    expect(readCountQueue("s2")).toEqual([]);

    writeCountQueue("s1", []);
    expect(window.localStorage.getItem("ambra:count-queue:s1")).toBeNull();

    window.localStorage.setItem("ambra:count-queue:s3", "{not json");
    expect(readCountQueue("s3")).toEqual([]);
    window.localStorage.setItem("ambra:count-queue:s4", JSON.stringify([{ lineId: 1 }]));
    expect(readCountQueue("s4")).toEqual([]);
  });

  it("shows waiting saves on top of the server's lines with the difference", () => {
    const lines = [line(), line({ id: "line-2" })];
    const q = enqueueCountPatch([], "line-1", { counted_quantity: 7, status: "counted" }, NOW);

    const shown = applyQueuedCountPatches(lines, q);

    expect(shown[0]).toMatchObject({
      counted_quantity: 7,
      status: "counted",
      variance_quantity: -3,
    });
    expect(shown[1]).toBe(lines[1]);
    expect(applyQueuedCountPatches(lines, [])).toBe(lines);
  });
});
