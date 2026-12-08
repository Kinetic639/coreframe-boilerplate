import { describe, expect, it, vi } from "vitest";
import { countingClient, jsonByteSize } from "../counting-client";

describe("countingClient", () => {
  it("counts from() and rpc() calls and passes them through", () => {
    const from = vi.fn(() => "builder");
    const rpc = vi.fn(() => "rpc-result");
    const base = { from, rpc, auth: { id: "auth" } };
    const { client, count } = countingClient(base as never);

    expect((client as any).from("planning_tasks")).toBe("builder");
    expect((client as any).rpc("fn", { a: 1 })).toBe("rpc-result");
    expect((client as any).from("app_calendars")).toBe("builder");
    expect((client as any).auth).toBe(base.auth);

    expect(count()).toBe(3);
    expect(from).toHaveBeenCalledWith("planning_tasks");
    expect(rpc).toHaveBeenCalledWith("fn", { a: 1 });
  });
});

describe("jsonByteSize", () => {
  it("measures UTF-8 bytes of the JSON", () => {
    expect(jsonByteSize({ a: "ż" })).toBe(new TextEncoder().encode('{"a":"ż"}').length);
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    expect(jsonByteSize(cyclic)).toBeUndefined();
  });
});
