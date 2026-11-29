import { describe, expect, it, vi } from "vitest";
import { ChatService } from "../chat.service";

function client(result: { data: unknown; error: { code?: string; message?: string } | null }) {
  return { rpc: vi.fn().mockResolvedValue(result) } as never;
}

describe("ChatService.listPeopleIds", () => {
  it("returns the ids the database allows", async () => {
    const res = await ChatService.listPeopleIds(client({ data: ["a", "b"], error: null }), "o1");
    expect(res).toEqual({ success: true, data: new Set(["a", "b"]) });
  });

  it.each(["42883", "PGRST202"])(
    "keeps every member (null) while chat_list_people is missing (%s)",
    async (code) => {
      const res = await ChatService.listPeopleIds(client({ data: null, error: { code } }), "o1");
      expect(res).toEqual({ success: true, data: null });
    }
  );

  it("fails on any other error", async () => {
    const res = await ChatService.listPeopleIds(
      client({ data: null, error: { code: "42501" } }),
      "o1"
    );
    expect(res).toEqual({ success: false, error: "forbidden" });
  });
});
