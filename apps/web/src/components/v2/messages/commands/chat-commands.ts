import type { GamesView } from "@/lib/stores/v2/games-window-store";

/**
 * What a command can reach when it runs: from a conversation's message box,
 * or from Ctrl+K (no conversation there)
 */
export interface ChatCommandContext {
  conversationId: string | null;
  openGames: (view: GamesView) => void;
  /** Opens the duel settings in this conversation's window */
  openDuel?: () => void;
}

/** What decides whether a command is offered at all */
export interface ChatCommandAvailability {
  games: boolean;
  /** A conversation of exactly two people (a duel needs one) */
  duel?: boolean;
}

/**
 * One "/" command of the message box. Commands never become messages: the
 * box is cleared and `run` acts in the app. Text after "/" that is not a
 * command is sent as usual.
 */
export interface ChatCommand {
  /** Typed after "/", e.g. "gra" */
  name: string;
  /** Other names that run the same command ("play") */
  aliases: string[];
  /** Key under chat.commands.* with the one-line description */
  descriptionKey: string;
  available: (availability: ChatCommandAvailability) => boolean;
  run: (context: ChatCommandContext) => void;
}

export const CHAT_COMMANDS: ChatCommand[] = [
  {
    name: "gra",
    aliases: ["play"],
    descriptionKey: "gra",
    available: (a) => a.games,
    run: (ctx) => ctx.openGames({ kind: "new", conversationId: ctx.conversationId }),
  },
  {
    name: "gry",
    aliases: ["games"],
    descriptionKey: "gry",
    available: (a) => a.games,
    run: (ctx) => ctx.openGames({ kind: "list" }),
  },
  {
    name: "lancuch",
    aliases: ["daily"],
    descriptionKey: "lancuch",
    available: (a) => a.games,
    run: (ctx) => ctx.openGames({ kind: "daily", tab: "play" }),
  },
  {
    name: "ranking",
    aliases: ["leaderboard"],
    descriptionKey: "ranking",
    available: (a) => a.games,
    run: (ctx) => ctx.openGames({ kind: "daily", tab: "ranking" }),
  },
  {
    name: "pojedynek",
    aliases: ["duel"],
    descriptionKey: "pojedynek",
    available: (a) => a.games && !!a.duel,
    run: (ctx) => ctx.openDuel?.(),
  },
];

/** Commands offered to this person */
export function availableCommands(
  availability: ChatCommandAvailability,
  commands: ChatCommand[] = CHAT_COMMANDS
): ChatCommand[] {
  return commands.filter((command) => command.available(availability));
}

/** Commands whose name or alias starts with the text typed after "/" */
export function matchCommands(commands: ChatCommand[], query: string): ChatCommand[] {
  const q = query.trim().toLowerCase();
  if (/\s/.test(query.trimStart())) return [];
  return commands.filter(
    (command) => command.name.startsWith(q) || command.aliases.some((alias) => alias.startsWith(q))
  );
}

/**
 * The command a whole message stands for ("/gra", "/Play "), or null. Used
 * when Enter is pressed with the list closed: a full command still runs and
 * is not sent.
 */
export function exactCommand(commands: ChatCommand[], text: string): ChatCommand | null {
  const match = /^\/(\S+)\s*$/.exec(text.trim());
  if (!match) return null;
  const name = match[1].toLowerCase();
  return (
    commands.find((command) => command.name === name || command.aliases.includes(name)) ?? null
  );
}
