import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AnchorHTMLAttributes, ReactElement, ReactNode } from "react";
import { PlanningWidget } from "../_components/planning-widget";
import { homeCopy } from "../_lib/copy";
import type { HomePlanningSummary, WidgetResult } from "../_lib/model";

const planningRead = vi.fn();
const setTaskStartPinAction = vi.fn();

vi.mock("@/i18n/navigation", () => ({
  Link: ({
    href,
    children,
    ...props
  }: { href: unknown; children: ReactNode } & AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a href={typeof href === "string" ? href : "#"} {...props}>
      {children}
    </a>
  ),
}));
vi.mock("@/lib/planning/read", () => ({
  planningRead: (...args: unknown[]) => planningRead(...args),
}));
vi.mock("@/app/actions/planning/task-pins", () => ({
  setTaskStartPinAction: (...args: unknown[]) => setTaskStartPinAction(...args),
}));
vi.mock("react-toastify", () => ({ toast: { error: vi.fn() } }));

beforeEach(() => {
  planningRead.mockReset();
  setTaskStartPinAction.mockReset();
});
afterEach(cleanup);
const copy = homeCopy("pl");

function ready(data: HomePlanningSummary): Promise<WidgetResult<HomePlanningSummary>> {
  return Promise.resolve({ state: "ready", data });
}

function renderWithQuery(ui: ReactElement | null) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

const task = (id: string, title: string) =>
  ({ id, task_number: `PT-${id}`, title, due_at: null, icon: null, color: null }) as never;

function summary(patch: Partial<HomePlanningSummary> = {}): HomePlanningSummary {
  return {
    orgId: "org-1",
    userId: "user-1",
    branchId: "11111111-1111-4111-8111-111111111111",
    timeZone: "Europe/Warsaw",
    today: "2026-09-12",
    todayItems: [
      {
        id: "planning_task:task-1",
        title: "Przygotuj części",
        startAt: "2026-09-12T06:00:00.000Z",
        allDay: false,
        color: "#0d9488",
        category: "task",
        calendarSourceId: "source:planning_tasks",
        sourceModule: "planning",
        sourceType: "planning_task",
        sourceId: "task-1",
        metadata: {},
        calendarLabel: "Zadania",
        calendarColor: "#0d9488",
      } as never,
    ],
    tasks: [task("task-1", "Przygotuj części")],
    mineCount: 1,
    openCount: 3,
    inProgressCount: 1,
    pinnedIds: [],
    boards: [{ id: "board-1", title: "Serwis" }],
    board: {
      id: "board-1",
      title: "Serwis",
      columns: [{ id: "column-1", title: "W toku", color: "#0d9488", count: 2 }],
    },
    ...patch,
  };
}

describe("planning dashboard summary", () => {
  it("renders real calendar, task and board values", async () => {
    renderWithQuery(await PlanningWidget({ resultPromise: ready(summary()), copy, locale: "pl" }));
    expect(screen.getAllByText("Przygotuj części")).toHaveLength(2);
    const calendarLabel = screen.getAllByText("Zadania").find((node) => node.closest("a"));
    expect(calendarLabel).toBeInTheDocument();
    // The row's left edge takes the calendar's colour.
    expect(calendarLabel?.closest("a")?.querySelector("span[aria-hidden='true']")).toHaveStyle({
      background: "#0d9488",
    });
    expect(screen.getByText("W toku")).toBeInTheDocument();
    expect(screen.getByText("2")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: copy.openCalendar })).toBeInTheDocument();
    // The first render reads nothing more: it comes from the server.
    expect(planningRead).not.toHaveBeenCalled();
  });

  it("opens on everyone's tasks and switches to mine and to pinned ones", async () => {
    planningRead.mockResolvedValue({
      success: true,
      data: { rows: [task("task-2", "Moje zadanie")], totalCount: 1, page: 1, pageSize: 30 },
    });
    renderWithQuery(
      await PlanningWidget({
        resultPromise: ready(summary({ pinnedIds: ["task-9"] })),
        copy,
        locale: "pl",
      })
    );
    const tabs = screen.getAllByRole("radio").map((node) => node.textContent);
    expect(tabs.slice(3, 6)).toEqual([
      expect.stringContaining(copy.tabAll),
      expect.stringContaining(copy.tabMine),
      expect.stringContaining(copy.tabPinned),
    ]);
    expect(screen.getByRole("radio", { name: new RegExp(copy.tabAll) })).toBeChecked();

    fireEvent.click(screen.getByRole("radio", { name: new RegExp(copy.tabMine) }));
    expect(await screen.findByText("Moje zadanie")).toBeInTheDocument();
    expect(planningRead.mock.calls.at(-1)?.[3]).toMatchObject({
      status: ["open", "in_progress"],
      assignees: ["user-1"],
    });

    fireEvent.click(screen.getByRole("radio", { name: new RegExp(copy.tabPinned) }));
    await waitFor(() =>
      expect(planningRead.mock.calls.at(-1)?.[3]).toMatchObject({ task_ids: ["task-9"] })
    );
  });

  it("pins a task on Start", async () => {
    setTaskStartPinAction.mockResolvedValue({
      success: true,
      data: { taskId: "task-1", pinned: true },
    });
    renderWithQuery(await PlanningWidget({ resultPromise: ready(summary()), copy, locale: "pl" }));
    fireEvent.click(screen.getByRole("button", { name: copy.pinTask }));
    await waitFor(() =>
      expect(setTaskStartPinAction).toHaveBeenCalledWith({ taskId: "task-1", pinned: true })
    );
    expect(screen.getByRole("button", { name: copy.unpinTask })).toBeInTheDocument();
  });

  it("uses compact truthful empty states", async () => {
    renderWithQuery(
      await PlanningWidget({
        resultPromise: ready(
          summary({ todayItems: [], tasks: [], mineCount: 0, boards: [], board: null })
        ),
        copy,
        locale: "pl",
      })
    );
    expect(screen.getByText(copy.todayEmpty)).toBeInTheDocument();
    expect(screen.getByText(copy.taskListEmpty)).toBeInTheDocument();
    expect(screen.getAllByText(copy.kanbanEmpty).length).toBeGreaterThan(0);
  });

  it("omits planning content when its authorized read is unavailable", async () => {
    const result = Promise.resolve({ state: "unavailable" } as const);
    expect(await PlanningWidget({ resultPromise: result, copy, locale: "pl" })).toBeNull();
  });

  it("searches tasks from the header and hides the title while searching", async () => {
    planningRead.mockResolvedValue({
      success: true,
      data: { rows: [task("task-3", "Filtry hydrauliczne")], totalCount: 1, page: 1, pageSize: 30 },
    });
    renderWithQuery(await PlanningWidget({ resultPromise: ready(summary()), copy, locale: "pl" }));
    fireEvent.click(screen.getByRole("button", { name: copy.searchTasks }));
    const field = screen.getByRole("searchbox", { name: copy.searchTasks });
    expect(field).toHaveFocus();
    expect(screen.getByText(copy.tasks, { selector: "h2" })).toHaveAttribute("aria-hidden", "true");
    fireEvent.change(field, { target: { value: "filtry" } });
    expect(await screen.findByText("Filtry hydrauliczne")).toBeInTheDocument();
    expect(planningRead.mock.calls.at(-1)?.[1]).toMatchObject({ search: "filtry" });
    fireEvent.keyDown(field, { key: "Escape" });
    expect(screen.getByRole("button", { name: copy.searchTasks })).toBeInTheDocument();
  });
});
