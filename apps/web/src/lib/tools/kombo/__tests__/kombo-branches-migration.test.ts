/**
 * @vitest-environment node
 *
 * Static checks of the Kombo branches migration (stage 2).
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

const sql = fs.readFileSync(
  path.resolve(
    __dirname,
    "../../../../../supabase-target/supabase/migrations/20270213090000_kombo_group_branches.sql"
  ),
  "utf8"
);

const functions = [
  ...sql.matchAll(
    /CREATE OR REPLACE FUNCTION public\.(group_stock_[a-z_]+)\(([\s\S]*?)\nAS \$\$([\s\S]*?)\n\$\$;/g
  ),
].map((m) => ({ name: m[1], head: m[2], body: m[3] }));

describe("kombo branches migration", () => {
  it("adds two tables with RLS, read-only for kombo.read", () => {
    for (const t of ["group_stock_branches", "group_stock_contact_checks"]) {
      expect(sql).toContain(`CREATE TABLE IF NOT EXISTS public.${t}`);
      expect(sql).toContain(`ALTER TABLE public.${t} ENABLE ROW LEVEL SECURITY;`);
    }
    expect(sql).not.toMatch(/GRANT\s+(INSERT|UPDATE|DELETE|ALL)\s+ON\s+(TABLE\s+)?public\./i);
    const policies = [...sql.matchAll(/CREATE POLICY (\w+) ON[\s\S]*?USING \(([^;]*)\);/g)];
    expect(policies).toHaveLength(2);
    for (const p of policies) expect(p[2]).toContain("'kombo.read'");
  });

  it("checks the caller and a kombo permission in every function", () => {
    expect(functions.map((f) => f.name).sort()).toEqual([
      "group_stock_autolink",
      "group_stock_branch_book_import",
      "group_stock_branch_card",
      "group_stock_contact_mark",
    ]);
    for (const f of functions) {
      expect(f.head).toContain("SECURITY DEFINER");
      expect(f.head).toMatch(/SET search_path/);
      expect(f.body).toMatch(/auth\.uid\(\) IS NULL|v_user IS NULL/);
      expect(f.body).toMatch(
        /has_permission_anywhere\(p_organization_id, 'kombo\.(read|import|manage)'\)/
      );
      expect(sql).toMatch(
        new RegExp(`REVOKE ALL ON FUNCTION public\\.${f.name}\\([^)]*\\) FROM PUBLIC, anon;`)
      );
    }
  });

  it("creates CRM rows only with the CRM permissions", () => {
    const book = functions.find((f) => f.name === "group_stock_branch_book_import")!.body;
    for (const slug of ["crm.parties.create", "crm.parties.update", "crm.contacts.create"])
      expect(book).toContain(`'${slug}'`);
    const card = functions.find((f) => f.name === "group_stock_branch_card")!.body;
    expect(card).toContain("'crm.contacts.read'");
    expect(card).toContain("visibility_scope = 'organization'");
  });
});
