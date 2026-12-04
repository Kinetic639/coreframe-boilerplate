import { fireEvent, render, screen, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it, vi } from "vitest";
import pl from "../../../../../messages/pl.json";
import type { AppAttachment } from "@/server/services/attachments.service";

// Real translations: the global setup stubs next-intl to echo keys.
vi.unmock("next-intl");

import { AttachmentList } from "../attachment-list";

function file(id: string, name: string, type: string, extra: Partial<AppAttachment> = {}) {
  return {
    id,
    org_id: "org",
    target_type: "planning.task",
    target_id: "task",
    bucket_id: "b",
    storage_path: `p/${id}`,
    file_name: name,
    content_type: type,
    size_bytes: 2048,
    metadata: { width: 1600, height: 1200 },
    created_by: "u",
    created_at: "2026-12-01T10:00:00Z",
    deleted_at: null,
    download_url: null,
    author: { user_id: "u", name: "Anna Kos", email: null, avatar_url: null, profile_href: null },
    is_own: true,
    ...extra,
  } satisfies AppAttachment;
}

const files = [
  file("a", "zdjecie-1.jpg", "image/jpeg"),
  file("b", "faktura.pdf", "application/pdf"),
  file("c", "zdjecie-2.png", "image/png"),
];

function wrap(node: React.ReactNode) {
  return render(
    <NextIntlClientProvider locale="pl" messages={pl}>
      {node}
    </NextIntlClientProvider>
  );
}

describe("AttachmentList", () => {
  it("shows thumbnails with download, open and tick buttons, without file details", () => {
    const onToggle = vi.fn();
    wrap(
      <AttachmentList
        attachments={files}
        labels={{ download: "Pobierz", openPreviewPage: "Otwórz", select: "Zaznacz" }}
        selectedIds={new Set()}
        onToggleSelected={onToggle}
      />
    );
    expect(screen.getAllByRole("listitem")).toHaveLength(3);
    expect(screen.getByRole("link", { name: "Pobierz: zdjecie-1.jpg" })).toHaveAttribute(
      "href",
      "/zalaczniki/a/pobierz/zdjecie-1.jpg?download=1"
    );
    expect(screen.getByRole("link", { name: "Otwórz: zdjecie-1.jpg" })).toHaveAttribute(
      "target",
      "_blank"
    );
    expect(screen.queryByText("Anna Kos")).toBeNull();
    fireEvent.click(screen.getByRole("checkbox", { name: "Zaznacz: faktura.pdf" }));
    expect(onToggle).toHaveBeenCalledWith("b");
  });

  it("opens the full-screen gallery with details and moves between files", () => {
    wrap(<AttachmentList attachments={files} labels={{ preview: "Podgląd" }} />);
    fireEvent.click(screen.getByRole("button", { name: "Podgląd: zdjecie-1.jpg" }));

    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("1 / 3")).toBeInTheDocument();
    expect(within(dialog).getByText(/1600 × 1200/)).toBeInTheDocument();
    expect(within(dialog).getByText(/Anna Kos/)).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole("button", { name: "Następny plik" }));
    expect(within(dialog).getByText("2 / 3")).toBeInTheDocument();
    expect(within(dialog).getByTitle("faktura.pdf")).toBeInTheDocument();

    fireEvent.keyDown(window, { key: "ArrowLeft" });
    expect(within(dialog).getByText("1 / 3")).toBeInTheDocument();

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Pokaż plik 3 z 3: zdjecie-2.png" })
    );
    expect(within(dialog).getByText("3 / 3")).toBeInTheDocument();
  });

  it("removes a file from the gallery after asking", () => {
    const onDelete = vi.fn();
    wrap(
      <AttachmentList attachments={files} onDelete={onDelete} labels={{ preview: "Podgląd" }} />
    );
    fireEvent.click(screen.getByRole("button", { name: "Podgląd: faktura.pdf" }));
    fireEvent.click(screen.getByRole("button", { name: "Usuń plik" }));
    fireEvent.click(
      within(screen.getByRole("alertdialog")).getByRole("button", { name: "Usuń plik" })
    );
    expect(onDelete).toHaveBeenCalledWith("b");
  });
});
