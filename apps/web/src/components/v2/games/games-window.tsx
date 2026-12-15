"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { ArrowLeft, BarChart3, Gamepad2, Loader2, Minus, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { useCreateGame, useGame, useGamesAvailable } from "@/hooks/queries/games";
import { useConversations } from "@/hooks/queries/messages";
import { conversationTitle } from "@/lib/messages/display";
import { gameName } from "@/lib/games/names";
import type { GameDetail } from "@/lib/games/types";
import { useGamesWindowStore, type GamesView } from "@/lib/stores/v2/games-window-store";
import { useChat } from "@/components/v2/messages/chat-provider";
import { ChainReactionPlayView } from "./chain-reaction/play-view";
import { GameChannelProvider } from "./game-channel";
import { GameChatPanel } from "./game-chat";
import { GameFooter, PrimaryButton } from "./game-ui";
import { GamesListView } from "./games-list-view";
import { LobbyView } from "./lobby-view";
import { ResultView } from "./result-view";
import { StatsView } from "./stats-view";
import { useGameErrorToast } from "./use-game-error";

const LENGTHS = ["short", "standard", "long"] as const;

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
      <GameChannelProvider gameId={live ? (game.data?.id ?? null) : null} chatOpen={chatOpen}>
        <div className={cn("relative flex min-h-0 flex-1 flex-col", collapsed && "lg:hidden")}>
          <GamesWindowBody view={view} game={game.data} loading={game.isLoading} />
          {live && chatOpen && game.data ? <GameChatPanel gameId={game.data.id} /> : null}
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
  const t = useTranslations("games");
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
  if (view.kind === "list") {
    return (
      <div className="min-h-0 flex-1 overflow-y-auto">
        <GamesListView />
      </div>
    );
  }
  if (loading) return <Loader2 className="mx-auto mt-8 size-4 animate-spin" />;
  if (!game || game.status === "cancelled") {
    return (
      <p className="p-3.5 text-[13px] text-muted-foreground">
        {game ? t("game.cancelled") : t("game.notAvailable")}
      </p>
    );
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

/** Most people one challenge can reach (Chain Reaction seats six) */
const MAX_CHALLENGED = 5;

function NewGameView({ conversationId }: { conversationId: string }) {
  const t = useTranslations("games");
  const { orgId, meId } = useChat();
  const create = useCreateGame();
  const open = useGamesWindowStore((s) => s.open);
  const onError = useGameErrorToast();
  const [length, setLength] = useState<(typeof LENGTHS)[number]>("standard");
  const conversation = useConversations(orgId).data?.find((c) => c.id === conversationId);
  // More people than seats: the host picks whom to challenge
  const others = useMemo(
    () => (conversation?.members ?? []).filter((m) => m.user_id !== meId && !m.left_at),
    [conversation, meId]
  );
  const mustPick = (conversation?.member_count ?? 0) - 1 > MAX_CHALLENGED;
  const [picked, setPicked] = useState<string[]>([]);

  const submit = async () => {
    try {
      const game = await create.mutateAsync({
        gameKey: "chain-reaction",
        config: { length, geometry: "auto" },
        conversationId,
        invitees: mustPick ? picked : undefined,
        clientId: crypto.randomUUID(),
      });
      open({ kind: "game", gameId: game.id });
    } catch (error) {
      onError(error);
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3.5 text-[13px]">
        <div className="rounded-lg border p-2.5">
          <p className="font-semibold">{gameName("chain-reaction")}</p>
          <p className="text-xs leading-relaxed text-muted-foreground">{t("new.chainReaction")}</p>
        </div>
        <fieldset className="flex flex-col gap-1.5">
          <legend className="mb-1.5 font-semibold">{t("new.length")}</legend>
          <div className="flex gap-1.5">
            {LENGTHS.map((value) => (
              <button
                key={value}
                type="button"
                aria-pressed={length === value}
                onClick={() => setLength(value)}
                className={cn(
                  "h-10 flex-1 rounded-md border px-2",
                  length === value
                    ? "border-2 border-primary bg-primary/10 font-semibold"
                    : "hover:bg-muted"
                )}
              >
                {t(`length.${value}`)}
              </button>
            ))}
          </div>
        </fieldset>
        {mustPick ? (
          <fieldset className="flex flex-col gap-1.5">
            <legend className="mb-1.5 font-semibold">
              {t("new.pick", { max: MAX_CHALLENGED })}
            </legend>
            <div className="flex flex-wrap gap-1.5">
              {others.map((member) => {
                const on = picked.includes(member.user_id);
                const name =
                  [member.first_name, member.last_name].filter(Boolean).join(" ") || member.email;
                return (
                  <button
                    key={member.user_id}
                    type="button"
                    aria-pressed={on}
                    disabled={!on && picked.length >= MAX_CHALLENGED}
                    onClick={() =>
                      setPicked((list) =>
                        on ? list.filter((id) => id !== member.user_id) : [...list, member.user_id]
                      )
                    }
                    className={cn(
                      "h-8 rounded-full border px-3 text-xs disabled:opacity-40",
                      on ? "border-primary bg-primary/10 font-semibold" : "hover:bg-muted"
                    )}
                  >
                    {name}
                  </button>
                );
              })}
            </div>
          </fieldset>
        ) : null}
        <p className="text-xs text-muted-foreground">{t("new.hint")}</p>
      </div>
      <GameFooter>
        <PrimaryButton
          className="flex-1"
          onClick={() => void submit()}
          disabled={create.isPending || (mustPick && picked.length === 0)}
        >
          {create.isPending ? <Loader2 className="size-3.5 animate-spin" /> : null}
          {t("new.create")}
        </PrimaryButton>
      </GameFooter>
    </div>
  );
}
