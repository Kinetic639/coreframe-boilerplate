/**
 * @vitest-environment node
 *
 * The access-level manifest in @repo/contracts and the migration that loads it
 * into the database must say the same thing.
 */

import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  ACCESS_MODULES,
  ACCESS_TOGGLES,
  BASE_BUNDLE,
  ERP_BUNDLE,
  ROLE_TEMPLATES,
} from "@repo/contracts/access-levels";
import { permissionsForAccess } from "@repo/domain/access-levels";

const targetDir = path.resolve(__dirname, "../../../../supabase-target");
const migration = fs.readFileSync(
  path.join(targetDir, "supabase/migrations/20270112090000_roles_stage2_access_levels.sql"),
  "utf8"
);
const catalog = new Set(
  (
    JSON.parse(fs.readFileSync(path.join(targetDir, "permission-catalog.json"), "utf8")) as {
      slugs: string[];
    }
  ).slugs
);

function insertBlock(table: string): string {
  const start = migration.indexOf(`INSERT INTO public.${table} (`);
  expect(start).toBeGreaterThan(-1);
  return migration.slice(start, migration.indexOf(";\n", start));
}

/**
 * Rows of module_access_levels across every migration, in order. A later
 * migration adds rows for a new permission with the same INSERT, so the
 * manifest and the database grow together.
 */
function migratedAccessLevelRows(): string[] {
  const dir = path.join(targetDir, "supabase/migrations");
  const rows = new Set<string>();
  for (const file of fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .sort()) {
    const sql = fs.readFileSync(path.join(dir, file), "utf8");
    let from = 0;
    for (;;) {
      const start = sql.indexOf("INSERT INTO public.module_access_levels (", from);
      if (start < 0) break;
      const end = sql.indexOf(";\n", start);
      for (const m of sql
        .slice(start, end)
        .matchAll(/\('([^']+)', '([^']+)', (\d+), (true|false), '([^']+)'\)/g))
        rows.add(m.slice(1, 6).join("|"));
      from = end;
    }
  }
  return [...rows].sort();
}

function manifestRows(): string[] {
  const rows: string[] = [];
  for (const m of ACCESS_MODULES)
    for (const l of m.levels)
      for (const s of l.adds) rows.push(`${m.key}|${l.key}|${l.rank}|${m.erp}|${s}`);
  for (const s of BASE_BUNDLE) rows.push(`_base|on|1|false|${s}`);
  for (const s of ERP_BUNDLE) rows.push(`_erp|on|1|false|${s}`);
  return rows.sort();
}

describe("access-level manifest", () => {
  it("matches module_access_levels in the migrations", () => {
    expect(migratedAccessLevelRows()).toEqual(manifestRows());
  });

  it("matches role_templates in the migration", () => {
    const block = insertBlock("role_templates");
    const rows = [
      ...block.matchAll(
        /\('([^']+)', (\d+), '([^']+)', '[^']*', '([^']+)'::jsonb, array\[([^\]]*)\]/g
      ),
    ].map((m) => ({
      key: m[1],
      name: m[3],
      access: JSON.parse(m[4]),
      extra: m[5] ? m[5].split(", ").map((s) => s.replace(/'/g, "")) : [],
    }));
    expect(rows).toEqual(
      ROLE_TEMPLATES.map((t) => ({
        key: t.key,
        name: t.namePl,
        access: t.access,
        extra: [...t.extra],
      }))
    );
  });

  it("uses only permissions that exist", () => {
    const all = [
      ...manifestRows().map((r) => r.split("|")[4]),
      ...ACCESS_TOGGLES.map((t) => t.slug),
      ...ROLE_TEMPLATES.flatMap((t) => t.extra),
    ];
    expect(all.filter((s) => !catalog.has(s))).toEqual([]);
  });

  it("has ranks 1..n with unique keys in every module", () => {
    for (const m of ACCESS_MODULES) {
      expect(m.levels.map((l) => l.rank)).toEqual(m.levels.map((_, i) => i + 1));
      expect(new Set(m.levels.map((l) => l.key)).size).toBe(m.levels.length);
    }
  });

  it("gives templates only levels that exist", () => {
    for (const t of ROLE_TEMPLATES)
      for (const [mod, level] of Object.entries(t.access)) {
        const m = ACCESS_MODULES.find((x) => x.key === mod);
        expect(
          m?.levels.some((l) => l.key === level),
          `${t.key}: ${mod}=${level}`
        ).toBe(true);
      }
  });
});

describe("permissionsForAccess", () => {
  it("gives a requester the request app only, without ERP", () => {
    const perms = permissionsForAccess({ helpdesk: "send" });
    expect(perms).toContain("helpdesk.tickets.create");
    expect(perms).toContain("account.*");
    expect(perms).not.toContain("app.erp.access");
    expect(perms).not.toContain("helpdesk.tickets.manage");
  });

  it("includes lower levels and the ERP bundle", () => {
    const perms = permissionsForAccess({ warehouse: "work" }, ["warehouse.pricing.read"]);
    expect(perms).toEqual(
      expect.arrayContaining([
        "warehouse.read",
        "warehouse.inventory.operate",
        "app.erp.access",
        "warehouse.pricing.read",
      ])
    );
    expect(perms).not.toContain("warehouse.pricing.manage");
  });

  it("keeps everything today's members hold (except what moved to a switch)", () => {
    const orgMemberToday = [
      "app.erp.access",
      "branches.read",
      "crm.contacts.read",
      "crm.parties.read",
      "crm.read",
      "helpdesk.read",
      "helpdesk.tickets.create",
      "helpdesk.tickets.read",
      "members.read",
      "messages.use",
      "module.crm.access",
      "module.helpdesk.access",
      "module.planning.access",
      "module.warehouse.access",
      "org.read",
      "planning.boards.create",
      "planning.boards.read",
      "planning.boards.update",
      "planning.notes.create",
      "planning.notes.read",
      "planning.read",
      "planning.tasks.create",
      "planning.tasks.read",
      "planning.tasks.update",
      "qr.read",
      "tools.manage",
      "tools.read",
      "warehouse.audits.read",
      "warehouse.inventory.read",
      "warehouse.layouts.read",
      "warehouse.locations.read",
      "warehouse.pricing.read",
      "warehouse.procurement.read",
      "warehouse.products.read",
      "warehouse.read",
      "warehouse.reports.read",
      "wdd_matcher.read",
      "wdd_matcher.review",
      "wdd_matcher.upload",
    ];
    const employee = ROLE_TEMPLATES.find((t) => t.key === "employee")!;
    const perms = permissionsForAccess(employee.access, employee.extra);
    expect(orgMemberToday.filter((s) => !perms.includes(s))).toEqual([]);
  });
});
