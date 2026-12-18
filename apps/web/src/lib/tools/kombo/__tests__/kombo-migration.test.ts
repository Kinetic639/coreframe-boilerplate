/**
 * @vitest-environment node
 *
 * Static checks of the Kombo migration: every table has RLS, nothing is
 * writable directly, and every function a person can call checks who calls it.
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

const sql = fs.readFileSync(
  path.resolve(
    __dirname,
    "../../../../../supabase-target/supabase/migrations/20270211090000_kombo_group_stock.sql"
  ),
  "utf8"
);

const tables = [...sql.matchAll(/CREATE TABLE IF NOT EXISTS public\.(group_stock_[a-z_]+)/g)].map(
  (m) => m[1]
);

function functionBodies(): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of sql.matchAll(
    /CREATE OR REPLACE FUNCTION public\.(group_stock_[a-z_]+)\(([\s\S]*?)\nAS \$\$([\s\S]*?)\n\$\$;/g
  ))
    out.set(m[1], m[2] + m[3]);
  return out;
}

describe("kombo migration", () => {
  it("creates the seven group stock tables", () => {
    expect(tables.sort()).toEqual([
      "group_stock_import_rows",
      "group_stock_imports",
      "group_stock_lots",
      "group_stock_movements",
      "group_stock_part_warehouse",
      "group_stock_settings",
      "group_stock_warehouses",
    ]);
  });

  it("enables RLS on every table and grants no writes", () => {
    for (const t of tables)
      expect(sql).toContain(`ALTER TABLE public.${t} ENABLE ROW LEVEL SECURITY;`);
    expect(sql).not.toMatch(
      /GRANT\s+(INSERT|UPDATE|DELETE|ALL)\s+ON\s+(TABLE\s+)?public\.group_stock/i
    );
    expect(sql).not.toMatch(/CREATE POLICY[^;]*FOR (INSERT|UPDATE|DELETE|ALL)/i);
  });

  it("reads only with kombo.read", () => {
    const policies = [...sql.matchAll(/CREATE POLICY (\w+) ON[\s\S]*?USING \(([^;]*)\);/g)];
    expect(policies).toHaveLength(6);
    for (const p of policies) expect(p[2]).toContain("'kombo.read'");
  });

  it("checks the caller and a kombo permission in every SECURITY DEFINER function", () => {
    const bodies = functionBodies();
    const definers = [...bodies].filter(([, b]) => b.includes("SECURITY DEFINER"));
    expect(definers.map(([n]) => n).sort()).toEqual([
      "group_stock_import_abort",
      "group_stock_import_add_rows",
      "group_stock_import_begin",
      "group_stock_import_finish",
      "group_stock_search",
      "group_stock_settings_upsert",
      "group_stock_warehouse_update",
    ]);
    for (const [name, body] of definers) {
      expect(body, name).toMatch(/(auth\.uid\(\)|v_user) IS NULL/);
      expect(body, name).toContain("auth.uid()");
      expect(body, name).toContain("SET search_path TO 'public', 'pg_temp'");
      if (name !== "group_stock_import_abort")
        expect(body, name).toMatch(/has_permission_anywhere\([^)]*'kombo\.(read|import|manage)'\)/);
      expect(sql, name).toMatch(
        new RegExp(`REVOKE ALL ON FUNCTION public\\.${name}\\([^)]*\\) FROM PUBLIC, anon;`)
      );
    }
  });
});
