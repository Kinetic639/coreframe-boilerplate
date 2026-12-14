"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { ArrowLeft, Gamepad2, Loader2, X } from "lucide-react";
import { toast } from "react-toastify";
import { cn } from "@/lib/utils";
import { useChatPeople } from "@/hooks/queries/messages";
import {
  useCancelGame,
  useCreateGame,
  useDeclineGame,
  useGame,
  useGames,
  useGamesAvailable,
  useJoinGame,
  useLeaveGameLobby,
  useStartGame,
} from "@/hooks/queries/games";
import { gameName } from "@/lib/games/names";
import type { GamePlayer, GameSummary } from "@/lib/games/types";
import { useGamesWindowStore, type GamesView } from "@/lib/stores/v2/games-window-store";
import { useChat } from "@/components/v2/messages/chat-provider";

type GamesTranslator = ReturnType<typeof useTranslations<"games">>;

const LENGTHS = ["short", "standard", "long"] as const;

/**
 * The games window (hidden games): next to the chat windows on a desktop
 * (420×560), full screen on a phone. Opened by "/gra", "/gry" and the
 * invitation card. This first version holds the list of my games, a new
 * lobby and the lobby itself; the board comes with the game views.
 */
export function GamesWindow() {
  const t = useTranslations("games");
  const view = useGamesWindowStore((s) => s.view);
  const open = useGamesWindowStore((s) => s.open);
  const close = useGamesWindowStore((s) => s.close);
  const { orgId } = useChat();
  const available = useGamesAvailable(orgId);

  if (!view || !available) return null;

  const title =
    view.kind === "list"
      ? t("window.title")
      : view.kind === "new"
        ? t("new.title")
        : t("window.title");

  return (
    <section
      aria-label={t("window.title")}
      className={cn(
        "pointer-events-auto fixed inset-0 z-50 flex flex-col overflow-hidden bg-background",
        "lg:static lg:inset-auto lg:z-auto lg:h-[560px] lg:w-[420px] lg:rounded-t-md lg:border lg:border-b-0 lg:border-primary/35 lg:border-t-2 lg:border-t-primary lg:shadow-[0_-8px_28px_-6px_rgba(0,0,0,0.35)]"
      )}
      data-testid="games-window"
    >
      <header className="flex h-[38px] shrink-0 items-center gap-1.5 border-b border-b-primary/20 bg-primary/10 pl-2 pr-1">
        {view.kind !== "list" ? (
          <button
            type="button"
            aria-label={t("window.back")}
            title={t("window.back")}
            onClick={() => open({ kind: "list" })}
            className="flex size-6 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <ArrowLeft className="size-3.5" />
          </button>
        ) : (
          <Gamepad2 className="ml-1 size-4 text-primary" aria-hidden />
        )}
        <h2 className="min-w-0 flex-1 truncate text-xs font-semibold">{title}</h2>
        <button
          type="button"
          aria-label={t("window.close")}
          title={t("window.close")}
          onClick={close}
          className="flex size-6 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <X className="size-3.5" />
        </button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto p-3 text-xs">
        <GamesWindowBody view={view} />
      </div>
    </section>
  );
}

function GamesWindowBody({ view }: { view: GamesView }) {
  if (view.kind === "new") return <NewGameView conversationId={view.conversationId} />;
  if (view.kind === "game") return <GameView gameId={view.gameId} />;
  return <GamesListView />;
}

function useErrorToast() {
  const t = useTranslations("games");
  return (error: unknown) => {
    const code = error instanceof Error ? error.message : "failed";
    toast.error(t.has(`errors.${code}`) ? t(`errors.${code}`) : t("errors.failed"));
  };
}

function statusLabel(game: GameSummary, meId: string, t: GamesTranslator) {
  if (game.status === "active" && game.turnUserIds.includes(meId)) return t("status.yourTurn");
  return t(`status.${game.status}`);
}

