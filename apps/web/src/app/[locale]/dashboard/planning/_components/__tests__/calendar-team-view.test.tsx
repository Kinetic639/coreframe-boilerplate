import { fireEvent, render, screen, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it, vi } from "vitest";
import pl from "../../../../../../../messages/pl.json";
import type { CalendarEvent, SchedulerTeamViewContext } from "@/components/primitives/scheduler";
import type { PlanningAbsence } from "@/lib/types/planning-absences";
import { CalendarTeamView } from "../calendar-team-view";

vi.unmock("next-intl");

const days = Array.from({ length: 7 }, (_, index) => new Date(2026, 11, 21 + index));
const members = [
  { user_id: "me", name: "Michał K", email: "m@x.pl" },
  { user_id: "anna", name: "Anna N", email: "a@x.pl" },
];
const task = {
  id: "planning_task:1",
  title: "Kompletacja B2B",
  start: new Date(2026, 11, 21, 8),
  end: new Date(2026, 11, 21, 18),
  category: "task",
  color: "#10b981",
  sourceType: "planning_task",
  sourceModule: "planning",
  metadata: { assignedTo: "me" },
} as CalendarEvent;
const absence: PlanningAbsence = {
  id: "abs",
  userId: "anna",
  kind: "vacation",
  startDate: "2026-12-21",
  endDate: "2026-12-23",
  status: "requested",
  note: null,
  approvedBy: null,
  createdBy: "anna",
};

function renderView(overrides: Partial<React.ComponentProps<typeof CalendarTeamView>> = {}) {
  const context: SchedulerTeamViewContext = {
    days,
    events: [task],
    backgroundEvents: [
      {
        id: "holiday-2026-12-25",
        title: "Boże Narodzenie",
        start: new Date(2026, 11, 25),
        end: new Date(2026, 11, 26),
        color: "#f43f5e",
        type: "holiday",
      },
    ],
    showBackgroundEvents: true,
    onSelectEvent: vi.fn(),
    onCellClick: vi.fn(),
  };
  const props = {
    context,
    members,
    absences: [absence],
    currentUserId: "me",
    canManageAbsences: false,
    onAddAbsence: vi.fn(),
    onOpenAbsence: vi.fn(),
    ...overrides,
  };
  render(
    <NextIntlClientProvider locale="pl" messages={pl}>
      <CalendarTeamView {...props} />
    </NextIntlClientProvider>
  );
  return props;
}

describe("CalendarTeamView", () => {
  it("shows people, their load, holidays and absences", () => {
    const props = renderView();
    const mine = document.querySelector('[data-team-row="me"]') as HTMLElement;
    expect(within(mine).getByText("Michał K")).toBeTruthy();
    // 10 h planned on an 8 h day; 4 working days (25.12 is the holiday given here).
    expect(within(mine).getByText("10 / 8 h")).toBeTruthy();
    expect(within(mine).getByText("10 / 32 h w tygodniu")).toBeTruthy();
    expect(screen.getAllByText("Boże Narodzenie").length).toBeGreaterThan(0);

    const anna = document.querySelector('[data-team-row="anna"]') as HTMLElement;
    fireEvent.click(within(anna).getByText("Urlop · wniosek"));
    expect(props.onOpenAbsence).toHaveBeenCalledWith(absence);

    fireEvent.click(within(mine).getByText("Kompletacja B2B"));
    expect(props.context.onSelectEvent).toHaveBeenCalledWith(task);
  });

  it("offers adding an absence for oneself, and for others only to managers", () => {
    renderView();
    expect(screen.getAllByLabelText("Dodaj nieobecność: Michał K").length).toBeGreaterThan(0);
    expect(screen.queryAllByLabelText("Dodaj nieobecność: Anna N")).toHaveLength(0);
  });

  it("lets a manager add for anyone", () => {
    const props = renderView({ canManageAbsences: true });
    fireEvent.click(screen.getAllByLabelText("Dodaj nieobecność: Anna N")[0]);
    expect(props.onAddAbsence).toHaveBeenCalledWith("anna", "2026-12-21");
  });
});
