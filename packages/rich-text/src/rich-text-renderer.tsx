import { Fragment, createElement, type CSSProperties, type ReactNode } from "react";
import type { JSONContent } from "@tiptap/core";
import { cn } from "@repo/ui/utils";
import {
  collectHeadings,
  compactRichText,
  extractPlainText,
  isRichTextEmpty,
  type RichTextHeading,
} from "./rich-text-utils";
import type { RichTextRendererProps } from "./rich-text-types";
import { mentionFromAttrs, mentionText } from "./mention/mention-utils";
import type { MentionItem } from "./mention/mention-types";
import { lowlight } from "./code-highlight";
import { RICH_TEXT_COLORS, CALLOUT_VARIANTS } from "./labels";

type RenderMention = ((mention: MentionItem) => ReactNode) | undefined;

interface RenderContext {
  renderMention: RenderMention;
  headings: RichTextHeading[];
  /** Index of the next heading with text (ids are given in order) */
  headingIndex: number;
}

function safeHref(value: string | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (trimmed.startsWith("/") || trimmed.startsWith("#")) return trimmed;

  try {
    const url = new URL(trimmed);
    return ["http:", "https:", "mailto:", "tel:"].includes(url.protocol) ? trimmed : null;
  } catch {
    return null;
  }
}

function safeImageSrc(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed.startsWith("/") && !trimmed.startsWith("//")) return trimmed;
  try {
    const url = new URL(trimmed);
    return url.protocol === "https:" || url.protocol === "http:" ? trimmed : null;
  } catch {
    return null;
  }
}

function paletteColor(value: unknown): string | undefined {
  return typeof value === "string" && (RICH_TEXT_COLORS as string[]).includes(value)
    ? value
    : undefined;
}

function applyMarks(text: string, marks: JSONContent[] | undefined): ReactNode {
  if (!marks?.length) return text;
  return marks.reduce<ReactNode>((node, mark) => {
    switch (mark.type) {
      case "bold":
        return <strong>{node}</strong>;
      case "italic":
        return <em>{node}</em>;
      case "underline":
        return <u>{node}</u>;
      case "strike":
        return <s>{node}</s>;
      case "code":
        return <code>{node}</code>;
      case "highlight":
        return <mark data-color={paletteColor(mark.attrs?.color)}>{node}</mark>;
      case "textColor": {
        const color = paletteColor(mark.attrs?.color);
        return color ? <span data-text-color={color}>{node}</span> : node;
      }
      case "link": {
        const href = safeHref(mark.attrs?.href as string | undefined);
        if (!href) return node;
        const internal = href.startsWith("#");
        return (
          <a href={href} {...(internal ? {} : { target: "_blank", rel: "noopener noreferrer" })}>
            {node}
          </a>
        );
      }
      default:
        return node;
    }
  }, text as ReactNode);
}

interface HastNode {
  type: string;
  value?: string;
  tagName?: string;
  properties?: { className?: string[] | string };
  children?: HastNode[];
}

function renderHast(nodes: HastNode[] | undefined): ReactNode {
  return nodes?.map((node, i) => {
    if (node.type === "text") return <Fragment key={i}>{node.value}</Fragment>;
    if (node.type === "element") {
      const className = node.properties?.className;
      return (
        <span key={i} className={Array.isArray(className) ? className.join(" ") : className}>
          {renderHast(node.children)}
        </span>
      );
    }
    return null;
  });
}

function highlightCode(code: string, language: unknown): ReactNode {
  try {
    const tree =
      typeof language === "string" && lowlight.registered(language)
        ? lowlight.highlight(language, code)
        : lowlight.highlightAuto(code);
    return renderHast(tree.children as HastNode[]);
  } catch {
    return code;
  }
}

function blockAttrs(node: JSONContent): { style?: CSSProperties; "data-indent"?: number } {
  const attrs = (node.attrs ?? {}) as Record<string, unknown>;
  const textAlign = attrs.textAlign as CSSProperties["textAlign"] | undefined;
  const indent =
    typeof attrs.indent === "number" && attrs.indent > 0 ? Math.min(attrs.indent, 8) : 0;
  return {
    ...(textAlign && textAlign !== "left" ? { style: { textAlign } } : {}),
    ...(indent ? { "data-indent": indent } : {}),
  };
}

