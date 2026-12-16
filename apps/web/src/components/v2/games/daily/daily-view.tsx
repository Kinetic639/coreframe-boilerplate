"use client";

import { useCallback, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Loader2, RotateCcw, Trophy } from "lucide-react";
import type { DailyState } from "@repo/games/chain-reaction";
import { dailyScore } from "@repo/games/chain-reaction";
import { cn } from "@/lib/utils";
import { useDailyChain, useSubmitDailyChain } from "@/hooks/queries/games";
import { dailyDayAt, type DailyMine, type DailyPeriod } from "@/lib/games/daily";
import { useGamesWindowStore } from "@/lib/stores/v2/games-window-store";
import { useChat } from "@/components/v2/messages/chat-provider";
import { ChainReactionBoard } from "../chain-reaction/board";
import { GameFooter, PrimaryButton, SecondaryButton } from "../game-ui";
import { useGameErrorToast } from "../use-game-error";
import { useGamePeople } from "../use-game-people";
import { useDailyAttempt } from "./use-daily-attempt";

type Tab = "play" | "ranking";

/** Gold, silver and bronze places */
const PODIUM = ["text-amber-500", "text-slate-400", "text-orange-700"];

/**
 * Łańcuch dnia: the day's puzzle (one board for everyone, a fixed number of
 * moves) and the organization's ranking for the day, the week and all time.
 */
export function DailyChainView({ tab: initialTab = "play" }: { tab?: Tab }) {
  const t = useTranslations("games.daily");
  const [tab, setTab] = useState<Tab>(initialTab);
  const [period, setPeriod] = useState<DailyPeriod>("day");
  const { orgId } = useChat();
  const overview = useDailyChain(orgId, period);
  const day = overview.data?.day ?? dailyDayAt(new Date());

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="daily-chain-view">
      <div role="tablist" className="flex shrink-0 gap-1 border-b px-3.5 py-1.5">
        {(["play", "ranking"] as const).map((value) => (
          <button
            key={value}
            type="button"
            role="tab"
            aria-selected={tab === value}
            onClick={() => setTab(value)}
            className={cn(
              "h-8 rounded-md px-3 text-xs",
              tab === value
                ? "bg-primary/10 font-semibold text-foreground"
                : "text-muted-foreground hover:bg-muted"
            )}
          >
            {t(`tab.${value}`)}
          </button>
        ))}
      </div>
      {tab === "play" ? (
        orgId ? (
          <DailyPlay
            key={day}
            orgId={orgId}
            day={day}
            mine={overview.data?.mine ?? null}
            onRanking={() => {
              setPeriod("day");
              setTab("ranking");
            }}
          />
        ) : null
      ) : (
        <DailyRanking
          period={period}
          onPeriod={setPeriod}
          loading={overview.isLoading}
          rows={overview.data?.period === period ? overview.data.ranking : undefined}
        />
      )}
    </div>
  );
}

function DailyPlay({
  orgId,
  day,
  mine,
  onRanking,
}: {
  orgId: string;
  day: string;
  mine: DailyMine | null;
  onRanking: () => void;
}) {
  const t = useTranslations("games.daily");
  const tg = useTranslations("games");
  const locale = useLocale();
  const submit = useSubmitDailyChain();
  const onError = useGameErrorToast();
  const [submitted, setSubmitted] = useState<{ score: number; record: boolean } | null>(null);
  const [viewingBest, setViewingBest] = useState(false);

  const onFinished = useCallback(
    (finished: DailyState) => {
      const previous = mine?.score ?? null;
      setSubmitted(null);
      submit
        .mutateAsync({ day, moves: finished.moves })
        .then(({ score }) => setSubmitted({ score, record: previous === null || score > previous }))
        .catch(onError);
    },
    [day, mine?.score, onError, submit]
  );

  const { state, shown, animating, playable, score, lastMove, play, restart, showMoves } =
    useDailyAttempt(orgId, day, onFinished);

  const dayLabel = new Date(`${day}T12:00:00Z`).toLocaleDateString(locale, {
    day: "numeric",
    month: "long",
  });
  const movesLeft = state.puzzle.moves - state.moves.length;
  const done = state.finished && !animating;

  return (
    <>
      <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b px-3.5 py-2 text-xs">
        <span className="font-semibold">{t("title", { day: dayLabel })}</span>
        <span className="text-muted-foreground" aria-live="polite">
          {t("movesLeft", { count: movesLeft })}
        </span>
        <span className="ml-auto flex items-center gap-2">
          {lastMove && lastMove.points > 0 ? (
            <span
              key={lastMove.key}
              className="animate-in fade-in zoom-in-75 rounded-full bg-primary/10 px-2 py-0.5 font-semibold text-primary"
            >
              {t("gain", { points: lastMove.points, waves: lastMove.waves })}
            </span>
          ) : null}
          <span className="font-semibold tabular-nums">{t("points", { score: score.total })}</span>
        </span>
      </div>
      {state.moves.length === 0 && !viewingBest ? (
        <p className="shrink-0 border-b bg-muted/40 px-3.5 py-1.5 text-xs leading-relaxed text-muted-foreground">
          {t("intro", { moves: state.puzzle.moves })}
        </p>
      ) : null}
      <div className="flex min-h-0 flex-1 items-center justify-center p-2">
        <div className="aspect-square h-full max-h-full w-full max-w-full">
          <ChainReactionBoard
            spec={state.puzzle.board}
            owners={shown.owners}
            orbs={shown.orbs}
            turnSeat={state.finished ? null : 0}
            playable={viewingBest ? new Set() : playable}
            exploding={shown.exploding}
            lastCell={shown.lastCell}
            flights={shown.flights}
            flightSeat={shown.flightSeat}
            flightMs={shown.flightMs}
            landed={shown.landed}
            step={shown.step}
            ownerName={() => tg("game.you")}
            labels={{
              board: t("board"),
              cell: (cell, orbs, owner) =>
                orbs === 0
                  ? tg("play.cellEmpty", { row: cell.row + 1, col: cell.col + 1 })
                  : owner
                    ? tg("play.cell", { row: cell.row + 1, col: cell.col + 1, orbs, owner })
                    : t("cellGrey", { row: cell.row + 1, col: cell.col + 1, orbs }),
            }}
            onPlay={(cell) => {
              if (!viewingBest) play(cell);
            }}
          />
        </div>
      </div>
      {done && !viewingBest ? (
        <DailyResult state={state} pending={submit.isPending} submitted={submitted} best={mine} />
      ) : null}
      <GameFooter>
        <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
          {mine ? t("best", { score: mine.score, attempts: mine.attempts }) : t("noBest")}
        </span>
        {mine && !viewingBest && state.moves.length === 0 ? (
          <SecondaryButton
            className="h-9"
            onClick={() => {
              setViewingBest(true);
              showMoves(mine.moves);
            }}
          >
            {t("showBest")}
          </SecondaryButton>
        ) : null}
        {state.moves.length > 0 || viewingBest ? (
          <SecondaryButton
            className="h-9"
            disabled={animating}
            onClick={() => {
              setViewingBest(false);
              setSubmitted(null);
              restart();
            }}
          >
            <RotateCcw className="size-3.5" />
            {state.finished ? t("again") : t("restart")}
          </SecondaryButton>
        ) : null}
        {done ? (
          <PrimaryButton className="h-9" onClick={onRanking}>
            <Trophy className="size-3.5" />
            {t("tab.ranking")}
          </PrimaryButton>
        ) : null}
      </GameFooter>
    </>
  );
}

