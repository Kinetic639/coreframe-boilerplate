"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { ArrowLeft, BarChart3, Gamepad2, Loader2, Minus, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { useCreateGame, useGame, useGames, useGamesAvailable } from "@/hooks/queries/games";
import { useConversations } from "@/hooks/queries/messages";
import { conversationTitle } from "@/lib/messages/display";
import { gameName } from "@/lib/games/names";
import { isDuel } from "@/lib/games/game-clock";
import type { GameDetail } from "@/lib/games/types";
import { useGamesWindowStore, type GamesView } from "@/lib/stores/v2/games-window-store";
import { useChat } from "@/components/v2/messages/chat-provider";
import { ChainReactionPlayView } from "./chain-reaction/play-view";
import { GameChannelProvider } from "./game-channel";
import { GameChatPanel } from "./game-conversation";
import { PrimaryButton } from "./game-ui";
import { GamesListView } from "./games-list-view";
import { LobbyView } from "./lobby-view";
import { ResultView } from "./result-view";
import { StatsView } from "./stats-view";
import { DailyChainView } from "./daily/daily-view";
import { useGameErrorToast } from "./use-game-error";

/**
 * The games window (hidden games): next to the chat windows on a desktop
 * (420×560), full screen on a phone. Opened by "/gra", "/gry", the
 * invitation card and the games icon on the Messages bar. Views: Gry (my
 * games), Nowa gra, Lobby, Rozgrywka and Wynik.
 */
export function GamesWindow() {
  const t = useTranslations("games");
  const view = useGamesWindowStore((s) => s.view);
  const collapsed = useGamesWindowStore((s) => s.collapsed);
  const open = useGamesWindowStore((s) => s.open);
  const close = useGamesWindowStore((s) => s.close);
  const toggleCollapsed = useGamesWindowStore((s) => s.toggleCollapsed);
  const { orgId, meId } = useChat();
  const available = useGamesAvailable(orgId);
  const game = useGame(view?.kind === "game" ? view.gameId : null);
  const conversations = useConversations(orgId).data;
  const chatOpen = useGamesWindowStore((s) => s.chatOpen);

  if (!view || !available) return null;
  const live =
    view.kind === "game" &&
    game.data !== undefined &&
    (game.data.status === "lobby" || game.data.status === "active");

  const title = (() => {
    if (view.kind === "list") return t("window.title");
    if (view.kind === "new") return t("new.title");
    if (view.kind === "stats") return t("stats.title");
    if (view.kind === "daily") return t("daily.name");
    const data = game.data;
    if (!data) return t("window.title");
    const name = gameName(data.gameKey);
    if (data.status === "lobby") return `${name} · ${t("status.lobby")}`;
    if (data.status === "finished") return `${name} · ${t("result.title")}`;
    const conversation = conversations?.find((c) => c.id === data.conversationId);
    const where = conversation ? conversationTitle(conversation, meId) : "";
    return where ? `${name} · ${where}` : name;
  })();

  const iconButton =
    "flex size-11 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground lg:size-8";

  return (
    <section
      aria-label={t("window.title")}
      className={cn(
        "pointer-events-auto fixed inset-0 z-50 flex flex-col overflow-hidden bg-background text-foreground",
        "lg:static lg:inset-auto lg:z-auto lg:w-[420px] lg:rounded-t-md lg:border lg:border-b-0 lg:border-t-2 lg:border-primary/35 lg:border-t-primary lg:shadow-[0_-8px_28px_-6px_rgba(0,0,0,0.35)]",
        collapsed ? "lg:h-[42px]" : "lg:h-[560px]"
      )}
      data-testid="games-window"
    >
      <header className="flex h-14 shrink-0 items-center gap-1 border-b border-b-primary/20 bg-primary/10 px-1.5 pt-[env(safe-area-inset-top)] lg:h-10">
        {view.kind !== "list" ? (
          <button
            type="button"
            aria-label={t("window.back")}
            title={t("window.back")}
            onClick={() => open({ kind: "list" })}
            className={iconButton}
          >
            <ArrowLeft className="size-4" />
          </button>
        ) : (
          <Gamepad2 className="mx-2 size-4 shrink-0 text-primary" aria-hidden />
        )}
        <button
          type="button"
          // Folding is for the desktop dock; on a phone the window is the whole screen
          onClick={() => {
            if (window.matchMedia("(min-width: 1024px)").matches) toggleCollapsed();
          }}
          aria-expanded={!collapsed}
          className="min-w-0 flex-1 truncate text-left text-sm font-semibold lg:text-[13px]"
        >
          {title}
        </button>
        {view.kind === "list" ? (
          <button
            type="button"
            aria-label={t("stats.title")}
            title={t("stats.title")}
            onClick={() => open({ kind: "stats" })}
            className={iconButton}
          >
            <BarChart3 className="size-4" />
          </button>
        ) : null}
        <button
          type="button"
          aria-label={collapsed ? t("window.expand") : t("window.collapse")}
          title={collapsed ? t("window.expand") : t("window.collapse")}
          onClick={toggleCollapsed}
          className={cn(iconButton, "hidden lg:flex")}
        >
          <Minus className="size-3.5" />
        </button>
        <button
          type="button"
          aria-label={t("window.close")}
          title={t("window.close")}
          onClick={close}
          className={iconButton}
        >
          <X className="size-4" />
        </button>
      </header>
      <GameChannelProvider gameId={live ? (game.data?.id ?? null) : null}>
        <div className={cn("relative flex min-h-0 flex-1 flex-col", collapsed && "lg:hidden")}>
          <GamesWindowBody view={view} game={game.data} loading={game.isLoading} />
          {game.data?.status === "active" && chatOpen && game.data.chatConversationId ? (
            <GameChatPanel gameId={game.data.id} conversationId={game.data.chatConversationId} />
          ) : null}
        </div>
      </GameChannelProvider>
    </section>
  );
}