function renderNode(node: JSONContent, index: number, ctx: RenderContext): ReactNode {
  const renderChildren = () => node.content?.map((child, i) => renderNode(child, i, ctx));
  const attrs = (node.attrs ?? {}) as Record<string, unknown>;

  switch (node.type) {
    case "doc":
      return <Fragment key={index}>{renderChildren()}</Fragment>;

    case "paragraph": {
      const children = renderChildren();
      return (
        <p key={index} {...blockAttrs(node)}>
          {children?.length ? children : null}
        </p>
      );
    }

    case "heading": {
      const level = Math.min(Math.max(Number(attrs.level ?? 1), 1), 4);
      const hasText = extractPlainText({ type: "doc", content: [node] }).length > 0;
      const id = hasText ? ctx.headings[ctx.headingIndex++]?.id : undefined;
      return createElement(`h${level}`, { key: index, id, ...blockAttrs(node) }, renderChildren());
    }

    case "text":
      return <Fragment key={index}>{applyMarks(node.text ?? "", node.marks)}</Fragment>;

    case "bulletList":
      return <ul key={index}>{renderChildren()}</ul>;

    case "orderedList": {
      const start = typeof attrs.start === "number" && attrs.start !== 1 ? attrs.start : undefined;
      return (
        <ol key={index} start={start}>
          {renderChildren()}
        </ol>
      );
    }

    case "listItem":
      return <li key={index}>{renderChildren()}</li>;

    case "blockquote":
      return <blockquote key={index}>{renderChildren()}</blockquote>;

    case "codeBlock": {
      const code = (node.content ?? []).map((child) => child.text ?? "").join("");
      return (
        <pre key={index}>
          <code className="hljs">{highlightCode(code, attrs.language)}</code>
        </pre>
      );
    }

    case "hardBreak":
      return <br key={index} />;

    case "mention": {
      const mention = mentionFromAttrs(attrs);
      if (!mention) return null;
      return (
        <Fragment key={index}>
          {ctx.renderMention ? (
            ctx.renderMention(mention)
          ) : (
            <span className="rounded bg-primary/10 px-1 py-px font-medium text-primary">
              {mentionText(mention)}
            </span>
          )}
        </Fragment>
      );
    }

    case "taskList":
      return (
        <ul key={index} data-type="taskList">
          {renderChildren()}
        </ul>
      );

    case "taskItem": {
      const checked = Boolean(attrs.checked);
      return (
        <li key={index} data-checked={checked}>
          <label>
            <input type="checkbox" checked={checked} readOnly disabled aria-hidden="true" />
          </label>
          <div>{renderChildren()}</div>
        </li>
      );
    }

    case "table":
      return (
        <div key={index} className="rt-table-wrapper">
          <table>
            <tbody>{renderChildren()}</tbody>
          </table>
        </div>
      );

    case "tableRow":
      return <tr key={index}>{renderChildren()}</tr>;

    case "tableHeader":
    case "tableCell": {
      const Cell = node.type === "tableHeader" ? "th" : "td";
      return (
        <Cell
          key={index}
          colSpan={
            typeof attrs.colspan === "number" && attrs.colspan > 1 ? attrs.colspan : undefined
          }
          rowSpan={
            typeof attrs.rowspan === "number" && attrs.rowspan > 1 ? attrs.rowspan : undefined
          }
        >
          {renderChildren()}
        </Cell>
      );
    }

    case "horizontalRule":
      return <hr key={index} />;

    case "callout": {
      const variant = (CALLOUT_VARIANTS as string[]).includes(String(attrs.variant))
        ? String(attrs.variant)
        : "info";
      return (
        <div key={index} className="rt-callout" data-callout={variant}>
          {renderChildren()}
        </div>
      );
    }

    case "details":
      return (
        <details key={index} className="rt-details" open={Boolean(attrs.open)}>
          {renderChildren()}
        </details>
      );

    case "detailsSummary":
      return <summary key={index}>{renderChildren()}</summary>;

    case "detailsContent":
      return (
        <div key={index} data-type="detailsContent">
          {renderChildren()}
        </div>
      );

    case "tableOfContents": {
      if (!ctx.headings.length) return null;
      const minLevel = Math.min(...ctx.headings.map((h) => h.level));
      return (
        <nav key={index} className="rt-toc" data-toc="">
          <ul>
            {ctx.headings.map((heading) => (
              <li key={heading.id} data-level={heading.level - minLevel + 1}>
                <a href={`#${heading.id}`}>{heading.text}</a>
              </li>
            ))}
          </ul>
        </nav>
      );
    }

    case "image": {
      const src = safeImageSrc(attrs.src);
      if (!src) return null;
      const alt = typeof attrs.alt === "string" ? attrs.alt : "";
      return (
        // Images come from the app's own storage route or the web; sizes are unknown
        <img
          key={index}
          src={src}
          alt={alt}
          title={typeof attrs.title === "string" ? attrs.title : undefined}
          loading="lazy"
        />
      );
    }

    default:
      return null;
  }
}

/**
 * Saved rich text, drawn from its JSON (no HTML is injected). Uses the same
 * stylesheet as the editor (rich-text.css), so it looks as it did while typed.
 */
export function RichTextRenderer({
  value,
  className,
  prose = true,
  emptyText,
  renderMention,
}: RichTextRendererProps) {
  if (isRichTextEmpty(value)) {
    if (!emptyText) return null;
    return <p className={cn("text-muted-foreground text-sm", className)}>{emptyText}</p>;
  }

  // Documents saved before blank-line spam was cleaned on save are cleaned here
  const doc = compactRichText(value!);
  const ctx: RenderContext = { renderMention, headings: collectHeadings(doc), headingIndex: 0 };
  const nodes = doc.content?.map((node, i) => renderNode(node, i, ctx));

  return (
    <div className={cn("rt-content text-sm", !prose && "[--rt-gap:0px]", className)}>{nodes}</div>
  );
}
