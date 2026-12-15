import { Extension } from "@tiptap/core";
import type { Node as PMNode, ResolvedPos } from "@tiptap/pm/model";
import { TextSelection, type Transaction } from "@tiptap/pm/state";

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    isolateSelection: {
      /**
       * Makes the selected text a block of its own before a block format
       * (quote, heading, list, alignment) is applied, so the format covers what
       * was selected and not the whole paragraph. With no selection the line
       * under the cursor (between Shift+Enter breaks) is used.
       */
      isolateSelection: () => ReturnType;
    };
  }
}

const SPLITTABLE = new Set(["paragraph", "heading"]);
/** Inside these a split would create a second paragraph in one item: leave them whole. */
const KEEP_WHOLE_PARENTS = new Set(["listItem", "taskItem", "detailsSummary"]);

function canSplitIn($pos: ResolvedPos) {
  if (!SPLITTABLE.has($pos.parent.type.name)) return false;
  if ($pos.depth < 1) return false;
  return !KEEP_WHOLE_PARENTS.has($pos.node($pos.depth - 1).type.name);
}

/** The line under `pos`: from the hard break before it to the hard break after it. */
function lineAround(doc: PMNode, pos: number): { from: number; to: number } {
  const $pos = doc.resolve(pos);
  const start = $pos.start();
  let from = start;
  let to = $pos.end();
  $pos.parent.forEach((child, offset) => {
    if (child.type.name !== "hardBreak") return;
    const at = start + offset;
    if (at < pos) from = Math.max(from, at + 1);
    else if (at >= pos && to === $pos.end()) to = at;
  });
  return { from, to };
}

/**
 * Splits the textblock at `pos` so the selection boundary becomes a block
 * boundary. A hard break or a space right at the cut is dropped (it separated
 * the two parts). Returns nothing: positions are followed through the mapping.
 */
function cutAt(tr: Transaction, pos: number, side: "start" | "end") {
  let $pos = tr.doc.resolve(pos);
  if (!canSplitIn($pos)) return;
  const parent = $pos.parent;
  let at = pos;

  const breakAfter = $pos.nodeAfter?.type.name === "hardBreak";
  const breakBefore = $pos.nodeBefore?.type.name === "hardBreak";
  if (side === "end" && breakAfter) {
    tr.delete(at, at + 1);
  } else if (side === "start" && breakBefore) {
    tr.delete(at - 1, at);
    at -= 1;
  } else if (breakBefore) {
    // A selection that ends after the line's break: the break is the boundary.
    tr.delete(at - 1, at);
    at -= 1;
  } else if (breakAfter) {
    tr.delete(at, at + 1);
  } else if (side === "start" && tr.doc.textBetween(Math.max($pos.start(), at - 1), at) === " ") {
    tr.delete(at - 1, at);
    at -= 1;
  } else if (side === "end" && tr.doc.textBetween(at, Math.min($pos.end(), at + 1)) === " ") {
    tr.delete(at, at + 1);
  }

  $pos = tr.doc.resolve(at);
  if (at <= $pos.start() || at >= $pos.end()) return;
  tr.split(at, 1, [{ type: parent.type, attrs: { ...parent.attrs } }]);
}

export const IsolateSelection = Extension.create({
  name: "isolateSelection",

  addCommands() {
    return {
      isolateSelection:
        () =>
        ({ tr, dispatch }) => {
          const selection = tr.selection;
          if (!(selection instanceof TextSelection)) return true;
          if (!dispatch) return true;

          const caret = selection.empty ? selection.from : null;
          const range = selection.empty
            ? lineAround(tr.doc, selection.from)
            : { from: selection.from, to: selection.to };

          const startStep = tr.steps.length;
          // The end first: cutting there does not move the start.
          cutAt(tr, range.to, "end");
          cutAt(tr, range.from, "start");
          if (tr.steps.length === startStep) return true;

          const mapping = tr.mapping.slice(startStep);
          if (caret !== null) {
            tr.setSelection(TextSelection.create(tr.doc, mapping.map(caret, -1)));
          } else {
            const from = mapping.map(range.from, 1);
            const to = Math.max(from, mapping.map(range.to, -1));
            tr.setSelection(TextSelection.create(tr.doc, from, to));
          }
          return true;
        },
    };
  },
});
