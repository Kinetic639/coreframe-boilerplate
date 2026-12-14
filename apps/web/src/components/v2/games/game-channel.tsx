"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  type ReactNode,
} from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { gamesKeys } from "@/lib/games/query-keys";
import { applyPeerMove, isPeerMove, type PeerMove } from "@/lib/games/peer-move";
import type { GameDetail } from "@/lib/games/types";
import {
  GAME_CHAT_MAX_LENGTH,
  isGameChatMessage,
  useGameChatStore,
} from "@/lib/stores/v2/game-chat-store";
import { useChat } from "@/components/v2/messages/chat-provider";

interface GameChannelValue {
  /** Tells the others about my move the moment I play it */
  sendMove: (move: Omit<PeerMove, "userId">) => void;
  /** My move was refused: the others go back to the server's state */
  sendRevert: (version: number) => void;
  sendChat: (text: string) => void;
}

const noop: GameChannelValue = { sendMove: () => {}, sendRevert: () => {}, sendChat: () => {} };
const GameChannelContext = createContext<GameChannelValue>(noop);

export const useGameChannel = () => useContext(GameChannelContext);

/**
 * The private Realtime channel "game:<id>" while the game is open: moves go
 * player to player at once (the server confirms them a moment later) and the
 * lobby's chat runs on it. Only Broadcast; nothing is stored.
 */
export function GameChannelProvider({
  gameId,
  chatOpen,
  children,
}: {
  gameId: string | null;
  /** The chat panel is open: incoming messages count as read */
  chatOpen: boolean;
  children: ReactNode;
}) {
  const { supabase, meId } = useChat();
  const queryClient = useQueryClient();
  const channelRef = useRef<RealtimeChannel | null>(null);
  const chatOpenRef = useRef(chatOpen);
  chatOpenRef.current = chatOpen;
  const add = useGameChatStore((s) => s.add);

  useEffect(() => {
    if (!gameId) return;
    let active = true;
    let channel: RealtimeChannel | null = null;
    const key = gamesKeys.game(gameId);

    void (async () => {
      await supabase.realtime.setAuth().catch(() => undefined);
      const topic = `game:${gameId}`;
      const stale = supabase.getChannels().find((c) => c.topic === `realtime:${topic}`);
      if (stale) await supabase.removeChannel(stale);
      if (!active) return;
      channel = supabase
        .channel(topic, { config: { private: true, broadcast: { self: false } } })
        .on("broadcast", { event: "move" }, ({ payload }) => {
          if (!isPeerMove(payload) || payload.userId === meId) return;
          const cached = queryClient.getQueryData<GameDetail>(key);
          const next = cached ? applyPeerMove(cached, payload) : null;
          if (next) queryClient.setQueryData(key, next);
          else void queryClient.invalidateQueries({ queryKey: key });
        })
        .on("broadcast", { event: "revert" }, () => {
          // Drop the move applied ahead of the server, then take the server's state
          const cached = queryClient.getQueryData<GameDetail>(key);
          if (cached?.optimisticAt !== undefined)
            queryClient.setQueryData(key, { ...cached, optimisticAt: undefined });
          void queryClient.invalidateQueries({ queryKey: key });
        })
        .on("broadcast", { event: "chat" }, ({ payload }) => {
          if (!isGameChatMessage(payload) || payload.userId === meId) return;
          add(gameId, payload, chatOpenRef.current);
        })
        .subscribe();
      channelRef.current = channel;
    })();

    return () => {
      active = false;
      channelRef.current = null;
      if (channel) void supabase.removeChannel(channel);
    };
  }, [add, gameId, meId, queryClient, supabase]);

  const send = useCallback((event: string, payload: Record<string, unknown>) => {
    void channelRef.current?.send({ type: "broadcast", event, payload });
  }, []);

  const value = useMemo<GameChannelValue>(
    () => ({
      sendMove: (move) => send("move", { ...move, userId: meId }),
      sendRevert: (version) => send("revert", { version }),
      sendChat: (text) => {
        const trimmed = text.trim().slice(0, GAME_CHAT_MAX_LENGTH);
        if (!gameId || !trimmed) return;
        const message = { id: crypto.randomUUID(), userId: meId, text: trimmed, at: Date.now() };
        add(gameId, message, true);
        send("chat", message);
      },
    }),
    [add, gameId, meId, send]
  );

  return <GameChannelContext.Provider value={value}>{children}</GameChannelContext.Provider>;
}
