"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Editor } from "@tiptap/react";
import { useEditorState } from "@tiptap/react";
import * as Popover from "@radix-ui/react-popover";
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Baseline,
  Bold,
  ChevronDown,
  Code,
  ExternalLink,
  Image as ImageIcon,
  IndentDecrease,
  IndentIncrease,
  Italic,
  Link as LinkIcon,
  List,
  ListChecks,
  ListOrdered,
  MoreHorizontal,
  Plus,
  Quote,
  Redo,
  RemoveFormatting,
  Search,
  Strikethrough,
  Table as TableIcon,
  Trash2,
  Underline,
  Undo,
  Unlink,
  X,
  ChevronUp,
  Copy,
} from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@repo/ui/dropdown-menu";
import { cn } from "@repo/ui/utils";
import { Toggle } from "./ui/toggle";
import { Separator } from "./ui/separator";
import { RICH_TEXT_COLORS, type RichTextColor, type RichTextLabels } from "./labels";
import type { RichTextVariant } from "./rich-text-types";
import { blockMenuItems } from "./extensions/slash-menu";
import type { RichTextFileUploader } from "./extensions/media";
import { getSearchState } from "./extensions/search-replace";

// ---------------------------------------------------------------------------
// State: read through useEditorState so the toolbar follows the cursor
// ---------------------------------------------------------------------------

export type BlockStyle =
  | "paragraph"
  | "heading1"
  | "heading2"
  | "heading3"
  | "blockquote"
  | "codeBlock";

export interface ToolbarState {
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  code: boolean;
  link: boolean;
  bulletList: boolean;
  orderedList: boolean;
  taskList: boolean;
  blockquote: boolean;
  table: boolean;
  align: "left" | "center" | "right";
  style: BlockStyle;
  textColor: RichTextColor | null;
  highlight: RichTextColor | "default" | null;
  canUndo: boolean;
  canRedo: boolean;
  editable: boolean;
}

function readState(editor: Editor): ToolbarState {
  const style: BlockStyle = editor.isActive("codeBlock")
    ? "codeBlock"
    : editor.isActive("heading", { level: 1 })
      ? "heading1"
      : editor.isActive("heading", { level: 2 })
        ? "heading2"
        : editor.isActive("heading", { level: 3 })
          ? "heading3"
          : editor.isActive("blockquote")
            ? "blockquote"
            : "paragraph";
  const align = editor.isActive({ textAlign: "center" })
    ? "center"
    : editor.isActive({ textAlign: "right" })
      ? "right"
      : "left";
  const highlight = editor.isActive("highlight")
    ? ((editor.getAttributes("highlight").color as RichTextColor | null) ?? "default")
    : null;
  return {
    bold: editor.isActive("bold"),
    italic: editor.isActive("italic"),
    underline: editor.isActive("underline"),
    strike: editor.isActive("strike"),
    code: editor.isActive("code"),
    link: editor.isActive("link"),
    bulletList: editor.isActive("bulletList"),
    orderedList: editor.isActive("orderedList"),
    taskList: editor.isActive("taskList"),
    blockquote: editor.isActive("blockquote"),
    table: editor.isActive("table"),
    align,
    style,
    textColor: (editor.getAttributes("textColor").color as RichTextColor | null) ?? null,
    highlight,
    canUndo: editor.can().undo(),
    canRedo: editor.can().redo(),
    editable: editor.isEditable,
  };
}

export function useToolbarState(editor: Editor): ToolbarState {
  return useEditorState({ editor, selector: ({ editor: e }) => readState(e as Editor) })!;
}

// ---------------------------------------------------------------------------
// Building blocks
// ---------------------------------------------------------------------------

interface ToolbarButtonProps {
  label: string;
  active?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}

export function ToolbarButton({ label, active, disabled, onClick, children }: ToolbarButtonProps) {
  return (
    <Toggle
      size="sm"
      pressed={Boolean(active)}
      onPressedChange={onClick}
      // Keep the text selection while clicking
      onMouseDown={(event) => event.preventDefault()}
      disabled={disabled}
      aria-label={label}
      title={label}
      className="h-7 min-w-7 px-1.5"
    >
      {children}
    </Toggle>
  );
}

