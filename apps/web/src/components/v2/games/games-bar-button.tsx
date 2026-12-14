"use client";

import { useTranslations } from "next-intl";
import { Gamepad2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { useGames, useGamesAvailable } from "@/hooks/queries/games";
import { isChallengeOpen } from "@/lib/games/challenges";
import { useGamesWindowStore } from "@/lib/stores/v2/games-window-store";
import { useChat } from "@/components/v2/messages/chat-provider";

/**
 * Games icon on the Messages bar: only for people who have games (the feature
 * stays hidden otherwise), with a dot when it is my turn or an invitation waits.
 */
export function GamesBarButton({ compact = false }: { compact?: boolean }) {
  const t = useTranslations("games");
  const { orgId, meId } = useChat();
  const available = useGamesAvailable(orgId);
  const games = useGames(available ? orgId : null).data ?? [];
  const open = useGamesWindowStore((s) => s.open);

  const current = games.filter((game) => game.status === "lobby" || game.status === "active");
  if (!available || games.length === 0) return null;
  const waiting = current.some(
    (game) =>
      (game.status === "active" && game.turnUserIds.includes(meId)) ||
      (game.status === "lobby" &&
        game.players.some((p) => p.userId === meId && isChallengeOpen(p, Date.now())))
  );
  const label = waiting ? t("bar.waiting") : t("bar.open");

  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={() => open({ kind: "list" })}
      data-testid="messages-bar-games"
      className={cn(
        "relative flex items-center justify-center rounded-md text-foreground/80 hover:bg-sidebar-accent",
        compact ? "size-7" : "size-8"
      )}
    >
      <Gamepad2 className={compact ? "size-3.5" : "size-4"} />
      {waiting ? (
        <span className="absolute right-1 top-1 size-1.5 rounded-full bg-primary" aria-hidden />
      ) : null}
    </button>
  );
}
