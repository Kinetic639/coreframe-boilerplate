import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { OFFLINE_STATUS, type PersonStatus } from "@/lib/presence/status";
import { PeerStatusHint } from "../peer-status-hint";
import { StatusMark } from "../status-mark";

const statuses = vi.hoisted(() => new Map<string, unknown>());

vi.mock("next-intl", () => ({
  useLocale: () => "pl",
  useTranslations: () => (key: string, values?: Record<string, string>) =>
    values ? `${key}(${Object.values(values).join("|")})` : key,
}));
vi.mock("../presence-provider", () => ({
  usePersonStatus: (userId: string) => statuses.get(userId) ?? OFFLINE_STATUS,
}));

const until = new Date(Date.now() + 60 * 60_000);

describe("PeerStatusHint", () => {
  it("warns that notifications are paused, with the end time and the own status", () => {
    statuses.set("u1", {
      ...OFFLINE_STATUS,
      availability: "dnd",
      until: until.toISOString(),
      manual: true,
      emoji: "📅",
      text: "Na spotkaniu",
    } satisfies PersonStatus);
    render(<PeerStatusHint userId="u1" name="Anna Kowalska" />);
    const hint = screen.getByTestId("peer-status-hint");
    expect(hint.textContent).toContain("dnd(Anna|");
    expect(hint.textContent).toContain("📅 Na spotkaniu");
  });

  it("shows only the own status when notifications are on", () => {
    statuses.set("u2", { ...OFFLINE_STATUS, emoji: "🌴", text: "Na urlopie" });
    render(<PeerStatusHint userId="u2" name="Ewa Nowak" />);
    expect(screen.getByTestId("peer-status-hint")).toHaveTextContent("status(Ewa|🌴 Na urlopie)");
  });

  it("renders nothing for a plain status", () => {
    const { container } = render(<PeerStatusHint userId="u3" name="Jan" />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe("StatusMark", () => {
  it("marks each state with its own shape", () => {
    const { container } = render(
      <>
        <StatusMark availability="available" />
        <StatusMark availability="away" />
        <StatusMark availability="dnd" />
        <StatusMark availability="offline" />
      </>
    );
    const marks = Array.from(container.querySelectorAll("[data-status]"));
    expect(marks.map((mark) => mark.getAttribute("data-status"))).toEqual([
      "available",
      "away",
      "dnd",
      "offline",
    ]);
    // away and dnd carry an inner shape (hole / bar), not only a colour
    expect(marks.map((mark) => mark.childElementCount)).toEqual([0, 1, 1, 0]);
  });
});
