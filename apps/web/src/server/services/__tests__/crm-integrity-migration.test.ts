/**
 * @vitest-environment node
 */

import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

const migrationPath = path.resolve(
  __dirname,
  "../../../../supabase-target/supabase/migrations/20261221090000_crm_integrity_and_search.sql"
);

describe("CRM integrity and search migration", () => {
  const sql = fs.readFileSync(migrationPath, "utf8");

  it("keeps uniqueness only for active links, so removed ones can be added again", () => {
    expect(sql).toContain(
      "DROP CONSTRAINT IF EXISTS crm_party_contacts_party_id_contact_id_relationship_type_key"
    );
    expect(sql).toContain(
      "DROP CONSTRAINT IF EXISTS warehouse_item_suppliers_item_id_party_id_key"
    );
    expect(sql.match(/WHERE deleted_at IS NULL;/g)?.length).toBeGreaterThanOrEqual(2);
  });

  it("ties CRM links to a party of the same organization", () => {
    for (const name of [
      "crm_party_roles_org_party_fkey",
      "crm_party_contacts_org_party_fkey",
      "crm_party_contacts_org_contact_fkey",
      "crm_party_addresses_org_party_fkey",
      "warehouse_item_suppliers_org_party_fkey",
    ]) {
      expect(sql).toContain(`ADD CONSTRAINT ${name}`);
    }
  });

  it("forces RLS on item suppliers and requires the supplier role", () => {
    expect(sql).toContain("ALTER TABLE public.warehouse_item_suppliers FORCE ROW LEVEL SECURITY");
    expect(sql).toContain("RAISE EXCEPTION 'crm_party_not_supplier'");
  });

  it("runs every new function as the caller, callable only by signed-in users", () => {
    const functions = [
      "crm_create_party(uuid, jsonb, text[])",
      "crm_set_party_roles(uuid, uuid, text[])",
      "crm_link_party_contact(uuid, uuid, uuid, text, boolean, text)",
      "warehouse_add_item_supplier(uuid, uuid, uuid, boolean, text, integer, numeric, numeric, text)",
      "warehouse_set_item_supplier_primary(uuid, uuid, uuid)",
      "crm_lookup_party_by_number(uuid, integer)",
    ];
    for (const fn of functions) {
      expect(sql).toContain(`REVOKE ALL ON FUNCTION public.${fn} FROM PUBLIC, anon;`);
      expect(sql).toContain(`GRANT EXECUTE ON FUNCTION public.${fn} TO authenticated;`);
    }
    expect(sql).not.toContain("SECURITY DEFINER");
  });
});
