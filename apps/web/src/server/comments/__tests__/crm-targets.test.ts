/**
 * @vitest-environment node
 *
 * Comments on CRM counterparties and external contacts: the registry
 * entries check that the record exists, is live and is in the organization.
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { COMMENT_TARGET_REGISTRY } from "../target-registry";

const ORG = "org-1";
const ID = "11111111-1111-4111-8111-111111111111";

function client(row: Record<string, unknown> | null) {
  const from = vi.fn();
  const chain = {
    select: () => chain,
    eq: () => chain,
    maybeSingle: () => Promise.resolve({ data: row, error: null }),
  };
  from.mockReturnValue(chain);
  return { from } as never;
}

describe.each([
  ["crm.party", "crm_parties", "crm.parties.read"],
  ["crm.contact", "crm_contacts", "crm.contacts.read"],
])("%s comments", (type, table, read) => {
  const target = COMMENT_TARGET_REGISTRY[type];

  it("needs read access to the record", () => {
    expect(target.requiredReadPermission).toBe(read);
    expect(target.requiredCommentPermission).toBe(read);
  });

  it("accepts a live record of the organization", async () => {
    const supabase = client({ id: ID, organization_id: ORG, deleted_at: null });
    await expect(target.validate({ supabase, targetId: ID, orgId: ORG })).resolves.toEqual({
      valid: true,
      organizationId: ORG,
    });
    expect((supabase as unknown as { from: ReturnType<typeof vi.fn> }).from).toHaveBeenCalledWith(
      table
    );
  });

  it("rejects a missing, deleted or foreign record", async () => {
    const missing = await target.validate({ supabase: client(null), targetId: ID, orgId: ORG });
    expect(missing).toMatchObject({ valid: false, error: "NOT_FOUND" });
    const deleted = await target.validate({
      supabase: client({ id: ID, organization_id: ORG, deleted_at: "2026-01-01" }),
      targetId: ID,
      orgId: ORG,
    });
    expect(deleted).toMatchObject({ valid: false, error: "SOFT_DELETED" });
    const foreign = await target.validate({
      supabase: client({ id: ID, organization_id: "org-2", deleted_at: null }),
      targetId: ID,
      orgId: ORG,
    });
    expect(foreign).toMatchObject({ valid: false, error: "WRONG_ORG" });
  });
});
