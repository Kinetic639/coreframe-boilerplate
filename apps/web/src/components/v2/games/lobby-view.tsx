"use client";

import { useEffect, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { Loader2, Search, Settings2, UserPlus, X } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  useCancelGame,
  useDeclineGame,
  useInviteToGame,
  useJoinGame,
  useLeaveGameLobby,
  useRequestRematch,
  useSetGameConfig,
  useStartGame,
  useTakeGameHost,
} from "@/hooks/queries/games";
import { useChatPeople, useConversation } from "@/hooks/queries/messages";
import { effectiveStatus, formatCountdown, isChallengeOpen } from "@/lib/games/challenges";
import {
  BOARD_SHAPES,
  BOARD_SIZES,
  GAME_LENGTH_SETTINGS,
  boardDimensions,
  boardFor,
  configFromSettings,
  settingsFromConfig,
  type ChainReactionSettings,
} from "@/lib/games/chain-reaction-settings";
import { gameName } from "@/lib/games/names";
import { seatColor } from "@/lib/games/colors";
import type { GameDetail, GamePlayer } from "@/lib/games/types";
import { useGamesWindowStore } from "@/lib/stores/v2/games-window-store";
import { useChat } from "@/components/v2/messages/chat-provider";
import { useGameChannel } from "./game-channel";
import { GameConversation } from "./game-conversation";
import { GameFooter, PrimaryButton, SecondaryButton, SeatDot } from "./game-ui";
import { gameSeats } from "./games-list-view";
import { useGameErrorToast } from "./use-game-error";
import { useGamePeople } from "./use-game-people";
import { useNow } from "./use-now";

type Panel = "settings" | "invite" | null;

/** The host has had the room closed in their app this long: a player may take over */
const HOST_GONE_MS = 60_000;
/** One rematch request a minute (as the server) */
const REMATCH_REQUEST_MS = 60_000;

/** Since when the host has been away from the room (presence), or null */
function useHostGoneSince(hostId: string): number | null {
  const { present } = useGameChannel();
  const here = present === null || present.has(hostId);
  const [since, setSince] = useState<number | null>(null);
  useEffect(() => setSince(here ? null : Date.now()), [here]);
  return since;
}

/**
 * A lobby: the game and its settings, who is in and who was challenged, and
 * the lobby's own chat. The host picks the game's settings, challenges
 * people (those from the conversation the lobby was opened in come first),
 * starts the game or closes the lobby.
 */
