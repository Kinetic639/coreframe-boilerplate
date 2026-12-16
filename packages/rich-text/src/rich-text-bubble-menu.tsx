"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Editor } from "@tiptap/react";
import { BubbleMenu } from "@tiptap/react/menus";
import {
  Baseline,
  Bold,
  ChevronDown,
  ChevronLeft,
  Code,
  ExternalLink,
  Heading1,
  Heading2,
  Heading3,
  Italic,
  Link as LinkIcon,
  Pilcrow,
  Quote,
  SquareCode,
  Strikethrough,
  Underline,
  Unlink,
  X,
} from "lucide-react";
import { PluginKey } from "@tiptap/pm/state";
import { CellSelection } from "@tiptap/pm/tables";
import { cn } from "@repo/ui/utils";
import { RICH_TEXT_COLORS, type RichTextLabels } from "./labels";
import {
  applyBlockStyle,
  normalizeUrl,
  ToolbarButton,
  useToolbarState,
  type BlockStyle,
} from "./rich-text-toolbar";

type Panel = "main" | "style" | "color" | "link";

/** Keeps the editor's selection (and the bubble) while a control is clicked. */
const keepSelection = (event: React.MouseEvent) => event.preventDefault();

function PanelButton({
  label,
  active,
  onClick,
  children,
  className,
}: {
  label: string;
  active?: boolean;
  onClick: () => void;
  children: ReactNode;
  className?: string;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onMouseDown={keepSelection}
      onClick={onClick}
      className={cn(
        "inline-flex h-7 min-w-7 items-center justify-center gap-1 rounded-md px-1.5 text-sm transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&_svg]:size-4 [&_svg]:shrink-0",
        active && "bg-accent text-accent-foreground",
        className
      )}
    >
      {children}
    </button>
  );
}

/**
 * Formatting next to selected text (Notion, Google Docs): turn the selected
 * lines into a heading, quote or code, marks, colour and link, without reaching
 * for the toolbar. Its panels open inside the bubble itself (no dropdowns), so
 * the selection and the bubble stay put while you pick. Hidden for images,
 * tables' cell selections and code blocks.
 */
