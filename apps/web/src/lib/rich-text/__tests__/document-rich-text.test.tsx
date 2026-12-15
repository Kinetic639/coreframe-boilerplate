import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { compactRichText, extractPlainText } from "@repo/rich-text/rich-text-utils";
import { RichTextRenderer } from "@repo/rich-text/rich-text-renderer";
import type { RichTextValue } from "@repo/rich-text/rich-text-types";

const cell = (type: "tableCell" | "tableHeader", text: string) => ({
  type,
  content: [{ type: "paragraph", content: text ? [{ type: "text", text }] : [] }],
});

const doc: RichTextValue = {
  type: "doc",
  content: [
    {
      type: "table",
      content: [
        {
          type: "tableRow",
          content: [cell("tableHeader", "Zlecenie"), cell("tableHeader", "Ilość")],
        },
        {
          type: "tableRow",
          content: [cell("tableCell", "Wymiana oleju"), cell("tableCell", "5 l")],
        },
      ],
    },
    {
      type: "taskList",
      content: [
        {
          type: "taskItem",
          attrs: { checked: true },
          content: [{ type: "paragraph", content: [{ type: "text", text: "Zamówić rękawice" }] }],
        },
      ],
    },
  ],
};

describe("document rich text (notes)", () => {
  it("reads a table row as one line for previews and search", () => {
    expect(extractPlainText(doc)).toBe("Zlecenie | Ilość\nWymiana oleju | 5 l\nZamówić rękawice");
  });

  it("keeps tables and checklists when compacting", () => {
    expect(compactRichText(doc)).toEqual(doc);
  });

  it("renders a table and a ticked checklist item", () => {
    const html = renderToStaticMarkup(<RichTextRenderer value={doc} />);
    expect(html).toContain("<table");
    expect(html).toContain("<th");
    expect(html).toContain("Wymiana oleju");
    expect(html).toContain('data-checked="true"');
    // The ticked item is struck through by rich-text.css ([data-checked="true"])
    expect(html).toContain('data-type="taskList"');
  });
});
