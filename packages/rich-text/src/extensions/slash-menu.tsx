"use client";

import { forwardRef, useMemo } from "react";
import { Extension, type Editor, type Range } from "@tiptap/core";
import { PluginKey } from "@tiptap/pm/state";
import Suggestion from "@tiptap/suggestion";
import {
  ChevronRight,
  Code2,
  Heading1,
  Heading2,
  Heading3,
  Image as ImageIcon,
  Info,
  Lightbulb,
  List,
  ListChecks,
  ListOrdered,
  ListTree,
  Minus,
  OctagonAlert,
  Paperclip,
  Quote,
  Table,
  TriangleAlert,
  Type,
} from "lucide-react";
import type { ReactNode } from "react";
import type { CalloutVariant, RichTextLabels } from "../labels";
import {
  suggestionPopup,
  type SuggestionListHandle,
  type SuggestionListProps,
} from "../suggestion-popup";
import { MenuList, type MenuListItem } from "./menu-list";
import { pickAndUploadFiles, type RichTextFileUploader } from "./media";

export interface BlockMenuItem {
  id: string;
  title: string;
  keywords: string[];
  icon: ReactNode;
  run: (editor: Editor) => void;
}

const ICON = "h-4 w-4";

const CALLOUT_ICONS: Record<CalloutVariant, ReactNode> = {
  info: <Info className={ICON} />,
  tip: <Lightbulb className={ICON} />,
  warning: <TriangleAlert className={ICON} />,
  danger: <OctagonAlert className={ICON} />,
};

/** Every block the editor can insert; the toolbar's "Insert" menu and "/" use the same list. */
export function blockMenuItems(
  labels: RichTextLabels,
  upload: RichTextFileUploader | null
): BlockMenuItem[] {
  const block = (editor: Editor) => editor.chain().focus().isolateSelection();
  const items: BlockMenuItem[] = [
    {
      id: "paragraph",
      title: labels.paragraph,
      keywords: ["text", "tekst", "paragraf", "p"],
      icon: <Type className={ICON} />,
      run: (editor) => block(editor).setParagraph().run(),
    },
    {
      id: "heading1",
      title: labels.heading1,
      keywords: ["h1", "heading", "nagłówek", "tytuł"],
      icon: <Heading1 className={ICON} />,
      run: (editor) => block(editor).setHeading({ level: 1 }).run(),
    },
    {
      id: "heading2",
      title: labels.heading2,
      keywords: ["h2", "heading", "nagłówek"],
      icon: <Heading2 className={ICON} />,
      run: (editor) => block(editor).setHeading({ level: 2 }).run(),
    },
    {
      id: "heading3",
      title: labels.heading3,
      keywords: ["h3", "heading", "nagłówek"],
      icon: <Heading3 className={ICON} />,
      run: (editor) => block(editor).setHeading({ level: 3 }).run(),
    },
    {
      id: "bulletList",
      title: labels.bulletList,
      keywords: ["ul", "bullet", "lista", "punkty"],
      icon: <List className={ICON} />,
      run: (editor) => block(editor).toggleBulletList().run(),
    },
    {
      id: "orderedList",
      title: labels.orderedList,
      keywords: ["ol", "numbered", "lista", "numerowana"],
      icon: <ListOrdered className={ICON} />,
      run: (editor) => block(editor).toggleOrderedList().run(),
    },
    {
      id: "taskList",
      title: labels.taskList,
      keywords: ["todo", "task", "check", "zadania", "checkbox"],
      icon: <ListChecks className={ICON} />,
      run: (editor) => block(editor).toggleTaskList().run(),
    },
    {
      id: "blockquote",
      title: labels.blockquote,
      keywords: ["quote", "cytat"],
      icon: <Quote className={ICON} />,
      run: (editor) => block(editor).toggleBlockquote().run(),
    },
    {
      id: "codeBlock",
      title: labels.codeBlock,
      keywords: ["code", "kod", "sql", "```"],
      icon: <Code2 className={ICON} />,
      run: (editor) => block(editor).toggleCodeBlock().run(),
    },
    ...(["info", "tip", "warning", "danger"] as CalloutVariant[]).map((variant) => ({
      id: `callout-${variant}`,
      title: `${labels.callout}: ${labels.calloutVariants[variant]}`,
      keywords: ["callout", "ramka", "box", labels.calloutVariants[variant].toLowerCase()],
      icon: CALLOUT_ICONS[variant],
      run: (editor: Editor) => block(editor).toggleCallout(variant).run(),
    })),
    {
      id: "details",
      title: labels.details,
      keywords: ["toggle", "details", "zwijana", "rozwijana", "sekcja"],
      icon: <ChevronRight className={ICON} />,
      run: (editor) =>
        editor.chain().focus().setDetails().updateAttributes("details", { open: true }).run(),
    },
    {
      id: "table",
      title: labels.table,
      keywords: ["table", "tabela"],
      icon: <Table className={ICON} />,
      run: (editor) =>
        editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run(),
    },
    {
      id: "horizontalRule",
      title: labels.horizontalRule,
      keywords: ["hr", "divider", "linia", "separator", "---"],
      icon: <Minus className={ICON} />,
      run: (editor) => editor.chain().focus().setHorizontalRule().run(),
    },
    {
      id: "tableOfContents",
      title: labels.tableOfContents,
      keywords: ["toc", "spis", "treści", "contents"],
      icon: <ListTree className={ICON} />,
      run: (editor) => editor.chain().focus().insertTableOfContents().run(),
    },
  ];
  if (upload) {
    items.push(
      {
        id: "image",
        title: labels.image,
        keywords: ["image", "obrazek", "zdjęcie", "img", "foto"],
        icon: <ImageIcon className={ICON} />,
        run: (editor) => pickAndUploadFiles(editor, upload, "image/*"),
      },
      {
        id: "attachment",
        title: labels.attachment,
        keywords: ["file", "plik", "załącznik", "pdf"],
        icon: <Paperclip className={ICON} />,
        run: (editor) => pickAndUploadFiles(editor, upload),
      }
    );
  }
  return items;
}

