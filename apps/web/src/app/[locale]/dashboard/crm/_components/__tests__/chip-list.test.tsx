import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ChipList } from "../chip-list";

const items = (labels: string[]) => labels.map((label) => ({ key: label, label }));

describe("ChipList", () => {
  it("shows at most two chips and the rest as +n, in one line", () => {
    const { container } = render(
      <ChipList items={items(["hurtownia", "opony", "serwis", "VIP", "flota"])} />
    );
    expect(screen.getByText("hurtownia")).toBeTruthy();
    expect(screen.getByText("opony")).toBeTruthy();
    expect(screen.queryByText("serwis")).toBeNull();
    expect(screen.getByText("+3")).toBeTruthy();
    const line = container.firstElementChild as HTMLElement;
    expect(line.className).toContain("flex-nowrap");
    expect(line.className).toContain("overflow-hidden");
    expect(line.getAttribute("title")).toBe("hurtownia, opony, serwis, VIP, flota");
  });

  it("shows no +n when everything fits and a dash when empty", () => {
    render(<ChipList items={items(["flota"])} />);
    expect(screen.getByText("flota")).toBeTruthy();
    expect(screen.queryByText(/^\+/)).toBeNull();
    const { container } = render(<ChipList items={[]} />);
    expect(container.textContent).toBe("—");
  });
});
