/**
 * @vitest-environment node
 */

import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

const sql = fs.readFileSync(
  path.resolve(
    __dirname,
    "../../../../supabase-target/supabase/migrations/20270212090000_platform_admin_badge.sql"
  ),
  "utf8"
);

describe("Ambra admin badge migration", () => {
  it("pins the search path of every function and keeps them away from anon", () => {
    const functions = sql.match(/CREATE OR REPLACE FUNCTION/g)?.length ?? 0;
    expect(functions).toBe(2);
    expect(sql.match(/SET search_path TO ''/g)?.length).toBe(functions);
    expect(sql).toContain(
      "REVOKE ALL ON FUNCTION public.platform_admin_user_ids() FROM PUBLIC, anon;"
    );
    expect(sql).toContain(
      "REVOKE ALL ON FUNCTION public.set_platform_admin_badge_visible(boolean) FROM PUBLIC, anon;"
    );
  });

  it("lists only enabled admins who show the badge, ids only, to signed-in users", () => {
    const list = sql.slice(sql.indexOf("FUNCTION public.platform_admin_user_ids()"));
    expect(list).toContain("SELECT e.user_id");
    expect(list).toContain("WHERE e.enabled");
    expect(list).toContain("AND e.show_badge");
    expect(list).toContain("(SELECT auth.uid()) IS NOT NULL");
  });

  it("lets an enabled admin change only their own badge setting", () => {
    const set = sql.slice(sql.indexOf("FUNCTION public.set_platform_admin_badge_visible("));
    expect(set).toContain("SET show_badge = p_visible, updated_at = now()");
    expect(set).toContain("WHERE user_id = v_uid AND enabled;");
    expect(set).toContain("IF NOT FOUND THEN");
  });
});
