"use client";

import { useLocale, useTranslations } from "next-intl";
import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { useGameStats } from "@/hooks/queries/games";
import { gameName } from "@/lib/games/names";
import { useGamesWindowStore } from "@/lib/stores/v2/games-window-store";
import { useChat } from "@/components/v2/messages/chat-provider";
import { useGamePeople } from "./use-game-people";

function Tile({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="flex flex-col gap-0.5 rounded-lg border p-2.5" title={hint}>
      <span className="text-[11px] text-muted-foreground">{label}</span>
      <span className="text-lg font-semibold tabular-nums">{value}</span>
    </div>
  );
}

/**
 * My statistics in this organization, from finished games: played, wins,
 * mean place, wins above expectation, head-to-head per person, recent games.
 * No rankings that compare people.
 */
export function StatsView() {
  const t = useTranslations("games");
  const locale = useLocale();
  const { orgId } = useChat();
  const stats = useGameStats(orgId);
  const open = useGamesWindowStore((s) => s.open);
  const { fullName } = useGamePeople();

  if (stats.isLoading) return <Loader2 className="mx-auto mt-8 size-4 animate-spin" />;
  const data = stats.data;
  if (!data || data.played === 0) {
    return <p className="p-3.5 text-[13px] text-muted-foreground">{t("stats.empty")}</p>;
  }
  const number = (value: number, digits = 1) =>
    value.toLocaleString(locale, { maximumFractionDigits: digits });
  const above = data.aboveExpectation;

  return (
    <div
      className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3.5 text-[13px]"
      data-testid="stats-view"
    >
      <div className="grid grid-cols-2 gap-2">
        <Tile label={t("stats.played")} value={number(data.played, 0)} />
        <Tile label={t("stats.wins")} value={number(data.wins, 0)} />
        <Tile
          label={t("stats.averagePlace")}
          value={data.averagePlace === null ? "–" : number(data.averagePlace)}
        />
        <Tile
          label={t("stats.aboveExpectation")}
          value={`${above > 0 ? "+" : ""}${number(above)}`}
          hint={t("stats.aboveExpectationHint")}
        />
      </div>
      <p className="text-xs leading-relaxed text-muted-foreground">
        {t("stats.aboveExpectationHint")}
      </p>

      {data.headToHead.length > 0 ? (
        <section className="flex flex-col gap-1.5">
          <h3 className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
            {t("stats.headToHead")}
          </h3>
          <ul className="flex flex-col gap-1">
            {data.headToHead.slice(0, 8).map((row) => (
              <li
                key={row.userId}
                className="flex items-center gap-2 rounded-md border px-2.5 py-1.5"
              >
                <span className="min-w-0 flex-1 truncate">{fullName(row.userId)}</span>
                <span className="font-semibold tabular-nums">
                  {row.wins} : {row.losses}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className="flex flex-col gap-1.5">
        <h3 className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
          {t("stats.recent")}
        </h3>
        <ul className="flex flex-col gap-1">
          {data.recent.map((game) => (
            <li key={game.gameId}>
              <button
                type="button"
                onClick={() => open({ kind: "game", gameId: game.gameId })}
                className="flex w-full items-center gap-2 rounded-md border px-2.5 py-1.5 text-left hover:bg-muted"
              >
                <span className="min-w-0 flex-1 truncate">
                  {gameName(game.gameKey)}
                  <span className="text-muted-foreground">
                    {" · "}
                    {new Date(game.finishedAt).toLocaleDateString(locale, {
                      day: "numeric",
                      month: "short",
                    })}
                  </span>
                </span>
                <span
                  className={cn(
                    "rounded px-1.5 py-0.5 text-[11px] font-semibold",
                    game.place === 1
                      ? "bg-primary text-primary-foreground"
                      : "bg-muted text-muted-foreground"
                  )}
                >
                  {t("stats.place", { place: game.place, players: game.players })}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
