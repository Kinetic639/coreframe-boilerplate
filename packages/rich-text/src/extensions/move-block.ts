import { Extension } from "@tiptap/core";
import { Selection, TextSelection } from "@tiptap/pm/state";
import type { EditorState, Transaction } from "@tiptap/pm/state";

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    moveBlock: {
      /** Moves the list item (or, outside lists, the block) with the caret up or down by one. */
      moveBlock: (direction: "up" | "down") => ReturnType;
    };
  }
}

const ITEMS = new Set(["listItem", "taskItem"]);

/**
 * The block to move: the nearest list item around the caret, else the top-level
 * block. Returns its depth in the selection's path.
 */
function movableDepth(state: EditorState): number {
  const { $from } = state.selection;
  for (let depth = $from.depth; depth > 0; depth--) {
    if (ITEMS.has($from.node(depth).type.name)) return depth;
  }
  return 1;
}

function keepSelection(
  state: EditorState,
  tr: Transaction,
  from: number,
  to: number,
  shift: number
) {
  if (state.selection instanceof TextSelection) {
    tr.setSelection(TextSelection.create(tr.doc, from + shift, to + shift));
  } else {
    tr.setSelection(Selection.near(tr.doc.resolve(from + shift)));
  }
}

function move(state: EditorState, direction: "up" | "down", tr: Transaction): boolean {
  const { $from, from, to } = state.selection;
  if ($from.depth < 1) return false;
  const depth = movableDepth(state);
  const parent = $from.node(depth - 1);
  const index = $from.index(depth - 1);
  const target = direction === "up" ? index - 1 : index + 1;
  if (target < 0 || target >= parent.childCount) return false;

  const start = $from.before(depth);
  const node = $from.node(depth);
  const end = start + node.nodeSize;
  const sibling = parent.child(target);
  // Swap the block with its neighbour, then carry the selection along
  if (direction === "up") {
    const siblingStart = start - sibling.nodeSize;
    tr.delete(start, end);
    tr.insert(siblingStart, node);
    keepSelection(state, tr, from, to, -sibling.nodeSize);
  } else {
    tr.delete(start, end);
    const insertAt = start + sibling.nodeSize;
    tr.insert(insertAt, node);
    keepSelection(state, tr, from, to, sibling.nodeSize);
  }
  tr.scrollIntoView();
  return true;
}

/**
 * Alt+Shift+↑ / ↓ moves the current list item, or the current block, past its
 * neighbour: reordering without the mouse (the drag handle moves whole blocks).
 */
export const MoveBlock = Extension.create({
  name: "moveBlock",

  addCommands() {
    return {
      moveBlock:
        (direction) =>
        ({ state, tr, dispatch }) => {
          if (!dispatch) {
            return move(state, direction, state.tr);
          }
          return move(state, direction, tr);
        },
    };
  },

  addKeyboardShortcuts() {
    return {
      "Alt-Shift-ArrowUp": () => this.editor.commands.moveBlock("up"),
      "Alt-Shift-ArrowDown": () => this.editor.commands.moveBlock("down"),
    };
  },
});
