import { afterEach, describe, expect, it } from "vitest";
import { Editor } from "@tiptap/core";
import { buildExtensions } from "@repo/rich-text/rich-text-extensions";

const p = (text: string) => ({ type: "paragraph", content: [{ type: "text", text }] });
const li = (text: string) => ({ type: "listItem", content: [p(text)] });

let editor: Editor | null = null;
afterEach(() => editor?.destroy());

function setup() {
  editor = new Editor({
    extensions: buildExtensions({ variant: "field" }),
    content: {
      type: "doc",
      content: [
        p("A"),
        { type: "bulletList", content: [li("one"), li("two"), li("three")] },
        p("B"),
      ],
    },
  });
  return editor;
}

function outline(e: Editor): string {
  return e.state.doc.content.content
    .map((node) =>
      node.type.name === "bulletList"
        ? `[${node.content.content.map((item) => item.textContent).join(",")}]`
        : node.textContent
    )
    .join(" ");
}

function caretIn(e: Editor, text: string) {
  let at = -1;
  e.state.doc.descendants((node, pos) => {
    if (at < 0 && node.isText && node.text === text) at = pos + 1;
  });
  e.commands.setTextSelection(at);
}

describe("moveBlock (Alt+Shift+↑/↓)", () => {
  it("moves a list item within its list and keeps the caret in it", () => {
    const e = setup();
    caretIn(e, "three");
    expect(e.commands.moveBlock("up")).toBe(true);
    expect(outline(e)).toBe("A [one,three,two] B");
    expect(e.state.selection.$from.parent.textContent).toBe("three");
  });

  it("stops at the edge of the list", () => {
    const e = setup();
    caretIn(e, "one");
    expect(e.commands.moveBlock("up")).toBe(false);
    expect(outline(e)).toBe("A [one,two,three] B");
  });

  it("moves a top-level block past the whole list", () => {
    const e = setup();
    caretIn(e, "A");
    e.commands.moveBlock("down");
    expect(outline(e)).toBe("[one,two,three] A B");
  });
});