function DailyResult({
  state,
  pending,
  submitted,
  best,
}: {
  state: DailyState;
  pending: boolean;
  submitted: { score: number; record: boolean } | null;
  best: DailyMine | null;
}) {
  const t = useTranslations("games.daily");
  const score = dailyScore(state);
  return (
    <div
      className="shrink-0 border-t bg-primary/5 px-3.5 py-2.5 text-xs"
      data-testid="daily-result"
      aria-live="polite"
    >
      <div className="flex items-baseline gap-2">
        <span className="text-lg font-semibold tabular-nums">
          {t("points", { score: score.total })}
        </span>
        <span className="text-muted-foreground">
          {pending ? (
            <Loader2 className="inline size-3 animate-spin" />
          ) : submitted?.record ? (
            <span className="font-semibold text-primary">{t("record")}</span>
          ) : submitted && best ? (
            t("notRecord", { best: best.score })
          ) : null}
        </span>
      </div>
      <p className="mt-0.5 text-muted-foreground">
        {t("breakdown", {
          chain: score.chainPoints,
          cells: score.cellPoints,
          bonus: score.bonus,
          longest: score.longestChain,
        })}
        {score.cleared ? ` ${t("cleared")}` : ""}
      </p>
    </div>
  );
}

function DailyRanking({
  period,
  onPeriod,
  loading,
  rows,
}: {
  period: DailyPeriod;
  onPeriod: (period: DailyPeriod) => void;
  loading: boolean;
  rows: { userId: string; score: number; days: number; best: number }[] | undefined;
}) {
  const t = useTranslations("games.daily");
  const { meId, fullName } = useGamePeople();
  const open = useGamesWindowStore((s) => s.open);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-3.5 text-[13px]">
      <div className="flex gap-1" role="radiogroup" aria-label={t("period.label")}>
        {(["day", "week", "all"] as const).map((value) => (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={period === value}
            onClick={() => onPeriod(value)}
            className={cn(
              "h-8 flex-1 rounded-md border text-xs",
              period === value ? "border-primary bg-primary/10 font-semibold" : "hover:bg-muted"
            )}
          >
            {t(`period.${value}`)}
          </button>
        ))}
      </div>
      {loading || !rows ? (
        <Loader2 className="mx-auto mt-6 size-4 animate-spin" />
      ) : rows.length === 0 ? (
        <div className="flex flex-col items-center gap-3 p-4 text-center text-muted-foreground">
          <p>{t("rankingEmpty")}</p>
          <PrimaryButton onClick={() => open({ kind: "daily", tab: "play" })}>
            {t("play")}
          </PrimaryButton>
        </div>
      ) : (
        <ol className="flex flex-col gap-1" data-testid="daily-ranking">
          {rows.map((row, index) => {
            const place = index + 1;
            const me = row.userId === meId;
            return (
              <li
                key={row.userId}
                className={cn(
                  "flex items-center gap-2 rounded-md border px-2.5 py-1.5",
                  me && "border-primary/60 bg-primary/5"
                )}
              >
                <span
                  className={cn(
                    "w-6 shrink-0 text-center font-semibold tabular-nums",
                    PODIUM[place - 1] ?? "text-muted-foreground"
                  )}
                >
                  {place}
                </span>
                <span className={cn("min-w-0 flex-1 truncate", me && "font-semibold")}>
                  {fullName(row.userId)}
                </span>
                {period !== "day" ? (
                  <span className="text-[11px] text-muted-foreground">
                    {t("days", { count: row.days })}
                  </span>
                ) : null}
                <span className="font-semibold tabular-nums">{row.score}</span>
              </li>
            );
          })}
        </ol>
      )}
      <p className="mt-auto pt-2 text-[11px] leading-relaxed text-muted-foreground">
        {t(`period.${period}Hint`)}
      </p>
    </div>
  );
}