export function LobbyView({ game }: { game: GameDetail }) {
  const t = useTranslations("games");
  const { meId, fullName } = useGamePeople();
  const join = useJoinGame();
  const decline = useDeclineGame();
  const leave = useLeaveGameLobby();
  const cancel = useCancelGame();
  const start = useStartGame();
  const invite = useInviteToGame();
  const requestRematch = useRequestRematch();
  const takeHost = useTakeGameHost();
  const closeWindow = useGamesWindowStore((s) => s.close);
  const onError = useGameErrorToast();
  const [panel, setPanel] = useState<Panel>(null);

  const me = game.players.find((p) => p.userId === meId);
  const host = game.createdBy === meId;
  const hostGoneSince = useHostGoneSince(game.createdBy);
  const myRequest = me?.rematchRequestedAt ? Date.parse(me.rematchRequestedAt) : null;
  const waiting = game.players.some((p) => p.status === "invited");
  const now = useNow(waiting || hostGoneSince !== null || myRequest !== null);
  const canTakeHost =
    !host &&
    me?.status === "joined" &&
    hostGoneSince !== null &&
    now - hostGoneSince >= HOST_GONE_MS;
  const requestedRecently = myRequest !== null && now - myRequest < REMATCH_REQUEST_MS;
  const seats = gameSeats(game).filter((p) => effectiveStatus(p, now) !== "expired");
  const gone = game.players.filter((p) => {
    const status = effectiveStatus(p, now);
    return status === "declined" || status === "expired";
  });
  const joined = game.players.filter((p) => p.status === "joined");
  const free = Math.max(game.maxPlayers - seats.length, 0);
  const myChallengeOpen = me ? isChallengeOpen(me, now) : false;
  const inChat = me?.status === "joined" && !!game.chatConversationId;
  const busy =
    join.isPending ||
    decline.isPending ||
    leave.isPending ||
    cancel.isPending ||
    start.isPending ||
    invite.isPending ||
    requestRematch.isPending ||
    takeHost.isPending;
  const act = (fn: () => Promise<unknown>) => () => void fn().catch(onError);
  const challenge = (userId: string) =>
    invite.mutateAsync({ gameId: game.id, userIds: [userId] }).catch(onError);

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="lobby-view">
      <div className="flex shrink-0 flex-col gap-2 border-b px-3 py-2 text-[13px]">
        <div className="flex items-center gap-2">
          <span className="min-w-0 flex-1 truncate">
            <b>{gameName(game.gameKey)}</b>{" "}
            <span className="text-xs text-muted-foreground">· {useSettingsSummary(game)}</span>
          </span>
          {host ? (
            <button
              type="button"
              onClick={() => setPanel(panel === "settings" ? null : "settings")}
              aria-pressed={panel === "settings"}
              className={cn(
                "flex h-7 items-center gap-1 rounded border px-2 text-[11px] hover:bg-muted",
                panel === "settings" && "border-primary bg-primary/10"
              )}
              data-testid="lobby-settings-toggle"
            >
              <Settings2 className="size-3.5" />
              {t("lobby.settings")}
            </button>
          ) : null}
        </div>
        <ul className="flex flex-wrap items-center gap-1.5" aria-label={t("lobby.playersLabel")}>
          {seats.map((player, index) => (
            <li
              key={player.userId}
              className="flex h-7 items-center gap-1.5 rounded-full border px-2 text-xs"
            >
              <SeatDot color={seatColor(index)} size={10} />
              <span className="max-w-[110px] truncate font-medium">{fullName(player.userId)}</span>
              <span className="text-[10px] text-muted-foreground">
                {player.userId === game.createdBy
                  ? t("lobby.host")
                  : player.rematchRequestedAt
                    ? t("lobby.wantsRematch")
                    : player.status === "invited" && player.inviteExpiresAt
                      ? formatCountdown(Date.parse(player.inviteExpiresAt) - now)
                      : null}
              </span>
            </li>
          ))}
          {host
            ? gone.map((player) => (
                <li
                  key={player.userId}
                  className="flex h-7 items-center gap-1 rounded-full border border-dashed px-2 text-xs text-muted-foreground"
                  data-testid="lobby-gone"
                >
                  <span className="max-w-[100px] truncate line-through">
                    {fullName(player.userId)}
                  </span>
                  <span className="text-[10px] text-destructive">
                    {effectiveStatus(player, now) === "declined"
                      ? t("lobby.declined")
                      : t("lobby.noAnswer")}
                  </span>
                </li>
              ))
            : null}
          {host && free > 0 ? (
            <li>
              <button
                type="button"
                onClick={() => setPanel(panel === "invite" ? null : "invite")}
                aria-pressed={panel === "invite"}
                className="flex h-7 items-center gap-1 rounded-full border border-primary/50 px-2.5 text-xs font-medium text-primary hover:bg-primary/10"
                data-testid="lobby-invite-toggle"
              >
                <UserPlus className="size-3.5" />
                {t("lobby.invitePeople")}
              </button>
            </li>
          ) : null}
        </ul>
      </div>

      <div className="relative flex min-h-0 flex-1 flex-col">
        {inChat && game.chatConversationId ? (
          <GameConversation gameId={game.id} conversationId={game.chatConversationId} />
        ) : (
          <p className="m-auto max-w-[260px] p-4 text-center text-xs leading-relaxed text-muted-foreground">
            {myChallengeOpen
              ? t("lobby.invite", { name: fullName(game.createdBy), game: gameName(game.gameKey) })
              : game.chatConversationId
                ? t("lobby.chatAfterJoin")
                : t("lobby.noChat")}
          </p>
        )}
        {panel === "settings" && host ? (
          <LobbyPanel title={t("lobby.settings")} onClose={() => setPanel(null)}>
            <SettingsForm game={game} />
          </LobbyPanel>
        ) : null}
        {panel === "invite" && host ? (
          <LobbyPanel title={t("lobby.invitePeople")} onClose={() => setPanel(null)}>
            <InviteList
              game={game}
              free={free}
              now={now}
              busy={invite.isPending}
              onChallenge={challenge}
            />
          </LobbyPanel>
        ) : null}
      </div>

      <GameFooter>
        {host ? (
          <>
            <SecondaryButton
              disabled={busy}
              onClick={act(() => cancel.mutateAsync({ gameId: game.id }))}
            >
              {t("lobby.close")}
            </SecondaryButton>
            <PrimaryButton
              className="flex-1"
              disabled={busy || joined.length < game.minPlayers}
              title={joined.length < game.minPlayers ? t("lobby.waitingForPlayers") : undefined}
              onClick={act(() => start.mutateAsync({ gameId: game.id }))}
            >
              {start.isPending ? <Loader2 className="size-3.5 animate-spin" /> : null}
              {t("lobby.start", { count: joined.length })}
            </PrimaryButton>
          </>
        ) : me?.status === "joined" ? (
          <>
            <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
              {canTakeHost ? t("lobby.hostGone") : t("lobby.waitingForHost")}
            </span>
            <SecondaryButton
              disabled={busy}
              onClick={act(() => leave.mutateAsync({ gameId: game.id }))}
            >
              {t("game.leave")}
            </SecondaryButton>
            {canTakeHost ? (
              <PrimaryButton
                disabled={busy}
                onClick={act(() => takeHost.mutateAsync({ gameId: game.id }))}
              >
                {t("lobby.takeHost")}
              </PrimaryButton>
            ) : game.rematchOf ? (
              <PrimaryButton
                disabled={busy || requestedRecently}
                onClick={act(() => requestRematch.mutateAsync({ gameId: game.id }))}
              >
                {requestedRecently ? t("lobby.rematchRequested") : t("lobby.requestRematch")}
              </PrimaryButton>
            ) : null}
          </>
        ) : myChallengeOpen && free > 0 ? (
          <>
            <SecondaryButton
              disabled={busy}
              // Declined: the challenge disappears for me completely
              onClick={act(async () => {
                await decline.mutateAsync({ gameId: game.id });
                closeWindow();
              })}
            >
              {t("game.decline")}
            </SecondaryButton>
            <PrimaryButton
              className="flex-1"
              disabled={busy}
              onClick={act(() => join.mutateAsync({ gameId: game.id }))}
            >
              {join.isPending ? <Loader2 className="size-3.5 animate-spin" /> : null}
              {t("lobby.join")}
            </PrimaryButton>
          </>
        ) : (
          <span className="text-xs text-muted-foreground">
            {myChallengeOpen ? t("lobby.full") : t("lobby.closed")}
          </span>
        )}
      </GameFooter>
    </div>
  );
}

