"use client";

import { useEffect, useState } from "react";
import { Node, type Editor } from "@tiptap/core";
import { NodeViewWrapper, ReactNodeViewRenderer, type ReactNodeViewProps } from "@tiptap/react";
import { useRichTextLabels } from "../labels";

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    tableOfContents: {
      insertTableOfContents: () => ReturnType;
    };
  }
}

interface HeadingEntry {
  level: number;
  text: string;
  pos: number;
}

function collectHeadings(editor: Editor): HeadingEntry[] {
  const out: HeadingEntry[] = [];
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name === "heading") {
      out.push({ level: Number(node.attrs.level ?? 1), text: node.textContent, pos });
      return false;
    }
    return true;
  });
  return out.filter((entry) => entry.text.trim().length > 0);
}

function TableOfContentsView({ editor }: ReactNodeViewProps) {
  const labels = useRichTextLabels();
  const [headings, setHeadings] = useState<HeadingEntry[]>(() => collectHeadings(editor));

  useEffect(() => {
    const refresh = () => setHeadings(collectHeadings(editor));
    editor.on("update", refresh);
    return () => {
      editor.off("update", refresh);
    };
  }, [editor]);

  const minLevel = Math.min(...headings.map((h) => h.level), 3);

  return (
    <NodeViewWrapper as="nav" className="rt-toc" data-toc="" contentEditable={false}>
      <div className="rt-toc-title">{labels.tableOfContents}</div>
      {headings.length === 0 ? (
        <p className="rt-toc-empty">{labels.tableOfContentsEmpty}</p>
      ) : (
        <ul>
          {headings.map((heading) => (
            <li key={heading.pos} data-level={heading.level - minLevel + 1}>
              <button
                type="button"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => {
                  const dom = editor.view.nodeDOM(heading.pos);
                  if (dom instanceof HTMLElement) {
                    dom.scrollIntoView({ behavior: "smooth", block: "start" });
                  }
                  editor.commands.setTextSelection(heading.pos + 1);
                }}
              >
                {heading.text}
              </button>
            </li>
          ))}
        </ul>
      )}
    </NodeViewWrapper>
  );
}

/** A live list of the document's headings; in the saved text its rows link to them. */
export const TableOfContents = Node.create({
  name: "tableOfContents",
  group: "block",
  atom: true,
  selectable: true,
  draggable: true,

  parseHTML() {
    return [{ tag: "nav[data-toc]" }];
  },

  renderHTML() {
    return ["nav", { "data-toc": "" }];
  },

  addNodeView() {
    return ReactNodeViewRenderer(TableOfContentsView);
  },

  addCommands() {
    return {
      insertTableOfContents:
        () =>
        ({ commands }) =>
          commands.insertContent({ type: this.name }),
    };
  },
});
