import { describe, expect, it } from "vitest";
import {
  IMPORTANT_LOOK,
  NOTE_LOOK_PRESETS,
  NOTE_SWATCHES,
  normalizeHex,
  noteLook,
} from "@/lib/planning/note-look";
import { NOTE_ICONS } from "@/components/planning/notes/note-icons";
import pl from "../../../../messages/pl.json";
import en from "../../../../messages/en.json";

describe("noteLook", () => {
  it("uses the note's own icon and colour", () => {
    expect(noteLook({ icon: "Truck", color: "#0EA5E9", isImportant: true })).toEqual({
      icon: "Truck",
      color: "#0EA5E9",
    });
  });

  it("falls back to the important look, else none", () => {
    expect(noteLook({ icon: null, color: null, isImportant: true })).toEqual(IMPORTANT_LOOK);
    expect(noteLook({ icon: null, color: null, isImportant: false })).toBeNull();
  });

  it("fills a missing half of the look", () => {
    expect(noteLook({ icon: "Bell", color: null, isImportant: false })).toEqual({
      icon: "Bell",
      color: "#64748B",
    });
  });
});

describe("normalizeHex", () => {
  it("accepts short and long forms, with or without #", () => {
    expect(normalizeHex("#abc")).toBe("#AABBCC");
    expect(normalizeHex("3b82f6")).toBe("#3B82F6");
    expect(normalizeHex("#12345")).toBeNull();
    expect(normalizeHex("red")).toBeNull();
  });
});

describe("look catalogue", () => {
  it("has an icon for every preset and a label in both languages", () => {
    for (const preset of NOTE_LOOK_PRESETS) {
      expect(NOTE_ICONS[preset.icon], preset.icon).toBeDefined();
      expect(pl.modules.planning.notes.look.presets).toHaveProperty(preset.key);
      expect(en.modules.planning.notes.look.presets).toHaveProperty(preset.key);
    }
    expect(NOTE_ICONS[IMPORTANT_LOOK.icon]).toBeDefined();
  });

  it("offers a rich icon set and unique swatches", () => {
    expect(Object.keys(NOTE_ICONS).length).toBeGreaterThanOrEqual(150);
    expect(new Set(NOTE_SWATCHES).size).toBe(NOTE_SWATCHES.length);
  });
});
