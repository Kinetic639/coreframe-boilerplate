"use client";

import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Gamepad2 } from "lucide-react";
import type {
  SlashCommandItem,
  SuggestionListHandle,
  SuggestionListProps,
} from "@repo/rich-text/command";
import { cn } from "@/lib/utils";
import { matchCommands } from "./chat-commands";
import { useCommandScope } from "./command-scope";

/**
 * The "/" list of the message box: commands of this person whose name or
 * alias starts with the typed text. Closes itself when nothing matches (the
 * text is then an ordinary message).
 */
export const CommandSuggestionList = forwardRef<
  SuggestionListHandle,
  SuggestionListProps<SlashCommandItem>
>(function CommandSuggestionList({ query, onSelect, onClose }, ref) {
  const t = useTranslations("chat.commands");
  const commands = useCommandScope();
  const rows = useMemo(() => matchCommands(commands, query), [commands, query]);
  const [active, setActive] = useState(0);
  useEffect(() => setActive(0), [query]);

  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);
  useEffect(() => {
    if (rows.length === 0) onCloseRef.current();
  }, [rows.length]);

  useImperativeHandle(ref, () => ({
    onKeyDown: (event) => {
      if (rows.length === 0) return false;
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        const step = event.key === "ArrowDown" ? 1 : -1;
        setActive((active + step + rows.length) % rows.length);
        return true;
      }
      if (event.key === "Enter" || event.key === "Tab") {
        const row = rows[active] ?? rows[0];
        if (row) onSelect({ id: row.name });
        return true;
      }
      return false;
    },
  }));

  if (rows.length === 0) return null;

  return (
    <div
      role="listbox"
      aria-label={t("title")}
      className="flex w-[280px] max-w-[calc(100vw-16px)] flex-col overflow-hidden rounded-md border bg-popover py-0.5 text-popover-foreground shadow-md"
      data-testid="command-list"
      // Clicking the list must not take the focus (and the selection) from the editor
      onMouseDown={(event) => event.preventDefault()}
    >
      {rows.map((command, index) => (
        <button
          key={command.name}
          type="button"
          role="option"
          aria-selected={index === active}
          data-active={index === active ? "true" : "false"}
          onMouseEnter={() => setActive(index)}
          onClick={() => onSelect({ id: command.name })}
          className={cn(
            "flex w-full min-w-0 items-center gap-2 px-2 py-1 text-left text-xs",
            index === active && "bg-muted"
          )}
        >
          <Gamepad2 className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          <span className="shrink-0 font-mono font-medium">/{command.name}</span>
          <span className="min-w-0 flex-1 truncate text-[11px] text-muted-foreground">
            {t(command.descriptionKey)}
          </span>
        </button>
      ))}
    </div>
  );
});