function GamesListView() {
  const t = useTranslations("games");
  const { orgId, meId } = useChat();
  const games = useGames(orgId);
  const open = useGamesWindowStore((s) => s.open);

  if (games.isLoading) return <Loader2 className="mx-auto size-4 animate-spin" />;
  const list = games.data ?? [];
  if (list.length === 0) return <p className="text-muted-foreground">{t("list.empty")}</p>;

  return (
    <ul className="flex flex-col gap-1" data-testid="games-list">
      {list.map((game) => {
        const myTurn = game.status === "active" && game.turnUserIds.includes(meId);
        const playing = game.players.filter((p) => p.status !== "declined" && p.status !== "left");
        return (
          <li key={game.id}>
            <button
              type="button"
              onClick={() => open({ kind: "game", gameId: game.id })}
              className="flex w-full items-center gap-2 rounded-md border px-2 py-1.5 text-left hover:bg-muted"
            >
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{gameName(game.gameKey)}</span>
                <span className="text-[11px] text-muted-foreground">
                  {t("list.players", { count: playing.length })}
                </span>
              </span>
              <span
                className={cn(
                  "shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium",
                  myTurn ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"
                )}
              >
                {statusLabel(game, meId, t)}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function NewGameView({ conversationId }: { conversationId: string }) {
  const t = useTranslations("games");
  const create = useCreateGame();
  const open = useGamesWindowStore((s) => s.open);
  const onError = useErrorToast();
  const [length, setLength] = useState<(typeof LENGTHS)[number]>("standard");

  const submit = async () => {
    try {
      const game = await create.mutateAsync({
        gameKey: "chain-reaction",
        config: { length, geometry: "auto" },
        conversationId,
        clientId: crypto.randomUUID(),
      });
      open({ kind: "game", gameId: game.id });
    } catch (error) {
      onError(error);
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="rounded-md border p-2">
        <p className="font-semibold">{gameName("chain-reaction")}</p>
        <p className="text-[11px] text-muted-foreground">{t("new.chainReaction")}</p>
      </div>
      <fieldset className="flex flex-col gap-1">
        <legend className="mb-1 font-medium">{t("new.length")}</legend>
        <div className="flex gap-1">
          {LENGTHS.map((value) => (
            <button
              key={value}
              type="button"
              aria-pressed={length === value}
              onClick={() => setLength(value)}
              className={cn(
                "flex-1 rounded-md border px-2 py-1",
                length === value ? "border-primary bg-primary/10 font-medium" : "hover:bg-muted"
              )}
            >
              {t(`length.${value}`)}
            </button>
          ))}
        </div>
      </fieldset>
      <p className="text-[11px] text-muted-foreground">{t("new.hint")}</p>
      <button
        type="button"
        onClick={() => void submit()}
        disabled={create.isPending}
        className="flex h-8 items-center justify-center gap-1 rounded bg-primary px-3 font-semibold text-primary-foreground disabled:opacity-50"
      >
        {create.isPending ? <Loader2 className="size-3 animate-spin" /> : null}
        {t("new.create")}
      </button>
    </div>
  );
}

function GameView({ gameId }: { gameId: string }) {
  const t = useTranslations("games");
  const { orgId, meId } = useChat();
  const game = useGame(gameId);
  const people = useChatPeople(orgId).data;
  const join = useJoinGame();
  const decline = useDeclineGame();
  const leave = useLeaveGameLobby();
  const cancel = useCancelGame();
  const start = useStartGame();
  const onError = useErrorToast();

  if (game.isLoading) return <Loader2 className="mx-auto size-4 animate-spin" />;
  if (!game.data) {
    return <p className="text-muted-foreground">{t("game.notAvailable")}</p>;
  }
  const data = game.data;
  const me = data.players.find((p) => p.userId === meId);
  const creator = data.createdBy === meId;
  const joined = data.players.filter((p) => p.status === "joined");
  const busy =
    join.isPending || decline.isPending || leave.isPending || cancel.isPending || start.isPending;

  const nameOf = (player: GamePlayer) => {
    if (player.userId === meId) return t("game.you");
    const person = people?.find((p) => p.userId === player.userId);
    if (!person) return t("game.someone");
    return [person.firstName, person.lastName].filter(Boolean).join(" ") || person.email || "";
  };
  const act = (fn: () => Promise<unknown>) => () => void fn().catch(onError);

  return (
    <div className="flex flex-col gap-3" data-testid="game-view">
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-sm font-semibold">
          {gameName(data.gameKey)}
        </span>
        <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
          {statusLabel(data, meId, t)}
        </span>
      </div>
      <ul className="flex flex-col gap-1">
        {data.players
          .filter((p) => p.status !== "declined" && p.status !== "left")
          .map((player) => (
            <li key={player.userId} className="flex items-center gap-2 rounded border px-2 py-1">
              <span className="min-w-0 flex-1 truncate">{nameOf(player)}</span>
              <span className="text-[10px] text-muted-foreground">
                {t(`player.${player.status}`)}
              </span>
            </li>
          ))}
      </ul>
      {data.status === "lobby" ? (
        <div className="flex flex-wrap gap-1">
          {!me || me.status === "invited" ? (
            <button
              type="button"
              disabled={busy}
              onClick={act(() => join.mutateAsync({ gameId }))}
              className="h-7 rounded bg-primary px-3 font-semibold text-primary-foreground disabled:opacity-50"
            >
              {t("game.join")}
            </button>
          ) : null}
          {me?.status === "invited" ? (
            <button
              type="button"
              disabled={busy}
              onClick={act(() => decline.mutateAsync({ gameId }))}
              className="h-7 rounded border px-3 disabled:opacity-50"
            >
              {t("game.decline")}
            </button>
          ) : null}
          {creator ? (
            <>
              <button
                type="button"
                disabled={busy || joined.length < data.minPlayers}
                onClick={act(() => start.mutateAsync({ gameId }))}
                className="h-7 rounded bg-primary px-3 font-semibold text-primary-foreground disabled:opacity-50"
              >
                {t("game.start")}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={act(() => cancel.mutateAsync({ gameId }))}
                className="h-7 rounded border px-3 disabled:opacity-50"
              >
                {t("game.cancel")}
              </button>
            </>
          ) : me?.status === "joined" ? (
            <button
              type="button"
              disabled={busy}
              onClick={act(() => leave.mutateAsync({ gameId }))}
              className="h-7 rounded border px-3 disabled:opacity-50"
            >
              {t("game.leave")}
            </button>
          ) : null}
        </div>
      ) : (
        <p className="text-muted-foreground">{t("game.boardSoon")}</p>
      )}
    </div>
  );
}
