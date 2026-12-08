import { describe, expect, it } from "vitest";
import {
  groupPeople,
  peopleSummary,
  personMatches,
  sortPeople,
  type PersonOption,
} from "../people";

const person = (user_id: string, name: string | null, email: string | null = null) => ({
  user_id,
  name,
  email,
});

describe("personMatches", () => {
  it("finds people by name or e-mail, ignoring case and Polish letters", () => {
    const anna = person("a", "Anna Łącka", "anna@firma.pl");
    expect(personMatches(anna, "lacka")).toBe(true);
    expect(personMatches(anna, "ANNA@")).toBe(true);
    expect(personMatches(anna, "piotr")).toBe(false);
    expect(personMatches(anna, "  ")).toBe(true);
  });
});

describe("groupPeople", () => {
  const many: PersonOption[] = Array.from({ length: 10 }, (_, index) =>
    person(`u${index}`, `Osoba ${String.fromCharCode(74 - index)}`)
  );

  it("puts you first and everyone else A–Z", () => {
    const groups = groupPeople(
      [person("b", "Bartek"), person("me", "Zenon"), person("a", "Adam")],
      { currentUserId: "me", query: "", recentIds: [] }
    );
    expect(groups.me?.user_id).toBe("me");
    expect(groups.rest.map((p) => p.user_id)).toEqual(["a", "b"]);
    expect(groups.recent).toEqual([]);
  });

  it("shows recently picked people only in a long list without a search", () => {
    const long = groupPeople(many, { currentUserId: null, query: "", recentIds: ["u3", "x"] });
    expect(long.recent.map((p) => p.user_id)).toEqual(["u3"]);
    expect(long.rest.some((p) => p.user_id === "u3")).toBe(false);

    const searched = groupPeople(many, { currentUserId: null, query: "osoba", recentIds: ["u3"] });
    expect(searched.recent).toEqual([]);
    expect(searched.rest).toHaveLength(10);

    const short = groupPeople(many.slice(0, 3), {
      currentUserId: null,
      query: "",
      recentIds: ["u1"],
    });
    expect(short.recent).toEqual([]);
  });
});

describe("sortPeople and peopleSummary", () => {
  it("sorts by the shown name and sums up a few people", () => {
    const people = sortPeople([person("b", "Żaneta Kowal"), person("a", null, "adam@firma.pl")]);
    expect(people.map((p) => p.user_id)).toEqual(["a", "b"]);
    const more = (count: number) => `i ${count} więcej`;
    expect(peopleSummary([person("1", "Anna Nowak")], more)).toBe("Anna");
    expect(
      peopleSummary([person("1", "Anna Nowak"), person("2", "Karol Lis"), person("3", "Ola")], more)
    ).toBe("Anna, Karol i 1 więcej");
  });
});
