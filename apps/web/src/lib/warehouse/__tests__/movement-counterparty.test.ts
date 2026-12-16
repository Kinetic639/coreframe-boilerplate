import { describe, expect, it } from "vitest";
import {
  movementCrmPartyId,
  movementPartyDetailsFromCrm,
  movementRequiresCrmCounterparty,
} from "../movement-counterparty";

const PARTY = "66666666-6666-4666-8666-666666666666";

describe("movement counterparty from the CRM", () => {
  it("is required on a PZ, its correction and a WZ, not on internal movements", () => {
    expect(movementRequiresCrmCounterparty("101")).toBe(true);
    expect(movementRequiresCrmCounterparty("102")).toBe(true);
    expect(movementRequiresCrmCounterparty("201")).toBe(true);
    for (const code of ["261", "303", "305", "401", "402", "801", "", null])
      expect(movementRequiresCrmCounterparty(code)).toBe(false);
  });

  it("is found on the sender, else on the recipient; free text is none", () => {
    expect(movementCrmPartyId({ crmPartyId: PARTY }, null)).toBe(PARTY);
    expect(movementCrmPartyId({ name: "Hurtownia" } as never, { crmPartyId: PARTY })).toBe(PARTY);
    expect(movementCrmPartyId({ name: "Hurtownia" } as never, null)).toBeNull();
    expect(movementCrmPartyId({ crmPartyId: "not-a-uuid" }, null)).toBeNull();
    // WZ: the sender is this branch, the customer is the recipient.
    expect(movementCrmPartyId({ name: "Oddział" } as never, { crmPartyId: PARTY })).toBe(PARTY);
  });

  it("fills a movement side from a CRM party", () => {
    expect(
      movementPartyDetailsFromCrm({
        id: PARTY,
        counterparty_number: 7,
        display_name: "VGP",
        legal_name: null,
        tax_id: null,
        email: null,
        phone: null,
        status: "active",
        address: null,
      })
    ).toMatchObject({ name: "VGP", crmPartyId: PARTY, counterpartyNumber: 7, entityNumber: 7 });
  });
});
