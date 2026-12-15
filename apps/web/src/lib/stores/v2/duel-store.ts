"use client";

import { create } from "zustand";

/**
 * Duels ("/pojedynek") inside a conversation's window: which window shows the
 * duel settings, and which ended duels I closed. Not saved.
 */
interface DuelStore {
  /** The conversation whose window shows the duel settings */
  setupFor: string | null;
  openSetup: (conversationId: string) => void;
  closeSetup: () => void;
  /** Ended or declined duels I closed in the window */
  dismissed: string[];
  dismiss: (gameId: string) => void;
}

export const useDuelStore = create<DuelStore>((set) => ({
  setupFor: null,
  openSetup: (conversationId) => set({ setupFor: conversationId }),
  closeSetup: () => set({ setupFor: null }),
  dismissed: [],
  dismiss: (gameId) => set((s) => ({ dismissed: [...s.dismissed.slice(-50), gameId] })),
}));
