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

const TYPES_FILE = path.resolve(
  __dirname,
  "../../../../../../packages/supabase/src/database.types.ts"
);

/**
 * Public tables: those created in migrations plus those in the generated
 * database types (older tables were created outside the migration tree).
 */
function publicTables(sqls: string[]): Set<string> {
  const out = new Set<string>();
  const re = /create\s+table\s+(?:if\s+not\s+exists\s+)?(?:"?public"?\.)?"?([a-z_0-9]+)"?\s*\(/gi;
  for (const sql of sqls) {
    for (const m of sql.matchAll(re)) out.add(m[1].toLowerCase());
  }
  const types = readFileSync(TYPES_FILE, "utf8");
  const start = types.indexOf("  public: {");
  const block = types.slice(start, types.indexOf("    Views: {", start));
  for (const m of block.matchAll(/^ {6}([a-z_0-9]+): \{\n {8}Row: \{/gm)) out.add(m[1]);
  return out;
}

/** Tables whose last statement in the migrations is a DROP (gone for good). */
function droppedTables(sqls: string[]): Set<string> {
  const exists = new Map<string, boolean>();
  const re =
    /(create|drop)\s+table\s+(?:if\s+(?:not\s+)?exists\s+)?(?:"?public"?\.)?"?([a-z_0-9]+)"?/gi;
  for (const sql of sqls) {
    for (const m of sql.matchAll(re))
      exists.set(m[2].toLowerCase(), m[1].toLowerCase() === "create");
  }
  return new Set([...exists].filter(([, alive]) => !alive).map(([table]) => table));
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
    // foreach v_entry slice 1 in array array[array['table', 'options'], ...]
    for (const m of sql.matchAll(
      /foreach\s+v_entry\s+slice\s+1\s+in\s+array\s+array\[([\s\S]*?)\n\s*\]\s*\n\s*loop/gi
    )) {
      for (const n of m[1].matchAll(/array\['([a-z_0-9]+)'/g)) out.add(n[1]);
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
  const dropped = droppedTables(sqls);

  it("finds the public tables (migrations and generated types)", () => {
    // Guards the parsers: an empty set would let every other check pass.
    expect(publicTables(sqls).size).toBeGreaterThan(130);
  });

  it("decides every public table: tracked or untracked with a reason", () => {
    const undecided = [...publicTables(sqls)].filter(
      (t) => !dropped.has(t) && !tracked.has(t) && !(t in UNTRACKED_TABLES)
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
    expect([...enrolled].filter((t) => !tracked.has(t) && !dropped.has(t))).toEqual([]);
  });

  it("gives every untracked table a reason", () => {
    for (const [table, reason] of Object.entries(UNTRACKED_TABLES)) {
      expect(reason.trim(), table).not.toBe("");
    }
  });
});
