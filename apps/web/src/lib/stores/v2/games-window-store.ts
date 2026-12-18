"use client";

import { create } from "zustand";

/**
 * The games window (hidden games): one window next to the chat windows on a
 * desktop, full screen on a phone. Not saved: a reload closes it.
 */

export type GamesView =
  /** My games: lobbies, running games, finished ones */
  | { kind: "list" }
  /**
   * "/gra": opens my lobby (a new one, or the one already open); the conversation
   * orders the suggestions. None from Ctrl+K (no conversation there).
   */
  | { kind: "new"; conversationId: string | null }
  /** My statistics: balance, wins above expectation, head-to-head */
  | { kind: "stats" }
  /** Łańcuch dnia: today's puzzle, or its ranking ("/ranking") */
  | { kind: "daily"; tab?: "play" | "ranking" }
  /** One game: its lobby, the board, or the result */
  | { kind: "game"; gameId: string };

interface GamesWindowStore {
  view: GamesView | null;
  /** Folded to its header (desktop) */
  collapsed: boolean;
  /** The game's chat panel is open (during a game; the lobby always shows it) */
  chatOpen: boolean;
  toggleChat: (open?: boolean) => void;
  /** When I last saw each game's chat (ms), for the new-message dot */
  chatSeenAt: Record<string, number>;
  markChatSeen: (gameId: string) => void;
  /** Opens (expanded) at this view */
  open: (view: GamesView) => void;
  close: () => void;
  toggleCollapsed: () => void;
}

export const useGamesWindowStore = create<GamesWindowStore>((set) => ({
  view: null,
  collapsed: false,
  chatOpen: false,
  toggleChat: (open) => set((s) => ({ chatOpen: open ?? !s.chatOpen })),
  chatSeenAt: {},
  markChatSeen: (gameId) => set((s) => ({ chatSeenAt: { ...s.chatSeenAt, [gameId]: Date.now() } })),
  open: (view) => set({ view, collapsed: false, chatOpen: false }),
  close: () => set({ view: null, collapsed: false, chatOpen: false }),
  toggleCollapsed: () => set((s) => ({ collapsed: !s.collapsed })),
}));