function ToolbarSeparator() {
  return <Separator orientation="vertical" className="mx-0.5 h-5" />;
}

function MenuTrigger({
  label,
  active,
  children,
  wide,
}: {
  label: string;
  active?: boolean;
  children: ReactNode;
  wide?: boolean;
}) {
  return (
    <DropdownMenuTrigger
      aria-label={label}
      title={label}
      onMouseDown={(event) => event.preventDefault()}
      className={cn(
        "inline-flex h-7 items-center gap-1 rounded-md px-1.5 text-sm transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring data-[state=open]:bg-accent [&_svg]:size-4 [&_svg]:shrink-0",
        active && "bg-accent text-accent-foreground",
        wide && "min-w-[7.5rem] justify-between"
      )}
    >
      {children}
      <ChevronDown className="!size-3 opacity-60" />
    </DropdownMenuTrigger>
  );
}

/** Menu items must not steal the editor's selection before they act. */
function keepFocus(event: Event) {
  event.preventDefault();
}

// ---------------------------------------------------------------------------
// Menus
// ---------------------------------------------------------------------------

const STYLE_CLASSES: Record<BlockStyle, string> = {
  paragraph: "text-sm",
  heading1: "text-lg font-bold",
  heading2: "text-base font-semibold",
  heading3: "text-sm font-semibold",
  blockquote: "border-l-2 pl-2 italic",
  codeBlock: "font-mono text-xs",
};

/** Turns the selected lines (only those) into a style: text, heading, quote or code. */
export function applyBlockStyle(editor: Editor, style: BlockStyle) {
  const chain = editor.chain().focus().isolateSelection();
  if (style === "paragraph") {
    // Out of a quote or code block, back to plain text
    if (editor.isActive("codeBlock")) chain.toggleCodeBlock();
    else if (editor.isActive("blockquote")) chain.setParagraph().lift("blockquote");
    else chain.setParagraph();
  } else if (style === "blockquote") chain.toggleBlockquote();
  else if (style === "codeBlock") chain.toggleCodeBlock();
  else chain.setHeading({ level: Number(style.slice(-1)) as 1 | 2 | 3 });
  chain.run();
}

