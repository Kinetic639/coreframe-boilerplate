import { describe, expect, it, vi, beforeAll } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import pl from "../../../../messages/pl.json";
import { PeopleField, PersonField, PersonFilter } from "../person-fields";
import { UNASSIGNED_PERSON } from "../people";

vi.unmock("next-intl");
vi.mock("@/hooks/queries/organization", () => ({
  useOrgMemberPublicProfilesQuery: () => ({ data: [] }),
}));

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  Element.prototype.scrollIntoView ??= vi.fn();
  window.matchMedia ??= ((query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
});

const people = [
  { user_id: "me", name: "Jan Wiśniewski", email: "jan@firma.pl" },
  { user_id: "anna", name: "Anna Kowalska", email: "anna@firma.pl" },
  { user_id: "piotr", name: "Piotr Nowak", email: "piotr@firma.pl" },
];

const wrap = (ui: React.ReactNode) =>
  render(
    <NextIntlClientProvider locale="pl" messages={pl}>
      {ui}
    </NextIntlClientProvider>
  );

describe("PersonField", () => {
  it("shows the chosen person and assigns to me with one click", () => {
    const onChange = vi.fn();
    wrap(<PersonField people={people} value="anna" onChange={onChange} currentUserId="me" />);
    expect(screen.getByTestId("person-field")).toHaveTextContent("Anna Kowalska");
    fireEvent.click(screen.getByRole("button", { name: "Przypisz do mnie" }));
    expect(onChange).toHaveBeenCalledWith("me");
  });

  it("searches the list and picks a person, or nobody", () => {
    const onChange = vi.fn();
    wrap(<PersonField people={people} value="me" onChange={onChange} currentUserId="me" />);
    expect(screen.queryByRole("button", { name: "Przypisz do mnie" })).toBeNull();
    fireEvent.click(screen.getByTestId("person-field"));
    fireEvent.change(screen.getByPlaceholderText("Szukaj osoby…"), {
      target: { value: "nowak" },
    });
    const options = screen.getAllByTestId("person-option");
    expect(options).toHaveLength(1);
    expect(options[0]).toHaveTextContent("piotr@firma.pl");
    fireEvent.click(options[0]);
    expect(onChange).toHaveBeenCalledWith("piotr");
  });

  it("offers nobody and says unassigned when nobody is chosen", () => {
    const onChange = vi.fn();
    wrap(<PersonField people={people} value={null} onChange={onChange} currentUserId="me" />);
    expect(screen.getByTestId("person-field")).toHaveTextContent("Nieprzypisane");
  });
});

describe("PeopleField", () => {
  it("adds and removes people and sums them up", () => {
    const onChange = vi.fn();
    wrap(<PeopleField people={people} value={["anna", "piotr"]} onChange={onChange} />);
    expect(screen.getByTestId("people-field")).toHaveTextContent("Anna, Piotr");
    fireEvent.click(screen.getByTestId("people-field"));
    expect(screen.getByText("Wybrano 2 osoby")).toBeInTheDocument();
    const anna = screen
      .getAllByTestId("person-option")
      .find((o) => o.textContent?.includes("Anna"));
    fireEvent.click(anna!);
    expect(onChange).toHaveBeenCalledWith(["piotr"]);
  });
});

describe("PersonFilter", () => {
  it("filters by everyone, unassigned or one person", () => {
    const onChange = vi.fn();
    wrap(
      <PersonFilter people={people} value={null} onChange={onChange} withUnassigned label="Osoba" />
    );
    expect(screen.getByTestId("person-filter")).toHaveTextContent("Wszyscy");
    fireEvent.click(screen.getByTestId("person-filter"));
    fireEvent.click(screen.getByTestId("person-option-none"));
    expect(onChange).toHaveBeenCalledWith(UNASSIGNED_PERSON);
  });
});