function normalize(text: string) {
  return text.toLocaleLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/ł/g, "l");
}

export function filterBlockItems(items: BlockMenuItem[], query: string): BlockMenuItem[] {
  const q = normalize(query.trim());
  if (!q) return items;
  return items.filter((item) =>
    [item.title, ...item.keywords].some((word) => normalize(word).includes(q))
  );
}

interface SlashMenuOptions {
  labels: RichTextLabels;
  upload: RichTextFileUploader | null;
}

const STORAGE = "blockMenu";

/** "/" anywhere at the start of a word opens the list of blocks (Notion-style). */
export const SlashMenu = Extension.create<SlashMenuOptions>({
  name: STORAGE,
  priority: 101,

  addOptions() {
    return { labels: undefined as unknown as RichTextLabels, upload: null };
  },

  addStorage() {
    return { open: false };
  },

  addProseMirrorPlugins() {
    const items = blockMenuItems(this.options.labels, this.options.upload);
    const emptyText = this.options.labels.slashEmpty;

    const List = forwardRef<SuggestionListHandle, SuggestionListProps<BlockMenuItem>>(
      function SlashList({ query, onSelect }, ref) {
        const matches = useMemo(() => filterBlockItems(items, query), [query]);
        const menuItems: MenuListItem[] = matches.map((item) => ({
          id: item.id,
          title: item.title,
          icon: item.icon,
        }));
        return (
          <MenuList
            ref={ref}
            items={menuItems}
            emptyText={emptyText}
            onPick={(picked) => {
              const item = matches.find((m) => m.id === picked.id);
              if (item) onSelect(item);
            }}
          />
        );
      }
    );

    return [
      Suggestion<BlockMenuItem, BlockMenuItem>({
        editor: this.editor,
        pluginKey: new PluginKey(STORAGE),
        char: "/",
        allow: ({ editor }) => !editor.isActive("codeBlock"),
        items: () => [],
        command: ({
          editor,
          range,
          props: item,
        }: {
          editor: Editor;
          range: Range;
          props: BlockMenuItem;
        }) => {
          editor.chain().focus().deleteRange(range).run();
          item.run(editor);
        },
        render: suggestionPopup<BlockMenuItem>(List, STORAGE, "data-block-menu-popup"),
      }),
    ];
  },
});
