/**
 * @vitest-environment node
 */

import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

const migrationPath = path.resolve(
  __dirname,
  "../../../../supabase-target/supabase/migrations/20261222090000_crm_party_card_and_people.sql"
);

/** The body of one function, from its CREATE to the closing $$. */
function functionBody(sql: string, name: string): string {
  const start = sql.indexOf(`CREATE OR REPLACE FUNCTION public.${name}(`);
  expect(start).toBeGreaterThanOrEqual(0);
  const bodyStart = sql.indexOf("$$", start);
  const bodyEnd = sql.indexOf("$$;", bodyStart + 2);
  return sql.slice(start, bodyEnd);
}

describe("CRM party card and people migration", () => {
  const sql = fs.readFileSync(migrationPath, "utf8");

  it("uses SECURITY DEFINER only where the member list must be read, with checks", () => {
    const definers = [
      ...sql.matchAll(/FUNCTION public\.(\w+)\([^)]*\)[\s\S]*?SECURITY (DEFINER|INVOKER)/g),
    ]
      .filter((match) => match[2] === "DEFINER")
      .map((match) => match[1]);
    expect(definers.sort()).toEqual(
      [
        "crm_ensure_member_contact",
        "crm_party_account_manager_is_member",
        "crm_search_org_members",
      ].sort()
    );

    const ensure = functionBody(sql, "crm_ensure_member_contact");
    expect(ensure).toContain("public.is_org_member(p_org)");
    expect(ensure).toContain("has_permission(p_org, 'crm.parties.update')");
    expect(ensure).toContain("m.status = 'active'");

    const search = functionBody(sql, "crm_search_org_members");
    expect(search).toContain("public.is_org_member(p_org)");
    expect(search).toContain("has_permission(p_org, 'crm.parties.read')");
  });

  it("pins the search path of every function", () => {
    const functions = sql.match(/CREATE OR REPLACE FUNCTION/g)?.length ?? 0;
    const pinned = sql.match(/SET search_path TO ''/g)?.length ?? 0;
    expect(pinned).toBe(functions);
  });

  it("opens the functions to signed-in users only", () => {
    expect(sql).not.toMatch(/GRANT EXECUTE[^;]*TO (anon|PUBLIC)/);
    expect(sql).toContain(
      "REVOKE ALL ON FUNCTION public.crm_party_account_manager_is_member() FROM PUBLIC, anon, authenticated"
    );
    for (const name of [
      "crm_party_card",
      "crm_party_usage",
      "crm_update_party_contact",
      "crm_create_party_contact",
      "crm_link_member_to_party",
      "crm_search_org_members",
      "crm_save_party_address",
      "crm_create_party",
    ]) {
      expect(sql).toMatch(new RegExp(`GRANT EXECUTE ON FUNCTION public\\.${name}\\(`));
    }
  });

  it("replaces crm_create_party instead of adding an overload", () => {
    expect(sql).toContain("DROP FUNCTION IF EXISTS public.crm_create_party(uuid, jsonb, text[]);");
  });

  it("keeps the account manager inside the organization", () => {
    expect(sql).toContain("REFERENCES public.users (id) ON DELETE SET NULL");
    expect(sql).toContain("RAISE EXCEPTION 'crm_not_member'");
  });
});
