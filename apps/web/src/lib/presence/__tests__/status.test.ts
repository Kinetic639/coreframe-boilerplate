import { describe, expect, it } from "vitest";
import {
  availabilityRank,
  clearAfterUntil,
  dndPresetUntil,
  inputFromRecord,
  resolveStatus,
  type UserStatusRecord,
} from "../status";

const NOW = new Date(2026, 11, 10, 12, 30).getTime();
const at = (minutes: number) => new Date(NOW + minutes * 60_000).toISOString();

function record(patch: Partial<UserStatusRecord>): UserStatusRecord {
  return {
    user_id: "u1",
    availability: "auto",
    availability_until: null,
    emoji: null,
    text: null,
    text_until: null,
    updated_at: at(-5),
    ...patch,
  };
}

describe("resolveStatus", () => {
  it("is offline without an open tab, available with an active one", () => {
    expect(resolveStatus(undefined, null, NOW).availability).toBe("offline");
    expect(resolveStatus([], null, NOW).availability).toBe("offline");
    expect(resolveStatus([{ state: "active" }], null, NOW).availability).toBe("available");
  });

  it("is away when every tab is idle, available when any tab is active", () => {
    expect(resolveStatus([{ state: "idle" }], null, NOW).availability).toBe("away");
    expect(resolveStatus([{ state: "idle" }, { state: "active" }], null, NOW).availability).toBe(
      "available"
    );
    // Old clients track no state: they count as active
    expect(resolveStatus([{}], null, NOW).availability).toBe("available");
  });

  it("keeps a hand-set away while online", () => {
    const status = resolveStatus([{ state: "active" }], record({ availability: "away" }), NOW);
    expect(status).toMatchObject({ availability: "away", manual: true });
  });

  it("shows do not disturb even offline, until it ends", () => {
    const dnd = record({ availability: "dnd", availability_until: at(60) });
    expect(resolveStatus(undefined, dnd, NOW)).toMatchObject({
      availability: "dnd",
      until: at(60),
    });
    const ended = record({ availability: "dnd", availability_until: at(-1) });
    expect(resolveStatus([{ state: "active" }], ended, NOW).availability).toBe("available");
  });

  it("clears the own text when its time is over", () => {
    const live = record({ emoji: "📅", text: "Na spotkaniu", text_until: at(10) });
    expect(resolveStatus(undefined, live, NOW)).toMatchObject({
      emoji: "📅",
      text: "Na spotkaniu",
    });
    const over = record({ emoji: "📅", text: "Na spotkaniu", text_until: at(-10) });
    expect(resolveStatus(undefined, over, NOW)).toMatchObject({ emoji: null, text: null });
  });
});

describe("presets", () => {
  const now = new Date(NOW);

  it("ends do not disturb after the chosen time", () => {
    expect(dndPresetUntil("30m", now)?.getTime()).toBe(NOW + 30 * 60_000);
    expect(dndPresetUntil("workday", now)?.getHours()).toBe(16);
    const tomorrow = dndPresetUntil("tomorrow", now)!;
    expect([tomorrow.getDate(), tomorrow.getHours()]).toEqual([11, 8]);
  });

  it("hides 'end of the workday' after it", () => {
    expect(dndPresetUntil("workday", new Date(2026, 11, 10, 17, 0))).toBeNull();
  });

  it("clears an own status at the chosen time; never = no end", () => {
    expect(clearAfterUntil("1h", now)?.getTime()).toBe(NOW + 60 * 60_000);
    expect(clearAfterUntil("today", now)?.getHours()).toBe(23);
    // Thursday 10.12 → Sunday 13.12
    expect(clearAfterUntil("week", now)?.getDate()).toBe(13);
    expect(clearAfterUntil("never", now)).toBeNull();
    const custom = new Date(NOW + 5 * 60_000);
    expect(clearAfterUntil("custom", now, custom)).toBe(custom);
  });
});

describe("inputFromRecord / availabilityRank", () => {
  it("turns the live record into input; expired parts are dropped", () => {
    const input = inputFromRecord(
      record({ availability: "dnd", availability_until: at(-1), emoji: "🌴", text: "Urlop" }),
      NOW
    );
    expect(input).toMatchObject({ availability: "auto", availabilityUntil: null, text: "Urlop" });
  });

  it("orders available, away, dnd, offline", () => {
    const list = (["offline", "dnd", "available", "away"] as const)
      .slice()
      .sort((a, b) => availabilityRank(a) - availabilityRank(b));
    expect(list).toEqual(["available", "away", "dnd", "offline"]);
  });
});
