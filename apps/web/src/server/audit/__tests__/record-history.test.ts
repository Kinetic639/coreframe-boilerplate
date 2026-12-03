import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("../reference-enrichment", () => ({
  fetchUserDisplayNames: vi.fn(
    async (ids: string[]) => new Map(ids.map((id) => [id, `User ${id}`]))
  ),
}));

import { loadRecordHistory, parseOperation, toFieldChanges } from "../record-history";

describe("parseOperation", () => {
  it("reads op= from the client info signature", () => {
    expect(parseOperation("ambra-web; kind=action; action=abc; page=/x; op=repairs.save")).toBe(
      "repairs.save"
    );
    expect(parseOperation("ambra-web; kind=page")).toBeNull();
    expect(parseOperation(null)).toBeNull();
  });
});

describe("toFieldChanges", () => {
  it("lists changed fields of an update with old and new values", () => {
    expect(
      toFieldChanges({
        op: "UPDATE",
        changed_fields: ["status", "name"],
        old_values: { status: "open", name: "A" },
        new_values: { status: "closed", name: "B" },
      })
    ).toEqual([
      { field: "name", from: "A", to: "B" },
      { field: "status", from: "open", to: "closed" },
    ]);
  });

  it("hides bookkeeping columns and empty values of an insert", () => {
    expect(
      toFieldChanges({
        op: "INSERT",
        changed_fields: null,
        old_values: null,
        new_values: { id: "1", organization_id: "o", created_at: "t", name: "Śruba", note: null },
      })
    ).toEqual([{ field: "name", from: null, to: "Śruba" }]);
  });

  it("shows the removed values of a delete and shortens long ones", () => {
    const long = "x".repeat(300);
    const [change] = toFieldChanges({
      op: "DELETE",
      changed_fields: null,
      old_values: { description: long },
      new_values: null,
    });
    expect(change.to).toBeNull();
    expect(change.from).toHaveLength(201);
  });
});

describe("loadRecordHistory", () => {
  const row = (i: number) => ({
    id: `r${i}`,
    changed_at: `2026-12-0${i}T10:00:00Z`,
    table_name: "repair_orders",
    record_id: "rec",
    op: "UPDATE",
    actor_user_id: "u1",
    changed_fields: ["status"],
    old_values: { status: "a" },
    new_values: { status: "b" },
    client_info: "ambra-web; op=repairs.save",
  });

  it("asks for one row more than a page to know whether older entries exist", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: [row(3), row(2)], error: null });
    const page = await loadRecordHistory({ rpc } as never, "org", "repair_orders", "rec");
    expect(rpc).toHaveBeenCalledWith("audit_record_history", {
      p_organization_id: "org",
      p_table_name: "repair_orders",
      p_record_id: "rec",
      p_before: null,
      p_limit: 31,
    });
    expect(page?.nextBefore).toBeNull();
    expect(page?.entries[0]).toMatchObject({
      actorName: "User u1",
      operation: "repairs.save",
      changes: [{ field: "status", from: "a", to: "b" }],
    });
  });

  it("returns null when the database refuses (no audit permission)", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: null, error: { message: "denied" } });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await loadRecordHistory({ rpc } as never, "org", "repair_orders", "rec")).toBeNull();
  });
});