function GamesWindowBody({
  view,
  game,
  loading,
}: {
  view: GamesView;
  game: GameDetail | undefined;
  loading: boolean;
}) {
  // The board was on screen while the game ran: when it ends, the last chain
  // reaction plays out before the result shows
  const [watched, setWatched] = useState<string | null>(null);
  const [playedOut, setPlayedOut] = useState<string | null>(null);
  const gameId = game?.id ?? null;
  const active = game?.status === "active";
  useEffect(() => {
    if (active && gameId) setWatched(gameId);
  }, [active, gameId]);
  const onPlayedOut = useCallback(() => setPlayedOut(gameId), [gameId]);

  if (view.kind === "new") return <NewGameView conversationId={view.conversationId} />;
  if (view.kind === "stats") return <StatsView />;
  if (view.kind === "daily") {
    return <DailyChainView key={view.tab ?? "play"} tab={view.tab ?? "play"} />;
  }
  if (view.kind === "list") {
    return (
      <div className="min-h-0 flex-1 overflow-y-auto">
        <GamesListView />
      </div>
    );
  }
  if (loading) return <Loader2 className="mx-auto mt-8 size-4 animate-spin" />;
  if (!game || game.status === "cancelled") {
    return <GameGoneView cancelled={!!game} />;
  }
  if (game.status === "lobby") return <LobbyView game={game} />;
  if (game.status === "finished") {
    if (watched === game.id && playedOut !== game.id) {
      return <ChainReactionPlayView key={game.id} game={game} onFinished={onPlayedOut} />;
    }
    return <ResultView game={game} />;
  }
  return <ChainReactionPlayView key={game.id} game={game} />;
}

/**
 * The host closed the lobby (or the game is gone): say so, then back to my
 * games after a moment, so nobody is left on a dead screen.
 */
function GameGoneView({ cancelled }: { cancelled: boolean }) {
  const t = useTranslations("games");
  const open = useGamesWindowStore((s) => s.open);
  useEffect(() => {
    const id = setTimeout(() => open({ kind: "list" }), GONE_RETURN_MS);
    return () => clearTimeout(id);
  }, [open]);
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center text-[13px]">
      <p className="text-muted-foreground">
        {cancelled ? t("game.cancelled") : t("game.notAvailable")}
      </p>
      <PrimaryButton onClick={() => open({ kind: "list" })}>{t("result.toList")}</PrimaryButton>
    </div>
  );
}

const GONE_RETURN_MS = 4000;

/**
 * "/gra": my lobby. One I already have open comes back; otherwise a new,
 * empty one (the host picks the game, its settings and whom to challenge).
 */
function NewGameView({ conversationId }: { conversationId: string | null }) {
  const t = useTranslations("games");
  const { orgId, meId } = useChat();
  const games = useGames(orgId);
  const create = useCreateGame();
  const open = useGamesWindowStore((s) => s.open);
  const onError = useGameErrorToast();
  const started = useRef(false);

  useEffect(() => {
    if (started.current || !games.data) return;
    started.current = true;
    // Lobbies from before the lobby chat (no chat) are not reused
    const mine = games.data.find(
      (g) =>
        g.status === "lobby" &&
        g.createdBy === meId &&
        g.chatConversationId !== null &&
        !isDuel(g.config)
    );
    if (mine) {
      open({ kind: "game", gameId: mine.id });
      return;
    }
    create
      .mutateAsync({
        gameKey: "chain-reaction",
        config: { length: "standard", geometry: "auto" },
        conversationId,
        clientId: crypto.randomUUID(),
      })
      .then((game) => open({ kind: "game", gameId: game.id }))
      .catch((error) => {
        onError(error);
        open({ kind: "list" });
      });
  }, [conversationId, create, games.data, meId, onError, open]);

  return (
    <div className="flex flex-1 items-center justify-center gap-2 text-[13px] text-muted-foreground">
      <Loader2 className="size-4 animate-spin" />
      {t("new.opening")}
    </div>
  );
}
