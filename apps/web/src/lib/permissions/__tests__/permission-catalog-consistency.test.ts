/**
 * @vitest-environment node
 *
 * Every permission the code or the RLS policies check must exist in the
 * database catalog, or nobody can ever hold it.
 *
 * Known catalog = the production snapshot in supabase-target/permission-catalog.json
 * plus every slug inserted into `permissions` by a migration.
 */

import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import * as contracts from "@repo/contracts/permissions";
import { roleErrorKey } from "@/lib/permissions/role-errors";

const targetDir = path.resolve(__dirname, "../../../../supabase-target");
const migrationsDir = path.join(targetDir, "supabase/migrations");

/**
 * Slugs in code for a module that is still being built (VMI). The client app
 * uses them, the database does not have them yet. Remove a slug from here once
 * a migration adds it.
 */
const UNDER_CONSTRUCTION = new Set([
  "vmi.*",
  "vmi.read",
  "vmi.clients.read",
  "vmi.clients.manage",
  "vmi.inventory.read",
  "vmi.inventory.manage",
  "vmi.invitations.manage",
  "vmi.locations.read",
  "vmi.locations.manage",
  "vmi.messages.read",
  "vmi.messages.send",
  "vmi.orders.read",
  "vmi.orders.manage",
  "vmi.proposals.read",
  "vmi.proposals.manage",
  "vmi.settings.manage",
  "vmi.stock_counts.read",
  "vmi.stock_counts.manage",
]);

const SLUG = /'([a-z][a-z0-9_-]*(?:\.[a-z0-9_*-]+)+)'/g;

function stripComments(sql: string): string {
  return sql.replace(/--[^\n]*/g, "");
}

function migrations(): string[] {
  return fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith(".sql"))
    .sort()
    .map((f) => stripComments(fs.readFileSync(path.join(migrationsDir, f), "utf8")));
}

function knownCatalog(): Set<string> {
  const snapshot = JSON.parse(
    fs.readFileSync(path.join(targetDir, "permission-catalog.json"), "utf8")
  ) as { slugs: string[] };
  const known = new Set(snapshot.slugs);
  for (const sql of migrations()) {
    for (const statement of sql.split(";")) {
      if (!/insert\s+into\s+(public\.)?permissions\b/i.test(statement)) continue;
      for (const m of statement.matchAll(SLUG)) known.add(m[1]);
    }
  }
  return known;
}

function slugsCheckedInSql(): Set<string> {
  const used = new Set<string>();
  const call = /has_(?:branch_)?permission\s*\([^;]*?'([a-z][a-z0-9_-]*(?:\.[a-z0-9_*-]+)+)'/g;
  for (const sql of migrations()) {
    for (const m of sql.matchAll(call)) used.add(m[1]);
  }
  return used;
}

function contractSlugs(): string[] {
  return (Object.values(contracts) as unknown[]).filter(
    (v): v is string => typeof v === "string" && /^[a-z][a-z0-9_-]*(\.[a-z0-9_*-]+)+$/.test(v)
  );
}

describe("permission catalog consistency", () => {
  const known = knownCatalog();

  it("knows the whole catalog", () => {
    expect(known.size).toBeGreaterThan(100);
  });

  it("has every permission the code checks", () => {
    const missing = contractSlugs().filter((s) => !known.has(s) && !UNDER_CONSTRUCTION.has(s));
    expect(missing).toEqual([]);
  });

  it("has every permission the RLS policies and functions check", () => {
    const missing = [...slugsCheckedInSql()].filter((s) => !known.has(s));
    expect(missing).toEqual([]);
  });

  it("keeps the under-construction list honest", () => {
    const code = new Set(contractSlugs());
    const stale = [...UNDER_CONSTRUCTION].filter((s) => known.has(s) || !code.has(s));
    expect(stale).toEqual([]);
  });
});

describe("role guard errors", () => {
  it("maps database guard errors to message keys", () => {
    expect(roleErrorKey("ROLE_GRANT_NOT_ALLOWED: this role gives more than you hold")).toBe(
      "grantNotAllowed"
    );
    expect(roleErrorKey("LAST_OWNER: the organization needs an owner")).toBe("lastOwner");
    expect(roleErrorKey("UNKNOWN_PERMISSIONS: nope.x")).toBe("unknownPermissions");
    expect(roleErrorKey("Unauthorized")).toBeNull();
    expect(roleErrorKey(undefined)).toBeNull();
  });
});
