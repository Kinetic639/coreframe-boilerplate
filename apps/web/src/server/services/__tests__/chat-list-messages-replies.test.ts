import { describe, expect, it, vi } from "vitest";
import { ChatService } from "../chat.service";

type Result = { data: unknown; error: { code?: string } | null };

/** A thenable query builder: every chained call returns itself */
function builder(result: Result, calls: { select: string; in?: unknown }[]) {
  const call: { select: string; in?: unknown } = { select: "" };
  const q: Record<string, unknown> = {};
  for (const name of ["eq", "order", "limit", "or"]) q[name] = () => q;
  q.select = (cols: string) => {
    call.select = cols;
    calls.push(call);
    return q;
  };
  q.in = (_col: string, ids: unknown) => {
    call.in = ids;
    return q;
  };
  q.then = (resolve: (r: Result) => unknown) => Promise.resolve(result).then(resolve);
  return q;
}

function message(id: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    conversation_id: "c1",
    author_id: "u1",
    kind: "text",
    body_plain: `text ${id}`,
    body_rich: null,
    mentions: [],
    attachment_ids: [],
    system_event: null,
    client_id: null,
    created_at: "2026-12-11T00:00:00Z",
    edited_at: null,
    deleted_at: null,
    reactions: null,
    media: null,
    reply_to_id: null,
    ...extra,
  };
}

describe("ChatService.listMessages replies", () => {
  it("keeps reply_to_id and fills quotes from the page and from a second read", async () => {
    const calls: { select: string; in?: unknown }[] = [];
    const results: Result[] = [
      // newest first, as the database returns them
      {
        data: [
          message("m3", { reply_to_id: "old" }),
          message("m2", { reply_to_id: "m1" }),
          message("m1"),
        ],
        error: null,
      },
      {
        data: [
          {
            id: "old",
            author_id: "u2",
            kind: "text",
            body_plain: "old one",
            deleted_at: null,
            media: null,
            attachment_ids: [],
          },
        ],
        error: null,
      },
    ];
    const supabase = { from: vi.fn(() => builder(results.shift()!, calls)) } as never;

    const res = await ChatService.listMessages(supabase, "c1");
    expect(res.success).toBe(true);
    if (!res.success) return;

    expect(calls[0].select).toContain("reply_to_id");
    expect(calls[0].select).not.toContain("!");
    expect(calls[1].in).toEqual(["old"]);

    const byId = new Map(res.data.messages.map((m) => [m.id, m]));
    expect(byId.get("m2")?.reply_to_id).toBe("m1");
    expect(byId.get("m2")?.reply_to?.body_plain).toBe("text m1");
    expect(byId.get("m3")?.reply_to?.body_plain).toBe("old one");
  });

  it("falls back to the columns without replies before the migration", async () => {
    const calls: { select: string }[] = [];
    const results: Result[] = [
      { data: null, error: { code: "42703" } },
      { data: null, error: { code: "42703" } },
      { data: [message("m1")], error: null },
    ];
    const supabase = { from: vi.fn(() => builder(results.shift()!, calls)) } as never;

    const res = await ChatService.listMessages(supabase, "c1");
    expect(res.success).toBe(true);
    expect(calls[0].select).toContain("card_ref");
    expect(calls[1].select).not.toContain("card_ref");
    expect(calls[2].select).not.toContain("reply_to_id");
  });
});
