import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { TRACKED_TABLES, UNTRACKED_TABLES } from "../tracked-tables";

const MIGRATIONS_DIR = path.resolve(__dirname, "../../../../supabase-target/supabase/migrations");

function readMigrations(): string[] {
  return readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith(".sql"))
    .sort()
    .map((f) => readFileSync(path.join(MIGRATIONS_DIR, f), "utf8"));
}

/** Tables created in migrations that carry an organization_id column. */
function orgScopedTables(sqls: string[]): Set<string> {
  const out = new Set<string>();
  const re =
    /create\s+table\s+(?:if\s+not\s+exists\s+)?(?:"?public"?\.)?"?([a-z_0-9]+)"?\s*\(([\s\S]*?)\n\)\s*;/gi;
  for (const sql of sqls) {
    for (const m of sql.matchAll(re)) {
      if (/^\s*"?organization_id"?\s/im.test(m[2])) out.add(m[1].toLowerCase());
    }
  }
  return out;
}

/** Tables enrolled by audit.enable_tracking, directly or via the enrolment array. */
function enrolledTables(sqls: string[]): Set<string> {
  const out = new Set<string>();
  for (const sql of sqls) {
    for (const m of sql.matchAll(/audit\.enable_tracking\(\s*'public\.([a-z_0-9]+)'/gi)) {
      out.add(m[1]);
    }
    for (const m of sql.matchAll(
      /foreach\s+v_tracked_table\s+in\s+array\s+array\[([\s\S]*?)\]/gi
    )) {
      for (const n of m[1].matchAll(/'([a-z_0-9]+)'/g)) out.add(n[1]);
    }
    for (const m of sql.matchAll(/audit\.disable_tracking\(\s*'public\.([a-z_0-9]+)'/gi)) {
      out.delete(m[1]);
    }
  }
  return out;
}

describe("audit trail table coverage", () => {
  const sqls = readMigrations();
  const tracked = new Set<string>(TRACKED_TABLES);

  it("decides every organisation table: tracked or untracked with a reason", () => {
    const undecided = [...orgScopedTables(sqls)].filter(
      (t) => !tracked.has(t) && !(t in UNTRACKED_TABLES)
    );
    expect(
      undecided,
      "Add these tables to TRACKED_TABLES (and enrol them in a migration) or to UNTRACKED_TABLES"
    ).toEqual([]);
  });

  it("never lists a table as both tracked and untracked", () => {
    expect(TRACKED_TABLES.filter((t) => t in UNTRACKED_TABLES)).toEqual([]);
  });

  it("enrols every tracked table in a migration, and nothing else", () => {
    const enrolled = enrolledTables(sqls);
    expect([...tracked].filter((t) => !enrolled.has(t))).toEqual([]);
    expect([...enrolled].filter((t) => !tracked.has(t))).toEqual([]);
  });

  it("gives every untracked table a reason", () => {
    for (const [table, reason] of Object.entries(UNTRACKED_TABLES)) {
      expect(reason.trim(), table).not.toBe("");
    }
  });
});
