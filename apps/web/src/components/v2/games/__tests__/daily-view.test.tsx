import { act, fireEvent, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";
import messages from "../../../../../messages/pl.json";

const DAY = "2027-01-13";
const submit = vi.fn(async (input: { day: string; moves: number[] }) => ({
  score: 42,
  best: { score: 42, moves: input.moves, attempts: 1, longestChain: 0, cleared: false },
}));

// The real translations (the test setup replaces next-intl with keys)
vi.mock("next-intl", async (importOriginal) => await importOriginal());
vi.mock("@/hooks/queries/games", () => ({
  useDailyChain: (_org: string, period: string) => ({
    isLoading: false,
    data: {
      day: DAY,
      mine: null,
      period,
      ranking: [{ userId: "me", score: 42, days: 1, best: 42 }],
    },
  }),
  useSubmitDailyChain: () => ({ mutateAsync: submit, isPending: false }),
}));
vi.mock("@/components/v2/messages/chat-provider", () => ({
  useChat: () => ({ orgId: "org", meId: "me" }),
}));
vi.mock("../use-game-people", () => ({
  useGamePeople: () => ({ meId: "me", fullName: () => "Ty", shortName: () => "Ty" }),
}));

import { DailyChainView } from "../daily/daily-view";

function renderView(tab: "play" | "ranking" = "play") {
  return render(
    <NextIntlClientProvider locale="pl" messages={messages}>
      <DailyChainView tab={tab} />
    </NextIntlClientProvider>
  );
}

describe("DailyChainView", () => {
  beforeEach(() => {
    submit.mockClear();
    window.localStorage.clear();
    // No animation: every move lands at once
    window.matchMedia = vi.fn().mockReturnValue({ matches: true }) as never;
  });

  it("plays the day's moves and sends the finished attempt", async () => {
    renderView();
    expect(screen.getByText(/Jedna plansza dziś dla wszystkich/)).toBeTruthy();
    for (let move = 0; move < 10; move++) {
      const empty = screen.getAllByRole("button", { name: /puste|Ty/ })[0]!;
      await act(async () => {
        fireEvent.click(empty);
      });
    }
    expect(submit).toHaveBeenCalledTimes(1);
    expect(submit.mock.calls[0]![0].day).toBe(DAY);
    expect(submit.mock.calls[0]![0].moves.length).toBeLessThanOrEqual(10);
    expect(screen.getByTestId("daily-result")).toBeTruthy();
    expect(screen.getByText("Nowy rekord dnia!")).toBeTruthy();
  });

  it("shows the ranking", () => {
    renderView("ranking");
    expect(screen.getByTestId("daily-ranking").textContent).toContain("42");
  });
});
