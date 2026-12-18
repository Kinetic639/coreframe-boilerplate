import type { CSSProperties } from "react";
/**
 * How a note looks: its icon and colour. Pure, shared by the server (validation
 * of saved presets) and every place that draws a note (list, editor, Start).
 */

export const HEX_COLOR_RE = /^#[0-9A-F]{6}$/i;

/** Colour swatches of the look picker: hues in two shades, then neutrals. */
export const NOTE_SWATCHES = [
  "#EF4444",
  "#F97316",
  "#F59E0B",
  "#EAB308",
  "#84CC16",
  "#22C55E",
  "#10B981",
  "#14B8A6",
  "#06B6D4",
  "#0EA5E9",
  "#3B82F6",
  "#6366F1",
  "#8B5CF6",
  "#A855F7",
  "#D946EF",
  "#EC4899",
  "#F43F5E",
  "#B91C1C",
  "#C2410C",
  "#A16207",
  "#4D7C0F",
  "#15803D",
  "#0F766E",
  "#0369A1",
  "#1D4ED8",
  "#4338CA",
  "#6D28D9",
  "#A21CAF",
  "#BE185D",
  "#78716C",
  "#64748B",
  "#334155",
] as const;

export interface NoteLook {
  icon: string;
  color: string;
}

/** Ready looks; `key` names its label (modules.planning.notes.look.presets.<key>). */
export const NOTE_LOOK_PRESETS: readonly ({ key: string } & NoteLook)[] = [
  { key: "info", icon: "Info", color: "#3B82F6" },
  { key: "warning", icon: "AlertTriangle", color: "#F59E0B" },
  { key: "important", icon: "AlertOctagon", color: "#EF4444" },
  { key: "success", icon: "CheckCircle2", color: "#22C55E" },
  { key: "idea", icon: "Lightbulb", color: "#EAB308" },
  { key: "question", icon: "HelpCircle", color: "#8B5CF6" },
  { key: "reminder", icon: "Bell", color: "#F97316" },
  { key: "tip", icon: "Sparkles", color: "#06B6D4" },
  { key: "pinned", icon: "Megaphone", color: "#EC4899" },
  { key: "procedure", icon: "ListChecks", color: "#14B8A6" },
  { key: "security", icon: "ShieldAlert", color: "#B91C1C" },
  { key: "plain", icon: "StickyNote", color: "#64748B" },
];

/** The look an "important" note has when it has no look of its own. */
export const IMPORTANT_LOOK: NoteLook = { icon: "AlertTriangle", color: "#F59E0B" };

/**
 * The look a note is drawn with: its own icon and colour (either may be set
 * alone), else the "important" look, else none.
 */
export function noteLook(note: {
  icon: string | null;
  color: string | null;
  isImportant: boolean;
}): NoteLook | null {
  if (note.icon || note.color) {
    return {
      icon: note.icon ?? (note.isImportant ? IMPORTANT_LOOK.icon : "StickyNote"),
      color: note.color ?? (note.isImportant ? IMPORTANT_LOOK.color : "#64748B"),
    };
  }
  return note.isImportant ? IMPORTANT_LOOK : null;
}

/** A task's look: none until it has its own icon or colour (either may be set alone). */
export function taskLook(task: { icon: string | null; color: string | null }): NoteLook | null {
  if (!task.icon && !task.color) return null;
  return { icon: task.icon ?? "CheckSquare", color: task.color ?? "#64748B" };
}

/** `#abc` / `abc123` / `#ABC123` → `#AABBCC`; null when it is not a colour. */
export function normalizeHex(value: string): string | null {
  const raw = value.trim().replace(/^#/, "");
  const full = /^[0-9a-f]{3}$/i.test(raw)
    ? raw
        .split("")
        .map((ch) => ch + ch)
        .join("")
    : raw;
  return /^[0-9a-f]{6}$/i.test(full) ? `#${full.toUpperCase()}` : null;
}

/**
 * A title that takes the look's colour on hover: put the style on the title and
 * `LOOK_HOVER_TEXT` (or `LOOK_GROUP_HOVER_TEXT` under a `group/look`) in its class.
 */
export function lookHoverStyle(look: NoteLook | null): CSSProperties | undefined {
  return look ? ({ "--look-color": look.color } as CSSProperties) : undefined;
}
export const LOOK_HOVER_TEXT = "hover:text-[var(--look-color)]";
export const LOOK_GROUP_HOVER_TEXT = "group-hover/look:text-[var(--look-color)]";

/** The coloured left edge of a card or row; it thickens when its `group` is hovered. */
export const LOOK_EDGE =
  "pointer-events-none absolute inset-y-0 left-0 w-px motion-safe:transition-[width] motion-safe:duration-200 motion-safe:ease-out group-hover:w-[3px]";

/** The accent a note's look gives a card or row (its left edge). */
export function lookAccent(look: NoteLook | null): CSSProperties | undefined {
  return look ? { background: look.color } : undefined;
}
