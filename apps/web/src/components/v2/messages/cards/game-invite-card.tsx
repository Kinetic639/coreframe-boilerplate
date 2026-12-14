"use client";

import { useTranslations } from "next-intl";
import { Gamepad2 } from "lucide-react";
import { useGamesAvailable } from "@/hooks/queries/games";
import { gameName } from "@/lib/games/names";
import { useGamesWindowStore } from "@/lib/stores/v2/games-window-store";
import { useChat } from "../chat-provider";
import type { MessageCardProps } from "./message-card";

/**
 * "Michał zaprasza do gry Chain Reaction" with "Otwórz": the invitation a new
 * game posts into its conversation. It never changes; the games window shows
 * who joined, the board and the result.
 */
export function GameInviteCard({ cardRef, authorName, mine }: MessageCardProps) {
  const t = useTranslations("chat.cards");
  const { orgId } = useChat();
  const available = useGamesAvailable(orgId);
  const openGames = useGamesWindowStore((s) => s.open);
  const gameKey = typeof cardRef.game_key === "string" ? cardRef.game_key : "";
  const name = gameName(gameKey);

  return (
    <div
      className="flex w-[220px] max-w-full items-center gap-2 rounded-lg border border-primary/30 bg-primary/5 p-2"
      data-testid="game-invite-card"
    >
      <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-primary/15 text-primary">
        <Gamepad2 className="size-4" aria-hidden />
      </span>
      <span className="flex min-w-0 flex-1 flex-col text-xs">
        <span className="text-muted-foreground">
          {mine ? t("gameInviteMine") : t("gameInvite", { name: authorName })}
        </span>
        <span className="truncate font-semibold">{name}</span>
      </span>
      {available ? (
        <button
          type="button"
          onClick={() => openGames({ kind: "game", gameId: cardRef.id })}
          className="h-6 shrink-0 rounded bg-primary px-2 text-[11px] font-semibold text-primary-foreground"
        >
          {t("open")}
        </button>
      ) : (
        <span className="shrink-0 text-[10px] text-muted-foreground">{t("unavailable")}</span>
      )}
    </div>
  );
}
