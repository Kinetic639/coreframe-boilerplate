import type { CalendarView } from "./scheduler-types";

export type SchedulerShortcutAction =
  | { type: "navigate"; direction: "prev" | "next" | "today" }
  | { type: "view"; view: Exclude<CalendarView, "timeline"> };

/** The key that switches to each view (shown in the view buttons' tooltips). */
export const VIEW_SHORTCUT_KEYS: Record<Exclude<CalendarView, "timeline">, string> = {
  year: "Y",
  month: "M",
  week: "W",
  day: "D",
  list: "L",
  team: "Z",
};

const VIEW_BY_KEY = Object.fromEntries(
  Object.entries(VIEW_SHORTCUT_KEYS).map(([view, key]) => [key.toLowerCase(), view])
) as Record<string, Exclude<CalendarView, "timeline">>;

/** Typing in a field, or a key with a modifier, is never a calendar shortcut. */
function isTypingTarget(target: EventTarget | null): boolean {
  if (!target || typeof (target as HTMLElement).closest !== "function") return false;
  const element = target as HTMLElement;
  if (element.isContentEditable) return true;
  return Boolean(
    element.closest(
      "input, textarea, select, [contenteditable='true'], [role='dialog'], [role='menu'], [role='listbox']"
    )
  );
}

/**
 * The calendar action for a key press, as in Google Calendar: T today, J/K or
 * the arrows to move, and a letter per view. null when the key is not one.
 */
export function shortcutForKey(
  event: Pick<KeyboardEvent, "key" | "altKey" | "ctrlKey" | "metaKey" | "target">,
  options: { hasTeamView: boolean }
): SchedulerShortcutAction | null {
  if (event.altKey || event.ctrlKey || event.metaKey) return null;
  if (isTypingTarget(event.target)) return null;
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
  switch (key) {
    case "t":
      return { type: "navigate", direction: "today" };
    case "j":
    case "n":
    case "ArrowRight":
      return { type: "navigate", direction: "next" };
    case "k":
    case "p":
    case "ArrowLeft":
      return { type: "navigate", direction: "prev" };
    default: {
      const view = VIEW_BY_KEY[key];
      if (!view) return null;
      if (view === "team" && !options.hasTeamView) return null;
      return { type: "view", view };
    }
  }
}
