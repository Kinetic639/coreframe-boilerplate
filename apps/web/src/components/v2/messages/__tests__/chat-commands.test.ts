import { describe, expect, it, vi } from "vitest";
import {
  CHAT_COMMANDS,
  availableCommands,
  exactCommand,
  matchCommands,
} from "../commands/chat-commands";

describe("chat commands", () => {
  it("offers the games commands only when games are available", () => {
    expect(availableCommands({ games: false })).toEqual([]);
    expect(availableCommands({ games: true }).map((c) => c.name)).toEqual([
      "gra",
      "gry",
      "lancuch",
      "ranking",
    ]);
    expect(availableCommands({ games: true, duel: true }).map((c) => c.name)).toEqual([
      "gra",
      "gry",
      "lancuch",
      "ranking",
      "pojedynek",
    ]);
    expect(availableCommands({ games: false, duel: true })).toEqual([]);
  });

  it("matches by name and alias prefix", () => {
    const all = availableCommands({ games: true });
    expect(matchCommands(all, "").map((c) => c.name)).toEqual(["gra", "gry", "lancuch", "ranking"]);
    expect(matchCommands(all, "dai").map((c) => c.name)).toEqual(["lancuch"]);
    expect(matchCommands(all, "ran").map((c) => c.name)).toEqual(["ranking"]);
    expect(matchCommands(all, "gr").map((c) => c.name)).toEqual(["gra", "gry"]);
    expect(matchCommands(all, "gry").map((c) => c.name)).toEqual(["gry"]);
    expect(matchCommands(all, "pl").map((c) => c.name)).toEqual(["gra"]);
    expect(matchCommands(all, "GAM").map((c) => c.name)).toEqual(["gry"]);
    expect(matchCommands(all, "x")).toEqual([]);
    // A sentence after "/" is a message, not a command
    expect(matchCommands(all, "gra w karty")).toEqual([]);
  });

  it("recognises a whole message that is a command", () => {
    const all = availableCommands({ games: true });
    expect(exactCommand(all, "/gra")?.name).toBe("gra");
    expect(exactCommand(all, " /Play ")?.name).toBe("gra");
    expect(exactCommand(all, "/games")?.name).toBe("gry");
    expect(exactCommand(all, "/gra teraz")).toBeNull();
    expect(exactCommand(all, "/ścieżka")).toBeNull();
    expect(exactCommand(all, "gra")).toBeNull();
    expect(exactCommand([], "/gra")).toBeNull();
  });

  it("opens the right games view", () => {
    const openGames = vi.fn();
    const [gra, gry] = CHAT_COMMANDS;
    gra?.run({ conversationId: "c1", openGames });
    gry?.run({ conversationId: "c1", openGames });
    expect(openGames).toHaveBeenNthCalledWith(1, { kind: "new", conversationId: "c1" });
    expect(openGames).toHaveBeenNthCalledWith(2, { kind: "list" });
  });

  it("opens the duel settings in the conversation", () => {
    const openDuel = vi.fn();
    const duel = CHAT_COMMANDS.find((c) => c.name === "pojedynek");
    duel?.run({ conversationId: "c1", openGames: vi.fn(), openDuel });
    expect(openDuel).toHaveBeenCalledOnce();
    const all = availableCommands({ games: true, duel: true });
    expect(exactCommand(all, "/duel")?.name).toBe("pojedynek");
  });
});
