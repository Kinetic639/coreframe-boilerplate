/**
 * @vitest-environment node
 *
 * Static checks of the Kombo requests migration (stage 4).
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

const sql = fs.readFileSync(
  path.resolve(
    __dirname,
    "../../../../../supabase-target/supabase/migrations/20270216090000_kombo_requests.sql"
  ),
  "utf8"
);

const functions = [
  ...sql.matchAll(
    /CREATE OR REPLACE FUNCTION public\.(group_stock_[a-z_]+)\(([\s\S]*?)\nAS \$\$([\s\S]*?)\n\$\$;/g
  ),
].map((m) => ({ name: m[1], head: m[2], body: m[3] }));

describe("kombo requests migration", () => {
  it("adds two tables with RLS, read-only for kombo.read, tracked by the audit", () => {
    for (const t of ["group_stock_requests", "group_stock_request_lines"]) {
      expect(sql).toContain(`CREATE TABLE IF NOT EXISTS public.${t}`);
      expect(sql).toContain(`ALTER TABLE public.${t} ENABLE ROW LEVEL SECURITY;`);
      expect(sql).toContain(`audit.enable_tracking('public.${t}'::regclass)`);
    }
    expect(sql).not.toMatch(/GRANT\s+(INSERT|UPDATE|DELETE|ALL)\s+ON\s+(TABLE\s+)?public\./i);
    const policies = [...sql.matchAll(/CREATE POLICY (\w+) ON[\s\S]*?USING \(([^;]*)\);/g)];
    expect(policies).toHaveLength(2);
    for (const p of policies) expect(p[2]).toContain("'kombo.read'");
  });

  it("writes only through functions that check the caller and kombo.import", () => {
    expect(functions.map((f) => f.name).sort()).toEqual([
      "group_stock_request_create",
      "group_stock_request_set_status",
    ]);
    for (const f of functions) {
      expect(f.head).toContain("SECURITY DEFINER");
      expect(f.head).toMatch(/SET search_path/);
      expect(f.body).toMatch(/v_user IS NULL/);
      expect(f.body).toContain("has_permission_anywhere(p_organization_id, 'kombo.import')");
      expect(sql).toMatch(
        new RegExp(`REVOKE ALL ON FUNCTION public\\.${f.name}\\([^)]*\\) FROM PUBLIC, anon;`)
      );
    }
  });

  it("numbers requests under a lock and keeps rows in the organization", () => {
    const create = functions.find((f) => f.name === "group_stock_request_create")!.body;
    expect(create).toContain("pg_advisory_xact_lock");
    expect(create).toContain("'Not a group branch'");
    expect(create).toMatch(/l\.organization_id = p_organization_id/);
    const status = functions.find((f) => f.name === "group_stock_request_set_status")!.body;
    expect(status).toContain("r.organization_id = p_organization_id");
  });
});
