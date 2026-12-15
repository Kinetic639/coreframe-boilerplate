"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { gamesKeys } from "@/lib/games/query-keys";
import { applyPeerMove, isPeerMove, type PeerMove } from "@/lib/games/peer-move";
import type { GameDetail } from "@/lib/games/types";
import { useChat } from "@/components/v2/messages/chat-provider";

interface GameChannelValue {
  /** Tells the others about my move the moment I play it */
  sendMove: (move: Omit<PeerMove, "userId">) => void;
  /** My move was refused: the others go back to the server's state */
  sendRevert: (version: number) => void;
  /** Who has this game open right now (Realtime presence); null until known */
  present: ReadonlySet<string> | null;
}

const noop: GameChannelValue = { sendMove: () => {}, sendRevert: () => {}, present: null };
const GameChannelContext = createContext<GameChannelValue>(noop);

export const useGameChannel = () => useContext(GameChannelContext);

/**
 * The private Realtime channel "game:<id>" while the game is open: moves go
 * player to player at once (the server confirms them a moment later). Only
 * Broadcast; nothing is stored.
 */
export function GameChannelProvider({
  gameId,
  children,
}: {
  gameId: string | null;
  children: ReactNode;
}) {
  const { supabase, meId } = useChat();
  const queryClient = useQueryClient();
  const channelRef = useRef<RealtimeChannel | null>(null);
  const [present, setPresent] = useState<ReadonlySet<string> | null>(null);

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
      const live = supabase.channel(topic, {
        config: { private: true, broadcast: { self: false }, presence: { key: meId } },
      });
      channel = live
        .on("presence", { event: "sync" }, () => {
          setPresent(new Set(Object.keys(live.presenceState())));
        })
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
        .subscribe((status) => {
          if (status === "SUBSCRIBED") void live.track({ at: Date.now() });
        });
      channelRef.current = channel;
    })();

    return () => {
      active = false;
      setPresent(null);
      channelRef.current = null;
      if (channel) void supabase.removeChannel(channel);
    };
  }, [gameId, meId, queryClient, supabase]);

  const send = useCallback((event: string, payload: Record<string, unknown>) => {
    void channelRef.current?.send({ type: "broadcast", event, payload });
  }, []);

  const value = useMemo<GameChannelValue>(
    () => ({
      sendMove: (move) => send("move", { ...move, userId: meId }),
      sendRevert: (version) => send("revert", { version }),
      present,
    }),
    [meId, present, send]
  );

  return <GameChannelContext.Provider value={value}>{children}</GameChannelContext.Provider>;
}
