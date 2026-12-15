"use client";

import { useRef } from "react";
import { useTranslations } from "next-intl";
import { useGame } from "@/hooks/queries/games";
import { isChallengeOpen } from "@/lib/games/challenges";
import { useDuelStore } from "@/lib/stores/v2/duel-store";
import type { ThreadInline } from "@/components/v2/messages/chat-thread";
import { useChat } from "@/components/v2/messages/chat-provider";
import { useNow } from "../use-now";
import { DuelCard, DuelSetup } from "./duel-card";
import { duelItemKey, scrollToDuel, useDuel } from "./use-duel";

/** Far in the future: the item stays below every message */
const AT_END = "9999-12-31T23:59:59.999Z";

/**
 * The duel as an item of the conversation's thread (not a message: nothing
 * is stored, and it is gone once the duel is closed). "/pojedynek" shows the
 * settings at the end of the thread; a duel sits where it was challenged.
 */
export function useDuelThreadItem(conversationId: string): ThreadInline | null {
  const setupFor = useDuelStore((s) => s.setupFor);
  const duel = useDuel(conversationId);
  const live = duel && (duel.status === "lobby" || duel.status === "active");
  if (setupFor === conversationId && !live) {
    return {
      key: `duel-setup:${conversationId}`,
      at: AT_END,
      node: <DuelSetup conversationId={conversationId} />,
    };
  }
  if (!duel) return null;
  // Just after its "challenge" line, which the server writes a moment after the game
  const at = new Date(Date.parse(duel.createdAt) + 5_000).toISOString();
  return { key: duelItemKey(duel.id), at, node: <DuelCard duel={duel} /> };
}

/**
 * Under the name in the window's header: "Twoja tura!" or a challenge, with
 * a button that scrolls the thread to the board
 */
export function DuelHeaderStatus({ conversationId }: { conversationId: string }) {
  const t = useTranslations("games.duel");
  const { meId } = useChat();
  const duel = useDuel(conversationId);
  const game = useGame(duel?.status === "active" ? duel.id : null).data;
  const ref = useRef<HTMLButtonElement>(null);
  const me = duel?.players.find((p) => p.userId === meId);
  const now = useNow(duel?.status === "lobby");
  if (!duel || !me) return null;

  let text: string | null = null;
  if (duel.status === "lobby" && duel.createdBy !== meId && isChallengeOpen(me, now)) {
    text = t("headerChallenge");
  } else if (duel.status === "active") {
    const turn = game?.turnUserIds ?? duel.turnUserIds;
    text = turn.includes(meId) ? t("yourTurn") : t("headerPlaying");
  }
  if (!text) return null;
  const urgent = text !== t("headerPlaying");
  return (
    <button
      ref={ref}
      type="button"
      onClick={() => scrollToDuel(duel.id, ref.current)}
      className={
        urgent
          ? "shrink-0 rounded bg-primary px-1.5 text-[10px] font-semibold leading-4 text-primary-foreground"
          : "shrink-0 rounded border px-1.5 text-[10px] leading-4 text-muted-foreground hover:bg-muted"
      }
      data-testid="duel-header-status"
    >
      {text}
    </button>
  );
}
