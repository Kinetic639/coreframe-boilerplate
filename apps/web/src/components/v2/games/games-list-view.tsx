"use client";

import { useTranslations } from "next-intl";
import { Loader2, Zap } from "lucide-react";
import { cn } from "@/lib/utils";
import { useDailyChain, useGames } from "@/hooks/queries/games";
import { gameName } from "@/lib/games/names";
import { seatColor } from "@/lib/games/colors";
import type { GameSummary } from "@/lib/games/types";
import { useGamesWindowStore } from "@/lib/stores/v2/games-window-store";
import { useChat } from "@/components/v2/messages/chat-provider";
import { useConversations } from "@/hooks/queries/messages";
import { conversationTitle } from "@/lib/messages/display";
import { SeatDot } from "./game-ui";
import { useGamePeople } from "./use-game-people";

type Section = "waiting" | "running" | "finished";

/** Players shown for a game: seated ones by seat, else everyone still in the lobby */
export function gameSeats(game: GameSummary) {
  const present = game.players.filter(
    (p) => p.status !== "declined" && p.status !== "left" && p.status !== "expired"
  );
  return [...present].sort((a, b) => (a.seat ?? 99) - (b.seat ?? 99));
}

/** The games window's start: what waits for me, what runs, what ended */
export function GamesListView() {
  const t = useTranslations("games");
  const { orgId, meId } = useChat();
  const games = useGames(orgId);
  const conversations = useConversations(orgId).data;
  const open = useGamesWindowStore((s) => s.open);
  const { shortName } = useGamePeople();

  if (games.isLoading) return <Loader2 className="mx-auto mt-6 size-4 animate-spin" />;
  const list = (games.data ?? []).filter((game) => game.status !== "cancelled");
  if (list.length === 0) {
    return (
      <div className="flex flex-col gap-2 p-3.5">
        <DailyChainEntry />
        <p className="text-[13px] text-muted-foreground">{t("list.empty")}</p>
      </div>
    );
  }

  const sectionOf = (game: GameSummary): Section => {
    if (game.status === "finished") return "finished";
    const me = game.players.find((p) => p.userId === meId);
    if (game.status === "active" && game.turnUserIds.includes(meId)) return "waiting";
    if (game.status === "lobby" && me?.status === "invited") return "waiting";
    return "running";
  };
  const where = (game: GameSummary) => {
    const conversation = conversations?.find((c) => c.id === game.conversationId);
    return conversation ? conversationTitle(conversation, meId) : null;
  };
  const detail = (game: GameSummary) => {
    const place = where(game);
    const parts: string[] = [];
    if (place) parts.push(place);
    if (game.status === "lobby") {
      const joined = game.players.filter((p) => p.status === "joined").length;
      const me = game.players.find((p) => p.userId === meId);
      parts.push(
        me?.status === "invited"
          ? t("list.invitedBy", { name: shortName(game.createdBy) })
          : t("list.lobby", { joined, max: game.maxPlayers })
      );
    } else if (game.status === "active") {
      const turn = game.turnUserIds[0];
      if (turn && turn !== meId) parts.push(t("list.turnOf", { name: shortName(turn) }));
    } else {
      const winner = game.players.find((p) => p.place === 1);
      if (winner) parts.push(t("list.winner", { name: shortName(winner.userId) }));
    }
    return parts.join(" · ");
  };
  const badge = (game: GameSummary, section: Section) => {
    const me = game.players.find((p) => p.userId === meId);
    if (section === "waiting") {
      return game.status === "active" ? t("status.yourTurn") : t("status.invitation");
    }
    if (game.status === "finished" && me?.place) return t("list.place", { place: me.place });
    return t(`status.${game.status}`);
  };

  const sections: Section[] = ["waiting", "running", "finished"];
  return (
    <div className="flex flex-col gap-2 p-3.5" data-testid="games-list">
      <DailyChainEntry />
      {sections.map((section) => {
        const items = list.filter((game) => sectionOf(game) === section);
        if (items.length === 0) return null;
        return (
          <section key={section} className="flex flex-col gap-1.5">
            <h3 className="mt-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
              {t(`list.section.${section}`)}
            </h3>
            {items.map((game) => {
              const strong = section === "waiting";
              return (
                <button
                  key={game.id}
                  type="button"
                  onClick={() => open({ kind: "game", gameId: game.id })}
                  className={cn(
                    "flex min-h-14 w-full items-center gap-2.5 rounded-lg border px-2.5 py-2 text-left hover:bg-muted",
                    strong && "border-primary/40 bg-primary/5"
                  )}
                >
                  <span className="flex gap-0.5">
                    {gameSeats(game)
                      .slice(0, 6)
                      .map((player, index) => (
                        <SeatDot
                          key={player.userId}
                          color={seatColor(player.seat ?? index)}
                          size={10}
                        />
                      ))}
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate text-[13px] font-semibold">
                      {gameName(game.gameKey)}
                    </span>
                    <span className="truncate text-xs text-muted-foreground">{detail(game)}</span>
                  </span>
                  <span
                    className={cn(
                      "shrink-0 rounded px-2 py-0.5 text-[11px] font-semibold",
                      strong
                        ? "bg-primary text-primary-foreground"
                        : "bg-muted text-muted-foreground"
                    )}
                  >
                    {badge(game, section)}
                  </span>
                </button>
              );
            })}
          </section>
        );
      })}
      <p className="mt-2 text-xs text-muted-foreground">
        {t.rich("list.hint", {
          cmd: (chunks) => <b className="font-mono text-foreground">{chunks}</b>,
        })}
      </p>
    </div>
  );
}

/** Łańcuch dnia at the top of my games: today's best, or an invitation to play */
function DailyChainEntry() {
  const t = useTranslations("games.daily");
  const { orgId, meId } = useChat();
  const daily = useDailyChain(orgId, "day");
  const open = useGamesWindowStore((s) => s.open);
  const mine = daily.data?.mine ?? null;
  const place = (daily.data?.ranking.findIndex((row) => row.userId === meId) ?? -1) + 1;
  return (
    <button
      type="button"
      onClick={() => open({ kind: "daily", tab: "play" })}
      className={cn(
        "flex min-h-14 w-full items-center gap-2.5 rounded-lg border px-2.5 py-2 text-left hover:bg-muted",
        !mine && "border-primary/40 bg-primary/5"
      )}
      data-testid="daily-chain-entry"
    >
      <Zap className="size-4 shrink-0 text-primary" aria-hidden />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-[13px] font-semibold">{t("name")}</span>
        <span className="truncate text-xs text-muted-foreground">
          {mine
            ? place > 0
              ? t("entryPlace", { score: mine.score, place })
              : t("entryPlayed", { score: mine.score })
            : t("entryNew")}
        </span>
      </span>
      <span
        className={cn(
          "shrink-0 rounded px-2 py-0.5 text-[11px] font-semibold",
          mine ? "bg-muted text-muted-foreground" : "bg-primary text-primary-foreground"
        )}
      >
        {mine ? t("again") : t("play")}
      </span>
    </button>
  );
}
