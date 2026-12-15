import { Extension } from "@tiptap/core";
import { NodeSelection, Plugin, PluginKey } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";

interface DragHandleOptions {
  /** Tooltip of the handle */
  label: string;
}

const GRIP_SVG =
  '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="9" cy="5" r="1.6"/><circle cx="15" cy="5" r="1.6"/><circle cx="9" cy="12" r="1.6"/><circle cx="15" cy="12" r="1.6"/><circle cx="9" cy="19" r="1.6"/><circle cx="15" cy="19" r="1.6"/></svg>';

/** The top-level block under the given point: its position in the document and its DOM node. */
function blockAt(view: EditorView, x: number, y: number): { pos: number; dom: HTMLElement } | null {
  const box = view.dom.getBoundingClientRect();
  const found = view.posAtCoords({ left: Math.max(x, box.left + 24), top: y });
  if (!found) return null;
  const start = found.inside >= 0 ? found.inside : found.pos;
  const $pos = view.state.doc.resolve(start);
  // At the top level `start` is the block itself; deeper, its top-level ancestor
  const pos = $pos.depth === 0 ? start : $pos.before(1);
  if (!view.state.doc.nodeAt(pos)) return null;
  const dom = view.nodeDOM(pos);
  return dom instanceof HTMLElement ? { pos, dom } : null;
}

/**
 * A grip left of the block under the mouse (Notion-style): drag it to move the
 * block, click it to select the block. Mouse only; the keyboard keeps cut and paste.
 */
export const DragHandle = Extension.create<DragHandleOptions>({
  name: "dragHandle",

  addOptions() {
    return { label: "Drag" };
  },

  addProseMirrorPlugins() {
    const label = this.options.label;
    let handle: HTMLDivElement | null = null;
    let current: { pos: number; dom: HTMLElement } | null = null;

    const hide = () => {
      if (handle) handle.style.display = "none";
      current = null;
    };

    return [
      new Plugin({
        key: new PluginKey("dragHandle"),
        view: (view) => {
          handle = document.createElement("div");
          handle.className = "rt-drag-handle";
          handle.draggable = true;
          handle.title = label;
          handle.setAttribute("aria-hidden", "true");
          handle.innerHTML = GRIP_SVG;
          handle.style.display = "none";

          const select = () => {
            if (!current) return null;
            const selection = NodeSelection.create(view.state.doc, current.pos);
            view.dispatch(view.state.tr.setSelection(selection));
            return selection;
          };

          handle.addEventListener("mousedown", (event) => event.stopPropagation());
          handle.addEventListener("click", () => {
            select();
            view.focus();
          });
          handle.addEventListener("dragstart", (event) => {
            const selection = select();
            if (!selection || !event.dataTransfer || !current) return;
            const slice = selection.content();
            const { dom, text } = view.serializeForClipboard(slice);
            event.dataTransfer.clearData();
            event.dataTransfer.setData("text/html", dom.innerHTML);
            event.dataTransfer.setData("text/plain", text);
            event.dataTransfer.effectAllowed = "copyMove";
            event.dataTransfer.setDragImage(current.dom, 0, 0);
            view.dragging = { slice, move: true };
          });
          handle.addEventListener("dragend", hide);
          handle.addEventListener("mouseleave", (event) => {
            const to = event.relatedTarget as globalThis.Node | null;
            if (!to || !view.dom.contains(to)) hide();
          });

          const host = view.dom.parentElement;
          host?.appendChild(handle);

          return {
            destroy: () => {
              handle?.remove();
              handle = null;
            },
          };
        },
        props: {
          handleDOMEvents: {
            mousemove: (view, event) => {
              if (!handle || !view.editable) return false;
              const block = blockAt(view, event.clientX, event.clientY);
              if (!block) return false;
              current = block;
              const host = handle.parentElement;
              if (!host) return false;
              const hostBox = host.getBoundingClientRect();
              const blockBox = block.dom.getBoundingClientRect();
              const lineHeight = parseFloat(getComputedStyle(block.dom).lineHeight) || 20;
              handle.style.display = "flex";
              handle.style.top = `${blockBox.top - hostBox.top + host.scrollTop + Math.min(lineHeight, blockBox.height) / 2 - 10}px`;
              handle.style.left = `${blockBox.left - hostBox.left - 22}px`;
              return false;
            },
            mouseleave: (_view, event) => {
              const to = event.relatedTarget as globalThis.Node | null;
              if (handle && to && handle.contains(to)) return false;
              hide();
              return false;
            },
            keydown: () => {
              hide();
              return false;
            },
            drop: () => {
              hide();
              return false;
            },
          },
        },
      }),
    ];
  },
});
