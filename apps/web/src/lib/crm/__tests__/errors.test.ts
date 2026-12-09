import { describe, expect, it } from "vitest";
import { crmErrorCode } from "../errors";
import { escapeLike, quotedContains } from "../search";

describe("crmErrorCode", () => {
  it("passes through codes raised by the CRM database functions", () => {
    expect(crmErrorCode("crm_party_not_supplier")).toBe("crm_party_not_supplier");
    expect(crmErrorCode("ERROR: crm_supplier_in_use")).toBe("crm_supplier_in_use");
  });

  it("recognises Postgres messages", () => {
    expect(
      crmErrorCode(
        'duplicate key value violates unique constraint "crm_party_contacts_active_unique"'
      )
    ).toBe("crm_duplicate");
    expect(
      crmErrorCode('update or delete on table "crm_parties" violates foreign key constraint')
    ).toBe("crm_in_use");
    expect(crmErrorCode('new row violates row-level security policy for table "crm_parties"')).toBe(
      "crm_forbidden"
    );
    expect(crmErrorCode('new row violates check constraint "crm_parties_display_name_check"')).toBe(
      "crm_invalid"
    );
  });

  it("leaves other messages alone", () => {
    expect(crmErrorCode("db failed")).toBeNull();
    expect(crmErrorCode("crm_something_new")).toBeNull();
    expect(crmErrorCode(null)).toBeNull();
  });
});

describe("CRM search patterns", () => {
  it("escapes LIKE wildcards", () => {
    expect(escapeLike("50%_a\\b")).toBe("50\\%\\_a\\\\b");
  });

  it("quotes a PostgREST or-filter value", () => {
    expect(quotedContains('a,b"%')).toBe('"%a,b\\"\\%%"');
  });
});