export function RichTextBubbleMenu({ editor, labels }: { editor: Editor; labels: RichTextLabels }) {
  const state = useToolbarState(editor);
  const [panel, setPanel] = useState<Panel>("main");
  const [url, setUrl] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const pluginKey = useMemo(() => new PluginKey("richTextBubbleMenu"), []);

  // A new selection starts on the main row
  useEffect(() => {
    const reset = () => setPanel((current) => (current === "link" ? current : "main"));
    editor.on("selectionUpdate", reset);
    return () => {
      editor.off("selectionUpdate", reset);
    };
  }, [editor]);

  useEffect(() => {
    // The bubble changes size with the panel: place it again so it never covers the selection
    editor.view.dispatch(editor.state.tr.setMeta(pluginKey, "updatePosition"));
    if (panel === "link") inputRef.current?.focus();
  }, [editor, panel, pluginKey]);

  const styles: { style: BlockStyle; label: string; icon: ReactNode }[] = [
    { style: "paragraph", label: labels.paragraph, icon: <Pilcrow /> },
    { style: "heading1", label: labels.heading1, icon: <Heading1 /> },
    { style: "heading2", label: labels.heading2, icon: <Heading2 /> },
    { style: "heading3", label: labels.heading3, icon: <Heading3 /> },
    { style: "blockquote", label: labels.blockquote, icon: <Quote /> },
    { style: "codeBlock", label: labels.codeBlock, icon: <SquareCode /> },
  ];
  const current = styles.find((item) => item.style === state.style) ?? styles[0]!;

  const openLink = () => {
    setUrl((editor.getAttributes("link").href as string | undefined) ?? "");
    setPanel("link");
  };
  const applyLink = () => {
    const href = normalizeUrl(url);
    const chain = editor.chain().focus().extendMarkRange("link");
    if (href) chain.setLink({ href }).run();
    else chain.unsetLink().run();
    setPanel("main");
  };

  const back = (
    <PanelButton label={labels.back} onClick={() => setPanel("main")}>
      <ChevronLeft />
    </PanelButton>
  );

  return (
    <BubbleMenu
      editor={editor}
      pluginKey={pluginKey}
      options={{ placement: "top", offset: 8, flip: true, shift: { padding: 8 } }}
      shouldShow={({ editor: e, state: s, from, to }) => {
        if (!e.isEditable || from === to) return false;
        if (s.selection instanceof CellSelection) return false;
        if (e.isActive("codeBlock") || e.isActive("image") || e.isActive("tableOfContents"))
          return false;
        return s.doc.textBetween(from, to, " ").trim().length > 0;
      }}
      className="z-[60] flex max-w-[calc(100vw-1rem)] items-center gap-0.5 rounded-md border bg-popover p-1 text-popover-foreground shadow-md"
    >
      {panel === "main" ? (
        <>
          <PanelButton label={labels.textStyle} onClick={() => setPanel("style")}>
            {current.icon}
            <ChevronDown className="!size-3 opacity-60" />
          </PanelButton>
          <span className="mx-0.5 h-5 w-px bg-border" aria-hidden="true" />
          <ToolbarButton
            label={labels.bold}
            active={state.bold}
            onClick={() => editor.chain().focus().toggleBold().run()}
          >
            <Bold />
          </ToolbarButton>
          <ToolbarButton
            label={labels.italic}
            active={state.italic}
            onClick={() => editor.chain().focus().toggleItalic().run()}
          >
            <Italic />
          </ToolbarButton>
          <ToolbarButton
            label={labels.underline}
            active={state.underline}
            onClick={() => editor.chain().focus().toggleUnderline().run()}
          >
            <Underline />
          </ToolbarButton>
          <ToolbarButton
            label={labels.strikethrough}
            active={state.strike}
            onClick={() => editor.chain().focus().toggleStrike().run()}
          >
            <Strikethrough />
          </ToolbarButton>
          <ToolbarButton
            label={labels.code}
            active={state.code}
            onClick={() => editor.chain().focus().toggleCode().run()}
          >
            <Code />
          </ToolbarButton>
          <span className="mx-0.5 h-5 w-px bg-border" aria-hidden="true" />
          <PanelButton
            label={labels.color}
            active={Boolean(state.textColor || state.highlight)}
            onClick={() => setPanel("color")}
          >
            <Baseline
              className={cn(state.textColor && "rt-swatch-text")}
              data-text-color={state.textColor ?? undefined}
            />
            <ChevronDown className="!size-3 opacity-60" />
          </PanelButton>
          <PanelButton label={labels.link} active={state.link} onClick={openLink}>
            <LinkIcon />
          </PanelButton>
        </>
      ) : null}

      {panel === "style" ? (
        <>
          {back}
          {styles.map((item) => (
            <PanelButton
              key={item.style}
              label={item.label}
              active={state.style === item.style}
              onClick={() => {
                applyBlockStyle(editor, item.style);
                setPanel("main");
              }}
            >
              {item.icon}
            </PanelButton>
          ))}
        </>
      ) : null}

      {panel === "color" ? (
        <>
          {back}
          <div className="flex flex-col gap-1 py-0.5">
            <div className="flex items-center gap-0.5">
              <PanelButton
                label={labels.defaultColor}
                active={!state.textColor}
                onClick={() => editor.chain().focus().unsetTextColor().run()}
                className="font-semibold"
              >
                A
              </PanelButton>
              {RICH_TEXT_COLORS.map((color) => (
                <PanelButton
                  key={color}
                  label={`${labels.textColor}: ${labels.colors[color]}`}
                  active={state.textColor === color}
                  onClick={() => editor.chain().focus().setTextColor(color).run()}
                  className="font-semibold"
                >
                  <span data-text-color={color}>A</span>
                </PanelButton>
              ))}
            </div>
            <div className="flex items-center gap-0.5">
              <PanelButton
                label={labels.noHighlight}
                active={!state.highlight}
                onClick={() => editor.chain().focus().unsetHighlight().run()}
              >
                <X className="!size-3.5" />
              </PanelButton>
              {RICH_TEXT_COLORS.map((color) => (
                <PanelButton
                  key={color}
                  label={`${labels.highlight}: ${labels.colors[color]}`}
                  active={state.highlight === color}
                  onClick={() => editor.chain().focus().setHighlight({ color }).run()}
                >
                  <mark data-color={color} className="rt-swatch">
                    A
                  </mark>
                </PanelButton>
              ))}
            </div>
          </div>
        </>
      ) : null}

      {panel === "link" ? (
        <form
          className="flex items-center gap-1"
          onSubmit={(event) => {
            event.preventDefault();
            applyLink();
          }}
        >
          {back}
          <input
            ref={inputRef}
            value={url}
            onChange={(event) => setUrl(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                setPanel("main");
                editor.commands.focus();
              }
            }}
            placeholder={labels.linkPlaceholder}
            aria-label={labels.link}
            className="h-7 w-56 min-w-0 rounded-md border border-input bg-background px-2 text-sm outline-none focus-visible:ring-1 focus-visible:ring-ring"
          />
          <button
            type="submit"
            className="h-7 rounded-md bg-primary px-2.5 text-xs font-medium text-primary-foreground hover:bg-primary/90"
          >
            {labels.linkApply}
          </button>
          {state.link ? (
            <>
              <a
                href={normalizeUrl(url)}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={labels.linkOpen}
                title={labels.linkOpen}
                className="inline-flex h-7 w-7 items-center justify-center rounded-md hover:bg-muted [&_svg]:size-4"
              >
                <ExternalLink />
              </a>
              <PanelButton
                label={labels.linkRemove}
                onClick={() => {
                  editor.chain().focus().extendMarkRange("link").unsetLink().run();
                  setPanel("main");
                }}
                className="text-destructive"
              >
                <Unlink />
              </PanelButton>
            </>
          ) : null}
        </form>
      ) : null}
    </BubbleMenu>
  );
}
