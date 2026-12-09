/**
 * @vitest-environment node
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { runVatStatusCheck } from "../vat-status-check";
import { RegistryUnavailableError } from "../registries";

function supabaseMock(rows: unknown[]) {
  const updates: Array<{ payload: unknown; id: unknown }> = [];
  const query: Record<string, unknown> = {};
  const listChain = new Proxy(query, {
    get(_target, prop) {
      if (prop === "then") {
        return (resolve: (value: unknown) => void) => resolve({ data: rows, error: null });
      }
      return () => listChain;
    },
  });
  return {
    updates,
    client: {
      from: vi.fn(() => ({
        select: () => listChain,
        update: (payload: unknown) => ({
          eq: async (_column: string, id: unknown) => {
            updates.push({ payload, id });
            return { error: null };
          },
        }),
      })),
    },
  };
}

describe("runVatStatusCheck", () => {
  const now = new Date("2026-12-08T04:20:00Z");

  it("stores each supplier's status and counts the changes", async () => {
    const supabase = supabaseMock([
      { id: "a", tax_id_normalized: "5261040828", vat_status: "active" },
      { id: "b", tax_id_normalized: "5261040828", vat_status: null },
      { id: "c", tax_id_normalized: "5261040827", vat_status: null },
    ]);
    const fetchStatus = vi.fn().mockResolvedValueOnce("active").mockResolvedValueOnce("exempt");

    const result = await runVatStatusCheck(supabase.client as never, fetchStatus, now);

    expect(result).toEqual({ checked: 3, changed: 2, failed: 0 });
    // A NIP with a wrong check digit is not sent to the registry.
    expect(fetchStatus).toHaveBeenCalledTimes(2);
    expect(supabase.updates).toContainEqual({
      id: "c",
      payload: { vat_status: "invalid", vat_status_checked_at: now.toISOString() },
    });
  });

  it("stops after three registry failures and leaves the rest for the next run", async () => {
    const rows = Array.from({ length: 5 }, (_, i) => ({
      id: String(i),
      tax_id_normalized: "5261040828",
      vat_status: null,
    }));
    const supabase = supabaseMock(rows);
    const fetchStatus = vi.fn().mockRejectedValue(new RegistryUnavailableError("down"));

    const result = await runVatStatusCheck(supabase.client as never, fetchStatus, now);

    expect(result).toEqual({ checked: 0, changed: 0, failed: 3 });
    expect(supabase.updates).toEqual([]);
  });
});
