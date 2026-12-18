import { describe, expect, it } from "vitest";
import { CHAT_COMMANDS } from "@/components/v2/messages/commands/chat-commands";
import { commandItemId, matchPaletteCommands } from "../commands";

const names = (query: string) => matchPaletteCommands(CHAT_COMMANDS, query).map((c) => c.name);

describe("matchPaletteCommands", () => {
  it("needs the / prefix", () => {
    expect(names("gra")).toEqual([]);
    expect(names("")).toEqual([]);
  });

  it("lists every command for a bare /", () => {
    expect(names("/")).toHaveLength(CHAT_COMMANDS.length);
  });

  it("matches names and aliases by their start, ignoring case and spaces around", () => {
    expect(names("/gr")).toEqual(["gra", "gry"]);
    expect(names("  /Daily ")).toEqual(["lancuch"]);
  });

  it("text with a space or unknown text is no command", () => {
    expect(names("/gra teraz")).toEqual([]);
    expect(names("/xyz")).toEqual([]);
  });

  it("gives each command its own row id", () => {
    expect(commandItemId(CHAT_COMMANDS[0])).toBe("cmd:gra");
  });
});
