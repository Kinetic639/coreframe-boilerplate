/**
 * @vitest-environment node
 */

import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

const migrationPath = path.resolve(
  __dirname,
  "../../../../supabase-target/supabase/migrations/20261223090000_crm_registry_and_merge.sql"
);

describe("CRM registry and merge migration", () => {
  const sql = fs.readFileSync(migrationPath, "utf8");

  it("uses SECURITY DEFINER only for the shared daily quota, with checks", () => {
    const definers = [
      ...sql.matchAll(/FUNCTION public\.(\w+)\([^)]*\)[\s\S]*?SECURITY (DEFINER|INVOKER)/g),
    ]
      .filter((match) => match[2] === "DEFINER")
      .map((match) => match[1]);
    expect(definers).toEqual(["crm_registry_take_quota"]);
    const quota = sql.slice(sql.indexOf("FUNCTION public.crm_registry_take_quota("));
    expect(quota).toContain("public.is_org_member(p_org)");
    expect(quota).toContain("has_permission(p_org, 'crm.parties.create')");
  });

  it("pins the search path of every function", () => {
    const functions = sql.match(/CREATE OR REPLACE FUNCTION/g)?.length ?? 0;
    expect(sql.match(/SET search_path TO ''/g)?.length).toBe(functions);
  });

  it("protects the new tables with forced RLS and no deletes", () => {
    for (const table of ["crm_party_bank_accounts", "crm_registry_cache", "crm_registry_quota"]) {
      expect(sql).toContain(`ALTER TABLE public.${table} ENABLE ROW LEVEL SECURITY;`);
      expect(sql).toContain(`ALTER TABLE public.${table} FORCE ROW LEVEL SECURITY;`);
    }
    expect(sql).toContain(
      "REVOKE ALL ON public.crm_registry_quota FROM PUBLIC, anon, authenticated;"
    );
    expect(sql).toMatch(/crm_party_bank_accounts_delete_deny[\s\S]*USING \(false\)/);
    expect(sql).not.toMatch(/GRANT [^;]*TO (anon|PUBLIC)/);
  });

  it("keeps merged duplicates and their documents reachable from the target", () => {
    expect(sql).toContain("merged_into_party_id = p_target");
    expect(sql).toContain("status = 'archived'");
    expect(sql.match(/h\.counterparty_id IN \(SELECT ids\.id FROM party_ids ids\)/g)?.length).toBe(
      4
    );
  });

  it("replaces crm_create_party instead of adding an overload", () => {
    expect(sql).toContain(
      "DROP FUNCTION IF EXISTS public.crm_create_party(uuid, jsonb, text[], jsonb, jsonb);"
    );
  });
});
