/** A person who can be picked or shown: one shape for every module. */
export interface PersonOption {
  user_id: string;
  name: string | null;
  email: string | null;
  avatar_url?: string | null;
}

/** The value a filter uses for "nobody is assigned". */
export const UNASSIGNED_PERSON = "__unassigned__";

export function personLabel(person: Pick<PersonOption, "name" | "email">): string {
  return person.name || person.email || "—";
}

function fold(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/ł/g, "l")
    .replace(/Ł/g, "L")
    .toLowerCase();
}

/** Whether a person matches what was typed: any word of the name or the e-mail. */
export function personMatches(person: PersonOption, query: string): boolean {
  const needle = fold(query.trim());
  if (!needle) return true;
  return fold(`${person.name ?? ""} ${person.email ?? ""}`).includes(needle);
}

export function sortPeople<T extends PersonOption>(people: T[]): T[] {
  return [...people].sort((left, right) =>
    personLabel(left).localeCompare(personLabel(right), "pl", { sensitivity: "base" })
  );
}

/** Below this many people the list is short enough without a "recent" group. */
export const RECENT_PEOPLE_FROM = 8;
const RECENT_LIMIT = 5;
const RECENT_KEY = "ambra:recent-people";

export function readRecentPeople(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(RECENT_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed)
      ? parsed.filter((id): id is string => typeof id === "string").slice(0, RECENT_LIMIT)
      : [];
  } catch {
    return [];
  }
}

export function rememberRecentPerson(userId: string): void {
  if (typeof window === "undefined") return;
  try {
    const next = [userId, ...readRecentPeople().filter((id) => id !== userId)].slice(
      0,
      RECENT_LIMIT
    );
    window.localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    // Private mode or a full storage: the list simply has no recent group.
  }
}

/**
 * The groups the picker shows: you on top, then (for a long list and no search)
 * the people picked recently, then everyone else A–Z. A search shows one list.
 */
export function groupPeople<T extends PersonOption>(
  people: T[],
  options: { currentUserId?: string | null; query: string; recentIds: string[] }
): { me: T | null; recent: T[]; rest: T[] } {
  const matching = people.filter((person) => personMatches(person, options.query));
  const me = matching.find((person) => person.user_id === options.currentUserId) ?? null;
  const others = sortPeople(matching.filter((person) => person !== me));
  if (options.query.trim() || people.length <= RECENT_PEOPLE_FROM) {
    return { me, recent: [], rest: others };
  }
  const recent = options.recentIds
    .map((id) => others.find((person) => person.user_id === id))
    .filter((person): person is T => Boolean(person));
  return { me, recent, rest: others.filter((person) => !recent.includes(person)) };
}

/** "Anna", "Anna, Karolina", "Anna, Karolina and 1 more": first names keep it short. */
export function peopleSummary(people: PersonOption[], more: (count: number) => string): string {
  const first = people.slice(0, 2).map((person) => personLabel(person).split(" ")[0] || "—");
  const rest = people.length - first.length;
  return rest > 0 ? `${first.join(", ")} ${more(rest)}` : first.join(", ");
}