export function TextStyleMenu({
  editor,
  state,
  labels,
  compact,
}: {
  editor: Editor;
  state: ToolbarState;
  labels: RichTextLabels;
  compact?: boolean;
}) {
  const names: Record<BlockStyle, string> = {
    paragraph: labels.paragraph,
    heading1: labels.heading1,
    heading2: labels.heading2,
    heading3: labels.heading3,
    blockquote: labels.blockquote,
    codeBlock: labels.codeBlock,
  };
  const apply = (style: BlockStyle) => applyBlockStyle(editor, style);
  return (
    <DropdownMenu modal={false}>
      <MenuTrigger label={labels.textStyle} wide={!compact}>
        <span className="truncate text-xs">{names[state.style]}</span>
      </MenuTrigger>
      <DropdownMenuContent align="start" onCloseAutoFocus={keepFocus} className="w-52">
        {(Object.keys(names) as BlockStyle[]).map((style) => (
          <DropdownMenuItem
            key={style}
            onSelect={() => apply(style)}
            className={cn(state.style === style && "bg-accent/60")}
          >
            <span className={STYLE_CLASSES[style]}>{names[style]}</span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function ColorMenu({
  editor,
  state,
  labels,
}: {
  editor: Editor;
  state: ToolbarState;
  labels: RichTextLabels;
}) {
  return (
    <DropdownMenu modal={false}>
      <MenuTrigger label={labels.color} active={Boolean(state.textColor || state.highlight)}>
        <Baseline
          className={cn(state.textColor && "rt-swatch-text")}
          data-text-color={state.textColor ?? undefined}
        />
      </MenuTrigger>
      <DropdownMenuContent align="start" onCloseAutoFocus={keepFocus} className="w-56 p-2">
        <div className="px-1 pb-1 text-xs font-medium text-muted-foreground">
          {labels.textColor}
        </div>
        <div className="grid grid-cols-5 gap-1">
          <DropdownMenuItem
            title={labels.defaultColor}
            aria-label={labels.defaultColor}
            onSelect={() => editor.chain().focus().unsetTextColor().run()}
            className={cn(
              "flex h-8 items-center justify-center rounded border p-0 text-sm font-semibold",
              !state.textColor && "ring-2 ring-ring"
            )}
          >
            A
          </DropdownMenuItem>
          {RICH_TEXT_COLORS.map((color) => (
            <DropdownMenuItem
              key={color}
              title={labels.colors[color]}
              aria-label={labels.colors[color]}
              onSelect={() => editor.chain().focus().setTextColor(color).run()}
              className={cn(
                "flex h-8 items-center justify-center rounded border p-0 text-sm font-semibold",
                state.textColor === color && "ring-2 ring-ring"
              )}
            >
              <span data-text-color={color}>A</span>
            </DropdownMenuItem>
          ))}
        </div>
        <div className="px-1 pb-1 pt-2 text-xs font-medium text-muted-foreground">
          {labels.highlight}
        </div>
        <div className="grid grid-cols-5 gap-1">
          <DropdownMenuItem
            title={labels.noHighlight}
            aria-label={labels.noHighlight}
            onSelect={() => editor.chain().focus().unsetHighlight().run()}
            className={cn(
              "flex h-8 items-center justify-center rounded border p-0",
              !state.highlight && "ring-2 ring-ring"
            )}
          >
            <X className="h-3.5 w-3.5" />
          </DropdownMenuItem>
          {RICH_TEXT_COLORS.map((color) => (
            <DropdownMenuItem
              key={color}
              title={labels.colors[color]}
              aria-label={`${labels.highlight}: ${labels.colors[color]}`}
              onSelect={() => editor.chain().focus().setHighlight({ color }).run()}
              className={cn(
                "flex h-8 items-center justify-center rounded border p-0",
                state.highlight === color && "ring-2 ring-ring"
              )}
            >
              <mark data-color={color} className="rt-swatch">
                A
              </mark>
            </DropdownMenuItem>
          ))}
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function normalizeUrl(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return "";
  if (/^(https?:|mailto:|tel:|\/|#)/i.test(trimmed)) return trimmed;
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) return `mailto:${trimmed}`;
  return `https://${trimmed}`;
}

/** Adds, changes, opens or removes the link at the selection. */
export function LinkPopover({
  editor,
  state,
  labels,
}: {
  editor: Editor;
  state: ToolbarState;
  labels: RichTextLabels;
}) {
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  const onOpenChange = (next: boolean) => {
    if (next) setUrl((editor.getAttributes("link").href as string | undefined) ?? "");
    setOpen(next);
  };

  const apply = () => {
    const href = normalizeUrl(url);
    const chain = editor.chain().focus().extendMarkRange("link");
    if (!href) chain.unsetLink().run();
    else if (editor.state.selection.empty && !editor.isActive("link")) {
      chain
        .insertContent({
          type: "text",
          text: url.trim(),
          marks: [{ type: "link", attrs: { href } }],
        })
        .run();
    } else chain.setLink({ href }).run();
    setOpen(false);
  };

  return (
    <Popover.Root open={open} onOpenChange={onOpenChange}>
      <Popover.Trigger
        aria-label={labels.link}
        title={labels.link}
        onMouseDown={(event) => event.preventDefault()}
        className={cn(
          "inline-flex h-7 min-w-7 items-center justify-center rounded-md px-1.5 transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&_svg]:size-4",
          (state.link || open) && "bg-accent text-accent-foreground"
        )}
      >
        <LinkIcon />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="start"
          sideOffset={6}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            inputRef.current?.focus();
            inputRef.current?.select();
          }}
          className="z-[80] w-80 rounded-md border bg-popover p-2 text-popover-foreground shadow-md"
        >
          <form
            className="flex items-center gap-1"
            onSubmit={(event) => {
              event.preventDefault();
              apply();
            }}
          >
            <input
              ref={inputRef}
              value={url}
              onChange={(event) => setUrl(event.target.value)}
              placeholder={labels.linkPlaceholder}
              className="h-8 min-w-0 flex-1 rounded-md border border-input bg-background px-2 text-sm outline-none focus-visible:ring-1 focus-visible:ring-ring"
            />
            <button
              type="submit"
              className="h-8 rounded-md bg-primary px-2.5 text-xs font-medium text-primary-foreground hover:bg-primary/90"
            >
              {labels.linkApply}
            </button>
          </form>
          {state.link ? (
            <div className="mt-1.5 flex items-center gap-1 text-xs">
              <a
                href={normalizeUrl(url)}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 rounded px-1.5 py-1 hover:bg-muted"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                {labels.linkOpen}
              </a>
              <button
                type="button"
                onClick={() => {
                  editor.chain().focus().extendMarkRange("link").unsetLink().run();
                  setOpen(false);
                }}
                className="inline-flex items-center gap-1 rounded px-1.5 py-1 text-destructive hover:bg-muted"
              >
                <Unlink className="h-3.5 w-3.5" />
                {labels.linkRemove}
              </button>
            </div>
          ) : null}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

function AlignMenu({
  editor,
  state,
  labels,
}: {
  editor: Editor;
  state: ToolbarState;
  labels: RichTextLabels;
}) {
  const options = [
    { value: "left", label: labels.alignLeft, icon: <AlignLeft /> },
    { value: "center", label: labels.alignCenter, icon: <AlignCenter /> },
    { value: "right", label: labels.alignRight, icon: <AlignRight /> },
  ] as const;
  const current = options.find((o) => o.value === state.align) ?? options[0];
  return (
    <DropdownMenu modal={false}>
      <MenuTrigger label={labels.align} active={state.align !== "left"}>
        {current.icon}
      </MenuTrigger>
      <DropdownMenuContent align="start" onCloseAutoFocus={keepFocus}>
        {options.map((option) => (
          <DropdownMenuItem
            key={option.value}
            onSelect={() =>
              editor.chain().focus().isolateSelection().setTextAlign(option.value).run()
            }
            className={cn(state.align === option.value && "bg-accent/60")}
          >
            {option.icon}
            {option.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function InsertMenu({
  editor,
  labels,
  upload,
  onImageUrl,
}: {
  editor: Editor;
  labels: RichTextLabels;
  upload: RichTextFileUploader | null;
  onImageUrl: () => void;
}) {
  // Text styles and lists have their own buttons; this menu inserts the rest
  const skip = new Set([
    "paragraph",
    "heading1",
    "heading2",
    "heading3",
    "bulletList",
    "orderedList",
    "taskList",
  ]);
  const items = blockMenuItems(labels, upload).filter((item) => !skip.has(item.id));
  return (
    <DropdownMenu modal={false}>
      <MenuTrigger label={labels.insert}>
        <Plus />
      </MenuTrigger>
      <DropdownMenuContent align="start" onCloseAutoFocus={keepFocus} className="w-60">
        {items.map((item) => (
          <DropdownMenuItem key={item.id} onSelect={() => item.run(editor)}>
            {item.icon}
            {item.title}
          </DropdownMenuItem>
        ))}
        {!upload ? (
          <DropdownMenuItem onSelect={onImageUrl}>
            <ImageIcon className="h-4 w-4" />
            {labels.image}
          </DropdownMenuItem>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function TableMenu({ editor, labels }: { editor: Editor; labels: RichTextLabels }) {
  const run = (action: (chain: ReturnType<Editor["chain"]>) => ReturnType<Editor["chain"]>) =>
    action(editor.chain().focus()).run();
  return (
    <DropdownMenu modal={false}>
      <MenuTrigger label={labels.tableMenu} active>
        <TableIcon />
      </MenuTrigger>
      <DropdownMenuContent align="start" onCloseAutoFocus={keepFocus} className="w-52">
        <DropdownMenuItem onSelect={() => run((c) => c.addRowBefore())}>
          {labels.addRowBefore}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => run((c) => c.addRowAfter())}>
          {labels.addRowAfter}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => run((c) => c.addColumnBefore())}>
          {labels.addColumnBefore}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => run((c) => c.addColumnAfter())}>
          {labels.addColumnAfter}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => run((c) => c.toggleHeaderRow())}>
          {labels.toggleHeaderRow}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => run((c) => c.mergeOrSplit())}>
          {labels.mergeOrSplit}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => run((c) => c.deleteRow())} className="text-destructive">
          {labels.deleteRow}
        </DropdownMenuItem>
        <DropdownMenuItem
          onSelect={() => run((c) => c.deleteColumn())}
          className="text-destructive"
        >
          {labels.deleteColumn}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => run((c) => c.deleteTable())} className="text-destructive">
          <Trash2 className="h-4 w-4" />
          {labels.deleteTable}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Which groups no longer fit in the toolbar's row and moved into "More". */
interface Collapsed {
  /** Quote, indents and alignment */
  blocks: boolean;
  /** Undo, redo, strikethrough, inline code */
  extras: boolean;
  /** The three list buttons */
  lists: boolean;
}

/** Below these widths (px) of the toolbar a group moves into "More" instead of wrapping. */
const COLLAPSE_AT = { blocks: 780, extras: 630, lists: 500 } as const;

function useCollapsed(ref: React.RefObject<HTMLElement | null>): Collapsed {
  const [width, setWidth] = useState<number | null>(null);
  useEffect(() => {
    const element = ref.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setWidth(entry.contentRect.width);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);
  // Before the first measure (and in tests without layout) show everything
  if (width === null || width === 0) return { blocks: false, extras: false, lists: false };
  return {
    blocks: width < COLLAPSE_AT.blocks,
    extras: width < COLLAPSE_AT.extras,
    lists: width < COLLAPSE_AT.lists,
  };
}

function MoreItem({
  icon,
  label,
  active,
  disabled,
  onSelect,
}: {
  icon: ReactNode;
  label: string;
  active?: boolean;
  disabled?: boolean;
  onSelect: () => void;
}) {
  return (
    <DropdownMenuItem
      disabled={disabled}
      onSelect={onSelect}
      className={cn("[&_svg]:size-4", active && "bg-accent/60")}
    >
      {icon}
      {label}
    </DropdownMenuItem>
  );
}

function MoreMenu({
  editor,
  state,
  labels,
  collapsed,
  onSearch,
}: {
  editor: Editor;
  state: ToolbarState;
  labels: RichTextLabels;
  collapsed: Collapsed;
  onSearch: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const run =
    (command: (chain: ReturnType<Editor["chain"]>) => ReturnType<Editor["chain"]>) => () =>
      command(editor.chain().focus()).run();
  return (
    <DropdownMenu modal={false}>
      <MenuTrigger label={labels.more}>
        <MoreHorizontal />
      </MenuTrigger>
      <DropdownMenuContent align="end" onCloseAutoFocus={keepFocus} className="w-56">
        {collapsed.extras ? (
          <>
            <MoreItem
              icon={<Undo />}
              label={labels.undo}
              disabled={!state.canUndo}
              onSelect={run((c) => c.undo())}
            />
            <MoreItem
              icon={<Redo />}
              label={labels.redo}
              disabled={!state.canRedo}
              onSelect={run((c) => c.redo())}
            />
            <DropdownMenuSeparator />
            <MoreItem
              icon={<Strikethrough />}
              label={labels.strikethrough}
              active={state.strike}
              onSelect={run((c) => c.toggleStrike())}
            />
            <MoreItem
              icon={<Code />}
              label={labels.code}
              active={state.code}
              onSelect={run((c) => c.toggleCode())}
            />
            <DropdownMenuSeparator />
          </>
        ) : null}
        {collapsed.lists ? (
          <>
            <MoreItem
              icon={<List />}
              label={labels.bulletList}
              active={state.bulletList}
              onSelect={run((c) => c.isolateSelection().toggleBulletList())}
            />
            <MoreItem
              icon={<ListOrdered />}
              label={labels.orderedList}
              active={state.orderedList}
              onSelect={run((c) => c.isolateSelection().toggleOrderedList())}
            />
            <MoreItem
              icon={<ListChecks />}
              label={labels.taskList}
              active={state.taskList}
              onSelect={run((c) => c.isolateSelection().toggleTaskList())}
            />
            <DropdownMenuSeparator />
          </>
        ) : null}
        {collapsed.blocks ? (
          <>
            <MoreItem
              icon={<Quote />}
              label={labels.blockquote}
              active={state.blockquote}
              onSelect={run((c) => c.isolateSelection().toggleBlockquote())}
            />
            <MoreItem
              icon={<IndentDecrease />}
              label={labels.outdent}
              onSelect={run((c) => c.outdent())}
            />
            <MoreItem
              icon={<IndentIncrease />}
              label={labels.indent}
              onSelect={run((c) => c.indent())}
            />
            <MoreItem
              icon={<AlignLeft />}
              label={labels.alignLeft}
              active={state.align === "left"}
              onSelect={run((c) => c.isolateSelection().setTextAlign("left"))}
            />
            <MoreItem
              icon={<AlignCenter />}
              label={labels.alignCenter}
              active={state.align === "center"}
              onSelect={run((c) => c.isolateSelection().setTextAlign("center"))}
            />
            <MoreItem
              icon={<AlignRight />}
              label={labels.alignRight}
              active={state.align === "right"}
              onSelect={run((c) => c.isolateSelection().setTextAlign("right"))}
            />
            <DropdownMenuSeparator />
          </>
        ) : null}
        <DropdownMenuItem onSelect={onSearch}>
          <Search className="h-4 w-4" />
          {labels.searchReplace}
        </DropdownMenuItem>
        <DropdownMenuItem
          onSelect={(event) => {
            event.preventDefault();
            void navigator.clipboard?.writeText(editor.getMarkdown()).then(() => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            });
          }}
        >
          <Copy className="h-4 w-4" />
          {copied ? labels.markdownCopied : labels.copyMarkdown}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onSelect={() =>
            editor.chain().focus().unsetAllMarks().clearNodes().unsetTextAlign().run()
          }
        >
          <RemoveFormatting className="h-4 w-4" />
          {labels.clearFormatting}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function ImageUrlPopover({
  editor,
  labels,
  open,
  onOpenChange,
  children,
}: {
  editor: Editor;
  labels: RichTextLabels;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
}) {
  const [url, setUrl] = useState("");
  return (
    <Popover.Root open={open} onOpenChange={onOpenChange}>
      <Popover.Anchor asChild>{children}</Popover.Anchor>
      <Popover.Portal>
        <Popover.Content
          align="start"
          sideOffset={6}
          className="z-[80] w-80 rounded-md border bg-popover p-2 shadow-md"
        >
          <form
            className="flex items-center gap-1"
            onSubmit={(event) => {
              event.preventDefault();
              const src = normalizeUrl(url);
              if (/^https?:\/\//i.test(src) || src.startsWith("/")) {
                editor.chain().focus().setImage({ src }).run();
              }
              setUrl("");
              onOpenChange(false);
            }}
          >
            <input
              autoFocus
              value={url}
              onChange={(event) => setUrl(event.target.value)}
              placeholder={labels.imageUrlPlaceholder}
              className="h-8 min-w-0 flex-1 rounded-md border border-input bg-background px-2 text-sm outline-none focus-visible:ring-1 focus-visible:ring-ring"
            />
            <button
              type="submit"
              className="h-8 rounded-md bg-primary px-2.5 text-xs font-medium text-primary-foreground"
            >
              {labels.linkApply}
            </button>
          </form>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

// ---------------------------------------------------------------------------
// Find and replace panel
// ---------------------------------------------------------------------------

function SearchPanel({
  editor,
  labels,
  onClose,
}: {
  editor: Editor;
  labels: RichTextLabels;
  onClose: () => void;
}) {
  const [term, setTerm] = useState(() => getSearchState(editor).term);
  const [replacement, setReplacement] = useState(() => getSearchState(editor).replacement);
  const info = useEditorState({
    editor,
    selector: ({ editor: e }) => {
      const s = getSearchState(e as Editor);
      return { total: s.results.length, index: s.index, version: s.version };
    },
  })!;
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
    return () => {
      if (!editor.isDestroyed) editor.commands.clearSearch();
    };
  }, [editor]);

  const fieldClass =
    "h-7 min-w-0 flex-1 rounded-md border border-input bg-background px-2 text-xs outline-none focus-visible:ring-1 focus-visible:ring-ring";
  const buttonClass =
    "inline-flex h-7 items-center justify-center rounded-md px-2 text-xs hover:bg-muted disabled:opacity-50 [&_svg]:size-3.5";

  return (
    <div
      className="flex flex-wrap items-center gap-1 border-t border-input px-2 py-1.5"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          onClose();
          editor.commands.focus();
        }
      }}
    >
      <input
        ref={inputRef}
        value={term}
        placeholder={labels.searchPlaceholder}
        aria-label={labels.searchPlaceholder}
        onChange={(event) => {
          setTerm(event.target.value);
          editor.commands.setSearchTerm(event.target.value);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            if (event.shiftKey) editor.commands.previousSearchResult();
            else editor.commands.nextSearchResult();
          }
        }}
        className={fieldClass}
      />
      <span className="w-14 shrink-0 text-center text-xs text-muted-foreground">
        {term
          ? info.total
            ? labels.matchPosition(info.index + 1, info.total)
            : labels.noMatches
          : ""}
      </span>
      <button
        type="button"
        className={buttonClass}
        aria-label={labels.previousMatch}
        title={labels.previousMatch}
        disabled={!info.total}
        onClick={() => editor.commands.previousSearchResult()}
      >
        <ChevronUp />
      </button>
      <button
        type="button"
        className={buttonClass}
        aria-label={labels.nextMatch}
        title={labels.nextMatch}
        disabled={!info.total}
        onClick={() => editor.commands.nextSearchResult()}
      >
        <ChevronDown />
      </button>
      <input
        value={replacement}
        placeholder={labels.replacePlaceholder}
        aria-label={labels.replacePlaceholder}
        onChange={(event) => {
          setReplacement(event.target.value);
          editor.commands.setReplaceTerm(event.target.value);
        }}
        className={fieldClass}
      />
      <button
        type="button"
        className={buttonClass}
        disabled={!info.total}
        onClick={() => editor.commands.replaceCurrent()}
      >
        {labels.replace}
      </button>
      <button
        type="button"
        className={buttonClass}
        disabled={!info.total}
        onClick={() => editor.commands.replaceAll()}
      >
        {labels.replaceAll}
      </button>
      <button
        type="button"
        className={buttonClass}
        aria-label={labels.close}
        title={labels.close}
        onClick={() => {
          onClose();
          editor.commands.focus();
        }}
      >
        <X />
      </button>
    </div>
  );
}

// ---------------------------------------------------------------------------
// The toolbar
// ---------------------------------------------------------------------------

interface RichTextToolbarProps {
  editor: Editor;
  labels: RichTextLabels;
  variant?: RichTextVariant;
  disabled?: boolean;
  upload?: RichTextFileUploader | null;
  /** Stays at the top of the scrolling area (see RichTextEditorFieldProps.stickyToolbar). */
  sticky?: boolean;
  className?: string;
}

/**
 * The same tools in every editor: undo, text style, marks, colour, lists,
 * quote, indent, alignment, link, insert (tables, code, callouts, sections,
 * images, contents), the table menu inside a table, and more (find and
 * replace, Markdown, clear formatting).
 */
export function RichTextToolbar({
  editor,
  labels,
  variant = "field",
  disabled,
  upload = null,
  sticky,
  className,
}: RichTextToolbarProps) {
  const state = useToolbarState(editor);
  const [searchOpen, setSearchOpen] = useState(false);
  const [imageUrlOpen, setImageUrlOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const collapsed = useCollapsed(rootRef);

  // Ctrl/Cmd+F in the text opens the panel (see SearchReplace)
  useEffect(() => {
    const dom = editor.view.dom;
    const open = (event: Event) => {
      event.preventDefault();
      setSearchOpen(true);
    };
    dom.addEventListener("rt-open-search", open);
    return () => dom.removeEventListener("rt-open-search", open);
  }, [editor]);

  const mark = (name: "bold" | "italic" | "underline" | "strike" | "code") => () => {
    const chain = editor.chain().focus();
    if (name === "bold") chain.toggleBold();
    if (name === "italic") chain.toggleItalic();
    if (name === "underline") chain.toggleUnderline();
    if (name === "strike") chain.toggleStrike();
    if (name === "code") chain.toggleCode();
    chain.run();
  };

  return (
    <div
      ref={rootRef}
      role="toolbar"
      aria-label={labels.formatting}
      className={cn(
        "rounded-t-md border-b border-input bg-muted/40",
        sticky && "sticky top-[var(--rich-text-toolbar-top,0px)] z-10 bg-muted",
        (disabled || !state.editable) && "pointer-events-none opacity-50",
        className
      )}
      data-variant={variant}
    >
      <div
        className={cn(
          "flex flex-wrap items-center gap-0.5 py-1",
          collapsed.lists ? "px-1" : "px-1.5"
        )}
      >
        {collapsed.extras ? null : (
          <>
            <ToolbarButton
              label={labels.undo}
              disabled={!state.canUndo}
              onClick={() => editor.chain().focus().undo().run()}
            >
              <Undo />
            </ToolbarButton>
            <ToolbarButton
              label={labels.redo}
              disabled={!state.canRedo}
              onClick={() => editor.chain().focus().redo().run()}
            >
              <Redo />
            </ToolbarButton>
            <ToolbarSeparator />
          </>
        )}
        <TextStyleMenu
          editor={editor}
          state={state}
          labels={labels}
          compact={variant === "chat" || variant === "comment" || collapsed.lists}
        />
        {collapsed.lists ? null : <ToolbarSeparator />}
        <ToolbarButton label={labels.bold} active={state.bold} onClick={mark("bold")}>
          <Bold />
        </ToolbarButton>
        <ToolbarButton label={labels.italic} active={state.italic} onClick={mark("italic")}>
          <Italic />
        </ToolbarButton>
        <ToolbarButton
          label={labels.underline}
          active={state.underline}
          onClick={mark("underline")}
        >
          <Underline />
        </ToolbarButton>
        {collapsed.extras ? null : (
          <>
            <ToolbarButton
              label={labels.strikethrough}
              active={state.strike}
              onClick={mark("strike")}
            >
              <Strikethrough />
            </ToolbarButton>
            <ToolbarButton label={labels.code} active={state.code} onClick={mark("code")}>
              <Code />
            </ToolbarButton>
          </>
        )}
        <ColorMenu editor={editor} state={state} labels={labels} />
        {collapsed.lists ? null : (
          <>
            <ToolbarSeparator />
            <ToolbarButton
              label={labels.bulletList}
              active={state.bulletList}
              onClick={() => editor.chain().focus().isolateSelection().toggleBulletList().run()}
            >
              <List />
            </ToolbarButton>
            <ToolbarButton
              label={labels.orderedList}
              active={state.orderedList}
              onClick={() => editor.chain().focus().isolateSelection().toggleOrderedList().run()}
            >
              <ListOrdered />
            </ToolbarButton>
            <ToolbarButton
              label={labels.taskList}
              active={state.taskList}
              onClick={() => editor.chain().focus().isolateSelection().toggleTaskList().run()}
            >
              <ListChecks />
            </ToolbarButton>
          </>
        )}
        {collapsed.blocks ? null : (
          <>
            <ToolbarButton
              label={labels.blockquote}
              active={state.blockquote}
              onClick={() => editor.chain().focus().isolateSelection().toggleBlockquote().run()}
            >
              <Quote />
            </ToolbarButton>
            <ToolbarButton
              label={labels.outdent}
              onClick={() => editor.chain().focus().outdent().run()}
            >
              <IndentDecrease />
            </ToolbarButton>
            <ToolbarButton
              label={labels.indent}
              onClick={() => editor.chain().focus().indent().run()}
            >
              <IndentIncrease />
            </ToolbarButton>
            <AlignMenu editor={editor} state={state} labels={labels} />
          </>
        )}
        {collapsed.lists ? null : <ToolbarSeparator />}
        <LinkPopover editor={editor} state={state} labels={labels} />
        <ImageUrlPopover
          editor={editor}
          labels={labels}
          open={imageUrlOpen}
          onOpenChange={setImageUrlOpen}
        >
          <span className="inline-flex">
            <InsertMenu
              editor={editor}
              labels={labels}
              upload={upload}
              onImageUrl={() => setImageUrlOpen(true)}
            />
          </span>
        </ImageUrlPopover>
        {state.table ? <TableMenu editor={editor} labels={labels} /> : null}
        <MoreMenu
          editor={editor}
          state={state}
          labels={labels}
          collapsed={collapsed}
          onSearch={() => setSearchOpen(true)}
        />
      </div>
      {searchOpen ? (
        <SearchPanel editor={editor} labels={labels} onClose={() => setSearchOpen(false)} />
      ) : null}
    </div>
  );
}
