/**
 * @vitest-environment node
 */

import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

const migrationPath = path.resolve(
  __dirname,
  "../../../../supabase-target/supabase/migrations/20261224090000_crm_in_processes.sql"
);

describe("CRM in processes migration (etap 3)", () => {
  const sql = fs.readFileSync(migrationPath, "utf8");

  it("pins the search path of every function", () => {
    const functions = sql.match(/CREATE OR REPLACE FUNCTION/g)?.length ?? 0;
    expect(functions).toBeGreaterThan(0);
    expect(sql.match(/SET search_path TO ''/g)?.length).toBe(functions);
  });

  it("adds the quick create permission to roles that create movements", () => {
    expect(sql).toContain("'crm.parties.quick_create'");
    expect(sql).toContain(
      "p.slug IN ('warehouse.*', 'warehouse.inventory.*', 'warehouse.inventory.operate')"
    );
    // A role with a CRM wildcard already has it; a second grant of the same
    // slug breaks compile_user_permissions (ON CONFLICT hits one row twice).
    expect(sql).toContain("AND wp.slug IN ('crm.*', 'crm.parties.*')");
    expect(sql).toContain("PERFORM public.compile_user_permissions(r.user_id, r.organization_id);");
  });

  it("checks membership and permission before a quick create", () => {
    const can = sql.slice(sql.indexOf("FUNCTION public.crm_can_quick_create_party("));
    expect(can).toContain("public.is_org_member(p_org)");
    expect(can).toContain("public.has_permission(p_org, 'crm.parties.create')");
    expect(can).toContain("e.permission_slug_exact = 'crm.parties.quick_create'");

    const quick = sql.slice(sql.indexOf("FUNCTION public.crm_quick_create_party("));
    expect(quick).toContain("IF NOT public.crm_can_quick_create_party(p_org) THEN");
    expect(quick).toContain("coalesce(p_role, '') NOT IN ('supplier', 'client')");
    // Same NIP: the existing counterparty, never a second one.
    expect(quick).toContain("p.tax_id_normalized = v_tax_norm");
    expect(quick).toContain("'crm_party_archived'");
  });

  it("lets the registry lookup run with quick create", () => {
    const quota = sql.slice(sql.indexOf("FUNCTION public.crm_registry_take_quota("));
    expect(quota).toContain("public.crm_can_quick_create_party(p_org)");
    expect(sql).toContain("CREATE POLICY crm_registry_cache_insert ON public.crm_registry_cache");
  });

  it("keeps posted documents locked except a short fill of empty party data by the poster", () => {
    const guard = sql.slice(
      sql.indexOf("FUNCTION public.inventory_prevent_header_modification("),
      sql.indexOf("ALTER TABLE public.inventory_movement_headers")
    );
    expect(guard).toContain("OLD.posted_by = auth.uid()");
    expect(guard).toContain("OLD.posted_at > now() - interval '15 minutes'");
    expect(guard).toContain("(to_jsonb(NEW) - v_fill_cols) = (to_jsonb(OLD) - v_fill_cols)");
    expect(guard).toContain(
      "(OLD.counterparty_id IS NULL OR NEW.counterparty_id IS NOT DISTINCT FROM OLD.counterparty_id)"
    );
    // The reversal path is unchanged.
    expect(guard).toContain("r.movement_type_code = '900'");
  });

  it("turns the document counterparty into a uuid foreign key and re-enables the lock", () => {
    expect(sql).toContain("ALTER COLUMN counterparty_id TYPE uuid");
    expect(sql).toContain("DISABLE TRIGGER inventory_movement_headers_immutable_v2");
    expect(sql).toContain("ENABLE TRIGGER inventory_movement_headers_immutable_v2");
    expect(sql.indexOf("ENABLE TRIGGER inventory_movement_headers_immutable_v2")).toBeGreaterThan(
      sql.indexOf("DISABLE TRIGGER inventory_movement_headers_immutable_v2")
    );
    expect(sql).toContain("FOREIGN KEY (organization_id, counterparty_id)");
  });

  it("links order clients to CRM counterparties", () => {
    for (const table of ["repair_orders", "internal_orders"]) {
      expect(sql).toContain(
        `ALTER TABLE public.${table}\n  ADD COLUMN IF NOT EXISTS client_party_id uuid;`
      );
      expect(sql).toContain(`${table}_client_party_fkey`);
    }
    expect(sql).toContain("FOR EACH ROW EXECUTE FUNCTION public.crm_link_order_client();");
    expect(sql).toContain(
      "REVOKE ALL ON FUNCTION public.crm_match_party_by_name(uuid, text) FROM PUBLIC, anon, authenticated;"
    );
  });

  it("moves the old supplier register into the CRM and drops it", () => {
    expect(sql).toContain("'Przeniesiony ze starego rejestru dostawców.'");
    expect(sql).toContain("EXECUTE 'DROP TABLE public.inventory_suppliers'");
    for (const fk of [
      "inventory_purchase_orders_supplier_party_fkey",
      "inventory_products_preferred_supplier_party_fkey",
      "inventory_reorder_rules_preferred_supplier_party_fkey",
      "inventory_variants_default_supplier_party_fkey",
    ]) {
      expect(sql).toContain(`ADD CONSTRAINT ${fk}`);
    }
  });

  it("shows orders on the counterparty card and in its usage", () => {
    const card = sql.slice(sql.indexOf("FUNCTION public.crm_party_card("));
    expect(card).toContain("'recent_repair_orders'");
    expect(card).toContain("'recent_internal_orders'");
    const usage = sql.slice(sql.indexOf("FUNCTION public.crm_party_usage("));
    expect(usage).toContain("'repair_orders'");
    expect(usage).toContain("'purchase_orders'");
  });
});
