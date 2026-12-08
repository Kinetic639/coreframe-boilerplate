import { describe, expect, it } from "vitest";
import { shortcutForKey } from "../scheduler-shortcuts";

function press(key: string, extra: Partial<KeyboardEvent> = {}, target: EventTarget | null = null) {
  return shortcutForKey(
    { key, altKey: false, ctrlKey: false, metaKey: false, target, ...extra },
    { hasTeamView: false }
  );
}

describe("shortcutForKey", () => {
  it("moves with T, J/K and the arrows", () => {
    expect(press("t")).toEqual({ type: "navigate", direction: "today" });
    expect(press("J")).toEqual({ type: "navigate", direction: "next" });
    expect(press("ArrowLeft")).toEqual({ type: "navigate", direction: "prev" });
  });

  it("switches views with a letter", () => {
    expect(press("m")).toEqual({ type: "view", view: "month" });
    expect(press("w")).toEqual({ type: "view", view: "week" });
    expect(press("l")).toEqual({ type: "view", view: "list" });
  });

  it("offers the team view only where it exists", () => {
    expect(press("z")).toBeNull();
    expect(
      shortcutForKey(
        { key: "z", altKey: false, ctrlKey: false, metaKey: false, target: null },
        { hasTeamView: true }
      )
    ).toEqual({ type: "view", view: "team" });
  });

  it("ignores keys with modifiers and keys typed in a field", () => {
    expect(press("t", { ctrlKey: true })).toBeNull();
    const input = document.createElement("input");
    document.body.appendChild(input);
    expect(press("t", {}, input)).toBeNull();
    input.remove();
  });

  it("ignores other keys", () => {
    expect(press("q")).toBeNull();
    expect(press("Enter")).toBeNull();
  });
});
