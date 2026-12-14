import type { Editor } from "@tiptap/core";
import { ReactRenderer } from "@tiptap/react";
import type { SuggestionKeyDownProps, SuggestionProps } from "@tiptap/suggestion";
import type { ForwardRefExoticComponent, RefAttributes } from "react";

/** Props of a list the host app renders while the user types after the trigger character */
export interface SuggestionListProps<Item> {
  /** Text typed after the trigger character */
  query: string;
  onSelect: (item: Item) => void;
  onClose: () => void;
}

/** The list handles its own keys (arrows, Enter, Tab); true = handled */
export interface SuggestionListHandle {
  onKeyDown: (event: KeyboardEvent) => boolean;
}

export type SuggestionListComponent<Item> = ForwardRefExoticComponent<
  SuggestionListProps<Item> & RefAttributes<SuggestionListHandle>
>;

type OpenStorage = Record<string, { open?: boolean } | undefined>;

/** True while the suggestion list kept in this extension's storage is on screen */
export function isSuggestionOpen(editor: Editor, storageName: string): boolean {
  return (editor.storage as unknown as OpenStorage)[storageName]?.open === true;
}

function setOpen(editor: Editor, storageName: string, open: boolean) {
  const storage = (editor.storage as unknown as OpenStorage)[storageName];
  if (storage) storage.open = open;
}

const POPUP_GAP = 6;
const POPUP_MARGIN = 8;

/**
 * The popup next to the caret for a Tiptap suggestion ("@" mentions, "/"
 * commands): renders the app's list in a fixed container, opens upwards when
 * there is no room below, follows the list's size, hides on Esc and reopens
 * for a new trigger further in the line. `storageName` is the extension whose
 * storage holds `{ open }` (Enter picks a row while it is open).
 */
export function suggestionPopup<Item>(
  SuggestionList: SuggestionListComponent<Item>,
  storageName: string,
  dataAttribute: string
) {
  return () => {
    let renderer: ReactRenderer<SuggestionListHandle, SuggestionListProps<Item>> | null = null;
    let container: HTMLDivElement | null = null;
    let dismissed = false;
    let startedAt = -1;
    let editorRef: Editor | null = null;
    let caretRect: (() => DOMRect | null) | null | undefined = null;
    let observer: ResizeObserver | null = null;

    const hide = () => {
      dismissed = true;
      if (container) container.style.display = "none";
      if (editorRef) setOpen(editorRef, storageName, false);
    };

    const place = (rect: DOMRect | null | undefined) => {
      if (!container || !rect) return;
      const height = container.offsetHeight;
      const width = container.offsetWidth;
      const below = rect.bottom + POPUP_GAP;
      // Open upwards when there is no room below (chat windows sit at the bottom)
      const top =
        below + height > window.innerHeight - POPUP_MARGIN
          ? Math.max(rect.top - POPUP_GAP - height, POPUP_MARGIN)
          : below;
      const left = Math.min(
        Math.max(rect.left, POPUP_MARGIN),
        window.innerWidth - width - POPUP_MARGIN
      );
      container.style.top = `${top}px`;
      container.style.left = `${left}px`;
    };

    const cleanup = () => {
      observer?.disconnect();
      observer = null;
      renderer?.destroy();
      renderer = null;
      container?.remove();
      container = null;
      if (editorRef) setOpen(editorRef, storageName, false);
    };

    return {
      onStart: (props: SuggestionProps<Item, Item>) => {
        dismissed = false;
        startedAt = props.range.from;
        editorRef = props.editor;
        setOpen(props.editor, storageName, true);
        renderer = new ReactRenderer(SuggestionList, {
          editor: props.editor,
          props: {
            query: props.query,
            onSelect: (item: Item) => props.command(item),
            onClose: hide,
          },
        });
        container = document.createElement("div");
        container.style.position = "fixed";
        container.style.zIndex = "70";
        container.setAttribute(dataAttribute, "true");
        container.appendChild(renderer.element);
        // Inside a modal dialog the page behind is inert: stay within the dialog
        const host = props.editor.view.dom.closest<HTMLElement>('[role="dialog"]') ?? document.body;
        host.appendChild(container);
        caretRect = props.clientRect;
        place(caretRect?.());
        // The list renders after this call and grows with its results: follow its size
        if (typeof ResizeObserver !== "undefined") {
          observer = new ResizeObserver(() => place(caretRect?.()));
          observer.observe(container);
        }
      },
      onUpdate: (props: SuggestionProps<Item, Item>) => {
        renderer?.updateProps({
          query: props.query,
          onSelect: (item: Item) => props.command(item),
        });
        // A new trigger further in the line opens the list again after Esc
        if (dismissed && props.range.from !== startedAt) {
          dismissed = false;
          if (container) container.style.display = "";
          setOpen(props.editor, storageName, true);
        }
        startedAt = props.range.from;
        caretRect = props.clientRect;
        if (dismissed) return;
        requestAnimationFrame(() => place(caretRect?.()));
      },
      onKeyDown: ({ event }: SuggestionKeyDownProps) => {
        if (dismissed) return false;
        if (event.key === "Escape") {
          hide();
          return true;
        }
        return renderer?.ref?.onKeyDown(event) ?? false;
      },
      onExit: cleanup,
    };
  };
}
