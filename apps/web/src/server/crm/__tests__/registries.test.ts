/**
 * @vitest-environment node
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  fetchVies,
  fetchWhitelistByNip,
  fetchWhitelistStatus,
  RegistryUnavailableError,
  warsawDate,
} from "../registries";

function jsonFetch(status: number, body: unknown) {
  return vi.fn(
    async () => new Response(JSON.stringify(body), { status })
  ) as unknown as typeof fetch;
}

const NOW = new Date("2026-12-08T23:30:00Z");

describe("registries", () => {
  it("asks the white list for today in Poland", () => {
    expect(warsawDate(NOW)).toBe("2026-12-09");
  });

  it("maps a white list entry to company data", async () => {
    const fetchImpl = jsonFetch(200, {
      result: {
        subject: {
          name: "HURTOWNIA ŚRUB SP. Z O.O.",
          nip: "5261040828",
          statusVat: "Czynny",
          regon: "123456785",
          krs: "0000123456",
          workingAddress: "UL. PROSTA 49/2, 00-838 WARSZAWA",
          accountNumbers: ["61109010140000071219812874"],
        },
        requestId: "abc-1",
      },
    });

    const company = await fetchWhitelistByNip("5261040828", fetchImpl, NOW);

    expect(fetchImpl).toHaveBeenCalledWith(
      "https://wl-api.mf.gov.pl/api/search/nip/5261040828?date=2026-12-09",
      expect.anything()
    );
    expect(company).toEqual(
      expect.objectContaining({
        source: "whitelist",
        found: true,
        name: "HURTOWNIA ŚRUB SP. Z O.O.",
        vat_status: "active",
        regon: "123456785",
        bank_accounts: ["61109010140000071219812874"],
        address: expect.objectContaining({
          city: "WARSZAWA",
          postal_code: "00-838",
          country: "PL",
        }),
      })
    );
  });

  it("reports a NIP missing from the white list as not found", async () => {
    const company = await fetchWhitelistByNip(
      "5261040828",
      jsonFetch(200, { result: { subject: null, requestId: "x" } }),
      NOW
    );
    expect(company.found).toBe(false);
    expect(company.vat_status).toBeNull();
  });

  it("treats a server error as the registry being unavailable", async () => {
    await expect(fetchWhitelistByNip("5261040828", jsonFetch(503, {}), NOW)).rejects.toBeInstanceOf(
      RegistryUnavailableError
    );
    const failing = vi.fn(async () => {
      throw new TypeError("fetch failed");
    }) as unknown as typeof fetch;
    await expect(fetchWhitelistByNip("5261040828", failing, NOW)).rejects.toBeInstanceOf(
      RegistryUnavailableError
    );
  });

  it("reads the VAT status from the status service", async () => {
    expect(
      await fetchWhitelistStatus(
        "5261040828",
        jsonFetch(200, { result: { subject: { statusCode: "C", statusVat: "Zwolniony" } } })
      )
    ).toBe("exempt");
    expect(
      await fetchWhitelistStatus(
        "5261040828",
        jsonFetch(200, { result: { subject: { statusCode: "I", statusVat: null } } })
      )
    ).toBe("invalid");
  });

  it("maps a VIES answer and hides the placeholders", async () => {
    const fetchImpl = jsonFetch(200, {
      isValid: true,
      name: "Muster GmbH",
      address: "---",
      vatNumber: "123456789",
    });

    const company = await fetchVies("DE", "123456789", fetchImpl, NOW);

    expect(fetchImpl).toHaveBeenCalledWith(
      "https://ec.europa.eu/taxation_customs/vies/rest-api/ms/DE/vat/123456789",
      expect.anything()
    );
    expect(company).toEqual(
      expect.objectContaining({
        source: "vies",
        found: true,
        valid: true,
        name: "Muster GmbH",
        tax_id: "DE123456789",
        address: null,
      })
    );
  });
});
