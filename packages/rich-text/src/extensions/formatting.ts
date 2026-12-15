import { Mark, Node, mergeAttributes } from "@tiptap/core";
import Highlight from "@tiptap/extension-highlight";
import {
  CALLOUT_VARIANTS,
  RICH_TEXT_COLORS,
  type CalloutVariant,
  type RichTextColor,
} from "../labels";

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    textColor: {
      setTextColor: (color: RichTextColor) => ReturnType;
      unsetTextColor: () => ReturnType;
    };
    callout: {
      /** Wraps the selected blocks in a callout, changes its kind, or unwraps it. */
      toggleCallout: (variant?: CalloutVariant) => ReturnType;
    };
  }
}

export function isRichTextColor(value: unknown): value is RichTextColor {
  return typeof value === "string" && (RICH_TEXT_COLORS as string[]).includes(value);
}

export function isCalloutVariant(value: unknown): value is CalloutVariant {
  return typeof value === "string" && (CALLOUT_VARIANTS as string[]).includes(value);
}

/**
 * Text colour from the theme's palette. Stored as a name ("red"), drawn by
 * CSS, so it reads well in the light and the dark theme.
 */
export const TextColor = Mark.create({
  name: "textColor",

  addAttributes() {
    return {
      color: {
        default: null,
        parseHTML: (element) => {
          const value = element.getAttribute("data-text-color");
          return isRichTextColor(value) ? value : null;
        },
        renderHTML: (attributes) =>
          isRichTextColor(attributes.color) ? { "data-text-color": attributes.color } : {},
      },
    };
  },

  parseHTML() {
    return [{ tag: "span[data-text-color]" }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["span", HTMLAttributes, 0];
  },

  addCommands() {
    return {
      setTextColor:
        (color) =>
        ({ commands }) =>
          commands.setMark(this.name, { color }),
      unsetTextColor:
        () =>
        ({ commands }) =>
          commands.unsetMark(this.name),
    };
  },
});

/** Highlighter (==text== too), in the same palette; yellow when no colour is set. */
export const TextHighlight = Highlight.extend({
  addAttributes() {
    return {
      color: {
        default: null,
        parseHTML: (element) => {
          const value = element.getAttribute("data-color");
          return isRichTextColor(value) ? value : null;
        },
        renderHTML: (attributes) =>
          isRichTextColor(attributes.color) ? { "data-color": attributes.color } : {},
      },
    };
  },
}).configure({ multicolor: true });

/** A coloured box with an icon: information, tip, note, warning. */
export const Callout = Node.create({
  name: "callout",
  group: "block",
  content: "block+",
  defining: true,

  addAttributes() {
    return {
      variant: {
        default: "info",
        parseHTML: (element) => {
          const value = element.getAttribute("data-callout");
          return isCalloutVariant(value) ? value : "info";
        },
        renderHTML: (attributes) => ({ "data-callout": attributes.variant }),
      },
    };
  },

  parseHTML() {
    return [{ tag: "div[data-callout]" }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["div", mergeAttributes(HTMLAttributes, { class: "rt-callout" }), 0];
  },

  addCommands() {
    return {
      toggleCallout:
        (variant = "info") =>
        ({ editor, commands }) => {
          if (editor.isActive(this.name)) {
            if (editor.getAttributes(this.name).variant !== variant) {
              return commands.updateAttributes(this.name, { variant });
            }
            return commands.lift(this.name);
          }
          return commands.wrapIn(this.name, { variant });
        },
    };
  },
});
