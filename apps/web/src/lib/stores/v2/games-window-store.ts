"use client";

import { create } from "zustand";

/**
 * The games window (hidden games): one window next to the chat windows on a
 * desktop, full screen on a phone. Not saved: a reload closes it.
 */

export type GamesView =
  /** My games: lobbies, running games, finished ones */
  | { kind: "list" }
  /** A new game whose invitation goes to this conversation ("/gra") */
  | { kind: "new"; conversationId: string }
  /** My statistics: balance, wins above expectation, head-to-head */
  | { kind: "stats" }
  /** One game: its lobby, the board, or the result */
  | { kind: "game"; gameId: string };

interface GamesWindowStore {
  view: GamesView | null;
  /** Folded to its header (desktop) */
  collapsed: boolean;
  /** The game's chat panel is open */
  chatOpen: boolean;
  toggleChat: (open?: boolean) => void;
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
  open: (view) => set({ view, collapsed: false, chatOpen: false }),
  close: () => set({ view: null, collapsed: false, chatOpen: false }),
  toggleCollapsed: () => set((s) => ({ collapsed: !s.collapsed })),
}));
