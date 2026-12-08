/**
 * @vitest-environment node
 */

import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

const migrationPath = path.resolve(
  __dirname,
  "../../../../supabase-target/supabase/migrations/20261225090000_crm_settings_import_dashboard.sql"
);

describe("CRM settings, import and dashboard migration (etap 4)", () => {
  const sql = fs.readFileSync(migrationPath, "utf8");

  it("pins the search path of every function", () => {
    const functions = sql.match(/CREATE OR REPLACE FUNCTION/g)?.length ?? 0;
    expect(functions).toBe(6);
    expect(sql.match(/SET search_path TO ''/g)?.length).toBe(functions);
  });

  it("adds the settings permission without a direct role grant", () => {
    expect(sql).toContain("'crm.settings.manage'");
    // Holders of crm.* get it by the wildcard; a direct grant of the same
    // slug would break compile_user_permissions.
    expect(sql).not.toMatch(/INSERT INTO public\.role_permissions/);
    expect(sql).toContain("WHERE permission_slug = 'crm.*'");
  });

  it("guards the settings table", () => {
    expect(sql).toContain("ALTER TABLE public.crm_settings ENABLE ROW LEVEL SECURITY;");
    expect(sql).toContain("public.has_permission(organization_id, 'crm.settings.manage')");
    expect(sql).not.toMatch(/CREATE POLICY crm_settings_delete/);
    expect(sql).toContain("REVOKE ALL ON public.crm_settings FROM anon;");
  });

  it("checks custom person roles against the settings", () => {
    expect(sql).toContain("OR relationship_type ~ '^x_[a-z0-9_]{1,40}$'");
    expect(sql).toContain("RAISE EXCEPTION 'crm_unknown_contact_role'");
    expect(sql).toContain(
      "BEFORE INSERT OR UPDATE OF relationship_type ON public.crm_party_contacts"
    );
  });

  it("keeps the contact read rules and widens them only by the settings", () => {
    const policy = sql.slice(sql.indexOf("CREATE POLICY crm_contacts_select"));
    expect(policy).toContain("public.has_permission(organization_id, 'crm.contacts.read')");
    expect(policy).toContain("owner_user_id = (SELECT auth.uid())");
    expect(policy).toContain(
      "public.crm_contact_visibility_setting(organization_id, 'private') = 'managers'"
    );
    expect(policy).toContain("public.has_permission(organization_id, 'crm.settings.manage')");
    expect(policy).toContain(
      "public.has_branch_permission(organization_id, branch_id, 'crm.contacts.read')"
    );
  });

  it("runs imports with the caller's rights and per-row error capture", () => {
    for (const name of ["crm_import_parties", "crm_import_contacts"]) {
      const fn = sql.slice(sql.indexOf(`FUNCTION public.${name}(`));
      const body = fn.slice(0, fn.indexOf("$$;", fn.indexOf("AS $$")));
      expect(body).not.toContain("SECURITY DEFINER");
      expect(body).toContain("RAISE EXCEPTION 'crm_forbidden'");
      expect(body).toContain("RAISE EXCEPTION 'crm_import_too_large'");
      expect(body).toContain("EXCEPTION WHEN OTHERS THEN");
    }
  });

  it("builds the dashboard in one invoker function", () => {
    const fn = sql.slice(sql.indexOf("FUNCTION public.crm_dashboard("));
    const body = fn.slice(0, fn.indexOf("$$;", fn.indexOf("AS $$")));
    expect(body).not.toContain("SECURITY DEFINER");
    expect(body).toContain("'suppliers_without_tax_id'");
    expect(body).toContain("'vat_issues'");
    expect(body).toContain("'recent_deliveries'");
    expect(sql).toContain("REVOKE ALL ON FUNCTION public.crm_dashboard(uuid) FROM PUBLIC, anon;");
  });
});
