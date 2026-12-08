import { fireEvent, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import pl from "../../../../../../../messages/pl.json";
import { useAppStoreV2 } from "@/lib/stores/v2/app-store";
import { CalendarQuickTaskDialog } from "../calendar-quick-task-dialog";

vi.unmock("next-intl");

vi.mock("@/lib/planning/read", () => ({
  planningRead: vi.fn(async () => ({
    success: true,
    data: [
      {
        id: "b1",
        title: "Wdrożenia",
        visibility: "organization",
        branch_id: null,
        archived_at: null,
        my_access: "owner",
      },
    ],
  })),
}));

beforeEach(() => window.localStorage.clear());

// Radix's Switch measures itself; jsdom has no ResizeObserver.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

function renderDialog(members = [{ user_id: "me", name: "Michał K", email: "m@x.pl" }]) {
  const onCreate = vi.fn();
  const onMoreOptions = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale="pl" messages={pl}>
        <CalendarQuickTaskDialog
          draft={{ start: new Date(2026, 11, 9, 14, 30), allDay: false }}
          members={members}
          currentUserId="me"
          canAssign
          branches={[{ id: "br1", name: "Gdańsk" }]}
          activeBranchId="br1"
          canCreateEvent={false}
          isSaving={false}
          onClose={vi.fn()}
          onSwitchToEvent={vi.fn()}
          onCreate={onCreate}
          onMoreOptions={onMoreOptions}
        />
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
  return { onCreate, onMoreOptions };
}

describe("CalendarQuickTaskDialog", () => {
  it("hands what was typed to the full form without saving anything", () => {
    const { onCreate, onMoreOptions } = renderDialog();
    fireEvent.change(screen.getByLabelText("Tytuł"), { target: { value: "  Inwentaryzacja  " } });
    fireEvent.click(screen.getByRole("button", { name: "Więcej opcji" }));

    expect(onCreate).not.toHaveBeenCalled();
    expect(onMoreOptions).toHaveBeenCalledWith({
      title: "Inwentaryzacja",
      date: "2026-12-09",
      time: "14:30",
      assignee: "me",
      priority: "normal",
      destination: { kind: "inbox" },
    });
  });

  it("opens the full form even before a title is typed", () => {
    const { onMoreOptions } = renderDialog();
    fireEvent.click(screen.getByRole("button", { name: "Więcej opcji" }));
    expect(onMoreOptions).toHaveBeenCalledWith(expect.objectContaining({ title: "" }));
  });

  it("creates the task from the quick window", () => {
    const { onCreate } = renderDialog();
    fireEvent.change(screen.getByLabelText("Tytuł"), { target: { value: "Dostawa" } });
    fireEvent.click(screen.getByRole("button", { name: "Utwórz zadanie" }));
    expect(onCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Dostawa",
        due_date: "2026-12-09",
        due_has_time: true,
        is_inbox: true,
        branch_id: null,
      })
    );
    expect(screen.getByTestId("task-audience").textContent).toBe("Widzisz tylko Ty");
  });

  it("starts where the last task went and says who will see it", () => {
    window.localStorage.setItem("ambra:task-destination:org1", "list:branch");
    useAppStoreV2.setState({ activeOrgId: "org1" });
    const { onCreate } = renderDialog();
    expect(screen.getByTestId("task-audience").textContent).toBe(
      "Widzą osoby z dostępem do zadań w oddziale Gdańsk"
    );
    fireEvent.change(screen.getByLabelText("Tytuł"), { target: { value: "Dostawa" } });
    fireEvent.click(screen.getByRole("button", { name: "Utwórz zadanie" }));
    expect(onCreate).toHaveBeenCalledWith(
      expect.objectContaining({ branch_id: "br1", is_inbox: false, column_id: null })
    );
  });

  it("warns when a task in the inbox is assigned to someone else", () => {
    useAppStoreV2.setState({ activeOrgId: "org1" });
    renderDialog([
      { user_id: "me", name: "Michał K", email: "m@x.pl" },
      { user_id: "anna", name: "Anna N", email: "a@x.pl" },
    ]);
    expect(screen.queryByText(/nie zobaczy zadania/)).toBeNull();
  });
});
