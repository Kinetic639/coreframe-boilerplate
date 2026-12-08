import { fireEvent, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it, vi } from "vitest";
import pl from "../../../../../../../messages/pl.json";
import { CalendarQuickTaskDialog } from "../calendar-quick-task-dialog";

vi.unmock("next-intl");

// Radix's Switch measures itself; jsdom has no ResizeObserver.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

function renderDialog() {
  const onCreate = vi.fn();
  const onMoreOptions = vi.fn();
  render(
    <NextIntlClientProvider locale="pl" messages={pl}>
      <CalendarQuickTaskDialog
        draft={{ start: new Date(2026, 11, 9, 14, 30), allDay: false }}
        members={[{ user_id: "me", name: "Michał K", email: "m@x.pl" }]}
        currentUserId="me"
        canAssign
        canCreateEvent={false}
        isSaving={false}
        onClose={vi.fn()}
        onSwitchToEvent={vi.fn()}
        onCreate={onCreate}
        onMoreOptions={onMoreOptions}
      />
    </NextIntlClientProvider>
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
      expect.objectContaining({ title: "Dostawa", due_date: "2026-12-09", due_has_time: true })
    );
  });
});
