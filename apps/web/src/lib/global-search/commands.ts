import { matchCommands, type ChatCommand } from "@/components/v2/messages/commands/chat-commands";

/** Typed first, a command of the chat ("/gra", "/lancuch") runs from Ctrl+K too */
export const COMMAND_PREFIX = "/";
/** Row id of a command in the palette */
export const COMMAND_ITEM_PREFIX = "cmd:";

export function commandItemId(command: ChatCommand): string {
  return `${COMMAND_ITEM_PREFIX}${command.name}`;
}

/**
 * Commands a palette query stands for: only a query that starts with "/", and
 * only commands whose name or alias starts with the text after it, as in the
 * message box. None: the query is an ordinary search.
 */
export function matchPaletteCommands(commands: ChatCommand[], query: string): ChatCommand[] {
  const trimmed = query.trim();
  if (!trimmed.startsWith(COMMAND_PREFIX)) return [];
  return matchCommands(commands, trimmed.slice(COMMAND_PREFIX.length));
}
