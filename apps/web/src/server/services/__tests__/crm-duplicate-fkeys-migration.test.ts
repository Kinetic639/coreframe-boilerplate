/**
 * @vitest-environment node
 */

import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

const dir = path.resolve(__dirname, "../../../../supabase-target/supabase/migrations");

describe("CRM duplicate foreign keys", () => {
  const fix = fs.readFileSync(
    path.join(dir, "20261226090000_crm_drop_duplicate_fkeys.sql"),
    "utf8"
  );
  const integrity = fs.readFileSync(
    path.join(dir, "20261221090000_crm_integrity_and_search.sql"),
    "utf8"
  );

  // PostgREST cannot embed a table reached by two foreign keys; each single
  // column key below has a composite twin from the integrity migration.
  it.each([
    ["crm_party_roles", "crm_party_roles_party_id_fkey", "crm_party_roles_org_party_fkey"],
    ["crm_party_contacts", "crm_party_contacts_party_id_fkey", "crm_party_contacts_org_party_fkey"],
    [
      "crm_party_contacts",
      "crm_party_contacts_contact_id_fkey",
      "crm_party_contacts_org_contact_fkey",
    ],
    [
      "crm_party_addresses",
      "crm_party_addresses_party_id_fkey",
      "crm_party_addresses_org_party_fkey",
    ],
    [
      "warehouse_item_suppliers",
      "warehouse_item_suppliers_party_id_fkey",
      "warehouse_item_suppliers_org_party_fkey",
    ],
  ])("%s keeps only the composite key (%s dropped)", (table, single, composite) => {
    expect(fix).toContain(`ALTER TABLE public.${table}\n  DROP CONSTRAINT IF EXISTS ${single};`);
    expect(integrity).toContain(`ADD CONSTRAINT ${composite}`);
  });

  it("reloads the PostgREST schema", () => {
    expect(fix).toContain("NOTIFY pgrst, 'reload schema';");
  });
});