/** "Kwadrat 7 × 7 · Standardowa" */
function useSettingsSummary(game: GameDetail): string {
  const t = useTranslations("games");
  const settings = settingsFromConfig(game.config);
  const length = t(`length.${settings.length}`);
  if (settings.shape === "auto") return `${t("settings.shape.auto")} · ${length}`;
  const board = boardFor(settings.shape, settings.size);
  return `${t(`settings.shape.${settings.shape}`)} ${boardDimensions(board)} · ${length}`;
}

function LobbyPanel({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const t = useTranslations("games");
  return (
    <div className="absolute inset-0 z-10 flex flex-col bg-background" data-testid="lobby-panel">
      <div className="flex h-9 shrink-0 items-center gap-2 border-b px-3 text-xs font-semibold">
        <span className="flex-1">{title}</span>
        <button
          type="button"
          aria-label={t("window.close")}
          title={t("window.close")}
          onClick={onClose}
          className="flex size-7 items-center justify-center rounded hover:bg-muted"
        >
          <X className="size-3.5" />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-3 text-[13px]">{children}</div>
    </div>
  );
}

function OptionRow<T extends string>({
  legend,
  options,
  value,
  label,
  onChange,
  disabled,
}: {
  legend: string;
  options: readonly T[];
  value: T;
  label: (value: T) => string;
  onChange: (value: T) => void;
  disabled?: boolean;
}) {
  return (
    <fieldset className="flex flex-col gap-1.5">
      <legend className="mb-1.5 text-xs font-semibold">{legend}</legend>
      <div className="flex flex-wrap gap-1.5">
        {options.map((option) => (
          <button
            key={option}
            type="button"
            aria-pressed={value === option}
            disabled={disabled}
            onClick={() => onChange(option)}
            className={cn(
              "h-9 min-w-[72px] flex-1 rounded-md border px-2 text-xs disabled:opacity-60",
              value === option
                ? "border-2 border-primary bg-primary/10 font-semibold"
                : "hover:bg-muted"
            )}
          >
            {label(option)}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

/** The host's choices: the game, the board's shape and size, the length */
function SettingsForm({ game }: { game: GameDetail }) {
  const t = useTranslations("games");
  const setConfig = useSetGameConfig();
  const onError = useGameErrorToast();
  const [draft, setDraft] = useState<ChainReactionSettings>(() => settingsFromConfig(game.config));

  const update = (patch: Partial<ChainReactionSettings>) => {
    const next = { ...draft, ...patch };
    setDraft(next);
    setConfig.mutateAsync({ gameId: game.id, config: configFromSettings(next) }).catch((error) => {
      setDraft(settingsFromConfig(game.config));
      onError(error);
    });
  };

  return (
    <div className="flex flex-col gap-4" data-testid="lobby-settings">
      <OptionRow
        legend={t("settings.game")}
        options={["chain-reaction"] as const}
        value="chain-reaction"
        label={(key) => gameName(key)}
        onChange={() => {}}
      />
      <OptionRow
        legend={t("settings.shapeLabel")}
        options={BOARD_SHAPES}
        value={draft.shape}
        label={(shape) => t(`settings.shape.${shape}`)}
        onChange={(shape) => update({ shape })}
      />
      {draft.shape === "auto" ? (
        <>
          <OptionRow
            legend={t("new.length")}
            options={GAME_LENGTH_SETTINGS}
            value={draft.length}
            label={(length) => t(`length.${length}`)}
            onChange={(length) => update({ length })}
          />
          <p className="text-xs leading-relaxed text-muted-foreground">{t("settings.autoHint")}</p>
        </>
      ) : (
        <OptionRow
          legend={t("settings.sizeLabel")}
          options={BOARD_SIZES}
          value={draft.size}
          label={(size) =>
            `${t(`settings.size.${size}`)} (${boardDimensions(boardFor(draft.shape as "square", size))})`
          }
          onChange={(size) => update({ size })}
        />
      )}
      <p className="text-xs text-muted-foreground">{t("new.chainReaction")}</p>
    </div>
  );
}

interface Candidate {
  userId: string;
  name: string;
  fromChat: boolean;
}

/**
 * Whom to challenge: people from the conversation the lobby was opened in
 * first, then everyone else, with a search box
 */
function InviteList({
  game,
  free,
  now,
  busy,
  onChallenge,
}: {
  game: GameDetail;
  free: number;
  now: number;
  busy: boolean;
  onChallenge: (userId: string) => void;
}) {
  const t = useTranslations("games");
  const { orgId, meId } = useChat();
  const people = useChatPeople(orgId).data;
  const origin = useConversation(game.conversationId ?? null).data;
  const [query, setQuery] = useState("");

  const candidates = useMemo(() => {
    const fromChat = new Set(
      (origin?.members ?? []).filter((m) => !m.left_at).map((m) => m.user_id)
    );
    const list: Candidate[] = (people ?? [])
      .filter((p) => p.userId !== meId)
      .map((p) => ({
        userId: p.userId,
        name: [p.firstName, p.lastName].filter(Boolean).join(" ") || p.email || "",
        fromChat: fromChat.has(p.userId),
      }));
    const q = query.trim().toLowerCase();
    return list
      .filter((c) => !q || c.name.toLowerCase().includes(q))
      .sort((a, b) => Number(b.fromChat) - Number(a.fromChat) || a.name.localeCompare(b.name));
  }, [meId, origin, people, query]);

  const byUser = new Map<string, GamePlayer>(game.players.map((p) => [p.userId, p]));
  const fromChat = candidates.filter((c) => c.fromChat);
  const others = candidates.filter((c) => !c.fromChat);

  const row = (candidate: Candidate) => {
    const player = byUser.get(candidate.userId);
    const status = player ? effectiveStatus(player, now) : null;
    const inLobby = status === "joined" || status === "invited";
    return (
      <li key={candidate.userId} className="flex min-h-10 items-center gap-2 rounded-md px-1.5">
        <span className="min-w-0 flex-1 truncate">{candidate.name}</span>
        {inLobby ? (
          <span className="text-[11px] text-muted-foreground">
            {status === "joined"
              ? t("lobby.inLobby")
              : t("lobby.waitingFor", {
                  time: formatCountdown(Date.parse(player?.inviteExpiresAt ?? "") - now),
                })}
          </span>
        ) : (
          <button
            type="button"
            disabled={busy || free === 0}
            onClick={() => onChallenge(candidate.userId)}
            className="h-7 shrink-0 rounded bg-primary px-2.5 text-[11px] font-semibold text-primary-foreground disabled:opacity-50"
          >
            {status === "declined" || status === "expired" || status === "left"
              ? t("lobby.reinvite")
              : t("lobby.challenge")}
          </button>
        )}
      </li>
    );
  };

  return (
    <div className="flex flex-col gap-3" data-testid="lobby-invite">
      <label className="flex h-9 items-center gap-2 rounded-md border px-2.5 focus-within:border-primary">
        <Search className="size-3.5 text-muted-foreground" aria-hidden />
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t("lobby.searchPeople")}
          aria-label={t("lobby.searchPeople")}
          className="min-w-0 flex-1 bg-transparent text-[13px] outline-none"
        />
      </label>
      <p className="text-xs text-muted-foreground">
        {t("lobby.freeSeats", { count: free })} {t("lobby.challengeHint")}
      </p>
      {fromChat.length > 0 ? (
        <section>
          <h4 className="mb-1 text-[11px] font-semibold uppercase text-muted-foreground">
            {t("lobby.fromChat")}
          </h4>
          <ul>{fromChat.map(row)}</ul>
        </section>
      ) : null}
      {others.length > 0 ? (
        <section>
          <h4 className="mb-1 text-[11px] font-semibold uppercase text-muted-foreground">
            {fromChat.length > 0 ? t("lobby.otherPeople") : t("lobby.people")}
          </h4>
          <ul>{others.map(row)}</ul>
        </section>
      ) : null}
      {candidates.length === 0 ? (
        <p className="text-xs text-muted-foreground">{t("lobby.nobody")}</p>
      ) : null}
    </div>
  );
}
