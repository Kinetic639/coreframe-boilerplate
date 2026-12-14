"use client";

import { create } from "zustand";

/**
 * The short-lived chat of a lobby or a game: messages go over the game's
 * Realtime channel and live only here, in memory. Nothing is stored, so a
 * reload or leaving the game clears them and no conversation keeps a trace.
 */
export interface GameChatMessage {
  id: string;
  userId: string;
  text: string;
  at: number;
}

const KEEP = 50;
export const GAME_CHAT_MAX_LENGTH = 300;

interface GameChatStore {
  messages: Record<string, GameChatMessage[]>;
  /** Messages from others not seen yet (the chat panel was closed) */
  unread: Record<string, number>;
  add: (gameId: string, message: GameChatMessage, seen: boolean) => void;
  markRead: (gameId: string) => void;
}

export const useGameChatStore = create<GameChatStore>((set) => ({
  messages: {},
  unread: {},
  add: (gameId, message, seen) =>
    set((s) => {
      const list = s.messages[gameId] ?? [];
      if (list.some((m) => m.id === message.id)) return s;
      return {
        messages: { ...s.messages, [gameId]: [...list, message].slice(-KEEP) },
        unread: seen ? s.unread : { ...s.unread, [gameId]: (s.unread[gameId] ?? 0) + 1 },
      };
    }),
  markRead: (gameId) => set((s) => ({ unread: { ...s.unread, [gameId]: 0 } })),
}));

export function isGameChatMessage(value: unknown): value is GameChatMessage {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.id === "string" &&
    typeof v.userId === "string" &&
    typeof v.text === "string" &&
    v.text.length > 0 &&
    v.text.length <= GAME_CHAT_MAX_LENGTH &&
    typeof v.at === "number"
  );
}
