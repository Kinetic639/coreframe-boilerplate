"use client";

import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { cn } from "@repo/ui/utils";
import type { SuggestionListHandle } from "../suggestion-popup";

export interface MenuListItem {
  id: string;
  title: string;
  hint?: string;
  icon?: ReactNode;
}

interface MenuListProps {
  items: MenuListItem[];
  onPick: (item: MenuListItem) => void;
  emptyText?: string;
  /** Emoji: a compact grid row instead of a list with icons */
  dense?: boolean;
}

/** Keyboard-driven popup list ("/" blocks, ":" emoji): arrows, Enter or Tab picks. */
export const MenuList = forwardRef<SuggestionListHandle, MenuListProps>(function MenuList(
  { items, onPick, emptyText, dense = false },
  ref
) {
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => setActive(0), [items]);

  useEffect(() => {
    listRef.current
      ?.querySelector<HTMLElement>(`[data-index="${active}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [active]);

  useImperativeHandle(
    ref,
    () => ({
      onKeyDown: (event) => {
        if (!items.length) return false;
        if (event.key === "ArrowDown") {
          setActive((i) => (i + 1) % items.length);
          return true;
        }
        if (event.key === "ArrowUp") {
          setActive((i) => (i - 1 + items.length) % items.length);
          return true;
        }
        if (event.key === "Enter" || event.key === "Tab") {
          const item = items[active];
          if (item) onPick(item);
          return true;
        }
        return false;
      },
    }),
    [items, active, onPick]
  );

  if (!items.length) {
    if (!emptyText) return null;
    return (
      <div className="rounded-md border bg-popover px-3 py-2 text-xs text-muted-foreground shadow-md">
        {emptyText}
      </div>
    );
  }

  return (
    <div
      ref={listRef}
      role="listbox"
      className={cn(
        "max-h-72 overflow-y-auto rounded-md border bg-popover p-1 text-popover-foreground shadow-md",
        dense ? "w-56" : "w-64"
      )}
    >
      {items.map((item, index) => (
        <button
          key={item.id}
          type="button"
          role="option"
          aria-selected={index === active}
          data-index={index}
          onMouseDown={(event) => event.preventDefault()}
          onMouseEnter={() => setActive(index)}
          onClick={() => onPick(item)}
          className={cn(
            "flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-sm",
            index === active && "bg-accent text-accent-foreground"
          )}
        >
          {item.icon ? (
            <span
              className={cn(
                "flex shrink-0 items-center justify-center",
                dense ? "w-5 text-base" : "h-7 w-7 rounded border bg-background"
              )}
            >
              {item.icon}
            </span>
          ) : null}
          <span className="min-w-0 flex-1 truncate">{item.title}</span>
          {item.hint ? (
            <span className="shrink-0 text-xs text-muted-foreground">{item.hint}</span>
          ) : null}
        </button>
      ))}
    </div>
  );
});
