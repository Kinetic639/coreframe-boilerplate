import { describe, expect, it } from "vitest";
import {
  createCrmPartyBankAccountSchema,
  createCrmPartySchema,
  mergeCrmPartiesSchema,
  quickCreateCrmPartySchema,
  updateCrmPartySchema,
} from "../crm";

const PARTY_ID = "44444444-4444-4444-8444-444444444444";

describe("CRM party validation", () => {
  it("refuses a NIP with a wrong check digit and keeps other ids", () => {
    const wrong = createCrmPartySchema.safeParse({ display_name: "A", tax_id: "526-104-08-27" });
    expect(wrong.success).toBe(false);
    expect(wrong.error?.issues[0].message).toBe("crm_invalid_tax_id");

    expect(
      createCrmPartySchema.safeParse({ display_name: "A", tax_id: "5261040828" }).success
    ).toBe(true);
    expect(
      createCrmPartySchema.safeParse({ display_name: "A", tax_id: "DE123456789" }).success
    ).toBe(true);
    expect(updateCrmPartySchema.safeParse({ id: PARTY_ID, tax_id: "5261040827" }).success).toBe(
      false
    );
  });

  it("normalizes codes, tags and bank account numbers", () => {
    const parsed = createCrmPartySchema.parse({
      display_name: "A",
      country_code: "de",
      default_currency: "eur",
      tags: ["vip", "vip", "hurt"],
      bank_accounts: [{ account_number: "PL61 1090 1014 0000 0712 1981 2874" }],
    });
    expect(parsed.country_code).toBe("DE");
    expect(parsed.default_currency).toBe("EUR");
    expect(parsed.tags).toEqual(["vip", "hurt"]);
    expect(parsed.bank_accounts[0].account_number).toBe("61109010140000071219812874");

    expect(
      createCrmPartyBankAccountSchema.safeParse({ party_id: PARTY_ID, account_number: "12" })
        .success
    ).toBe(false);
  });

  it("does not merge a counterparty into itself", () => {
    expect(
      mergeCrmPartiesSchema.safeParse({ target_id: PARTY_ID, source_id: PARTY_ID }).success
    ).toBe(false);
  });

  it("accepts a quick create with a supplier or client role only", () => {
    const parsed = quickCreateCrmPartySchema.parse({
      display_name: " Hurtownia ",
      tax_id: "526-104-08-28",
      address: { street: "Prosta", city: "" },
    });
    expect(parsed).toMatchObject({
      display_name: "Hurtownia",
      role: "supplier",
      party_kind: "organization",
      address: { street: "Prosta", city: null },
    });

    expect(
      quickCreateCrmPartySchema.safeParse({ display_name: "A", role: "employee" }).success
    ).toBe(false);
    expect(quickCreateCrmPartySchema.safeParse({ display_name: "  " }).success).toBe(false);
    const wrong = quickCreateCrmPartySchema.safeParse({ display_name: "A", tax_id: "5261040827" });
    expect(wrong.error?.issues[0].message).toBe("crm_invalid_tax_id");
  });
});
